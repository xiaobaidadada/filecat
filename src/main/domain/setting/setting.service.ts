import {DataUtil} from "../data/DataUtil";
import {MD_EDITOR_SETTING_FIELDS} from "../../../common/md_editor_setting.check";
import path from "path";
import fs from "fs";
import {isAbsolutePath as is_absolute_path} from "../../../common/path_util";
import {
    CONTROL_ENV_DEFAULT,
    control_env_pojo,
    control_env_proxy_root,
    control_env_proxy_rule,
    EBOOK_SETTING_DEFAULT,
    ebook_setting_pojo,
    env_item,
    MD_EDITOR_SETTING_DEFAULT,
    md_editor_setting_pojo,
    sys_env_pojo,
    workflow_setting_item,
} from "../../../common/req/common.pojo";
import {parse_yaml} from "../../../common/node/yaml.util";
import {Cache} from "../../other/cache";
import {AuthFail, Fail, Sucess} from "../../../common/Result";
import {ServerEvent} from "../../other/config";
import {
    dir_upload_max_num_item,
    FileQuickCmdItem,
    FileSettingItem,
    QuickCmdItem,
    SysSoftware,
    SysSoftwareItem,
    TokenTimeMode,
    TokenSessionMode,
    TokenSettingReq
} from "../../../common/req/setting.req";
import {SystemUtil} from "../sys/sys.utl";
import {Request} from "express";
import {mdThemeService} from "./md_theme.service";
import {data_common_key, file_key} from "../data/data_type";
import {UserService, userService} from "../user/user.service";
import {shellServiceImpl, sysType} from "../shell/shell.service";
import {workflowService} from "../file/workflow/workflow.service";
import {SysEnum, UserAuth} from "../../../common/req/user.req";
import {FileServiceImpl} from "../file/file.service";
import {FileUtil} from "../file/FileUtil";
import {get_base, get_sys_base_url_pre} from "../bin/bin";
import {get_user_now_pwd} from "../../../common/DataUtil";
import {ai_agentService} from "../ai_agent/ai_agent.service";
import {file_share_item, share_file_setting} from "../../../common/req/file.req";
import {generateRandomHash} from "../../../common/StringUtil";
import {plug_item, Plugin, PluginHttpInfo, PluginLogLevel, PluginRoute} from "../../../plugin";
import {Env} from "../../../common/node/Env";
import {
    ai_agent_global_setting,
    ai_agent_Item,
    ai_agent_item_dotenv_default,
    ai_docs_setting,
    ai_docs_setting_param_default,
    ai_mcp_server_item,
    ai_rebot_setting,
    ai_system_prompt_item,
} from "../../../common/req/filecat.ai.pojo";
import {HttpRequest} from "../../../common/node/http";
import {parse_allow_entry} from "../../other/middleware/browser_proxy_policy";
import {is_private_ipv4_literal} from "../../../common/node/net";
import {clear_host_proxy_agent_cache} from "../../other/middleware/HostProxy";

const ffmpeg = require('fluent-ffmpeg');

const Mustache = require('mustache');
const cron = require("node-cron");

/**
 * 插件自定义路由注册表
 * 按 router 前缀匹配，取最长前缀命中，避免 /api 抢走 /api/foo 的请求
 */
export class PluginRouteTable {
    private routes: { prefix: string, route: PluginRoute }[] = [];

    set(route: PluginRoute) {
        this.delete(route.router);
        this.routes.push({ prefix: route.router, route });
        // 长前缀优先，保证 /api/foo 先于 /api 被匹配
        this.routes.sort((a, b) => b.prefix.length - a.prefix.length);
    }

    clear() {
        this.routes = [];
    }

    delete(prefix: string) {
        this.routes = this.routes.filter(v => v.prefix !== prefix);
    }

    get size() {
        return this.routes.length;
    }

    has(prefix: string) {
        return this.routes.some(v => v.prefix === prefix);
    }

    /** 返回命中的路由，以及 router 之后的剩余路径 */
    match(url: string): { route: PluginRoute, rest: string } | undefined {
        for (const item of this.routes) {
            if (url.startsWith(item.prefix)) {
                return { route: item.route, rest: url.slice(item.prefix.length) };
            }
        }
    }
}

/**
 * 通配域名匹配：规则形如 *.example.com，只匹配一级子域。
 * a.example.com 命中；example.com 和 a.b.example.com 都不命中，避免匹配范围超出预期。
 */
const host_matches_wildcard = (host: string, pattern: string): boolean => {
    const suffix = pattern.slice(1);  // ".example.com"
    if (!host.endsWith(suffix)) return false;
    return host.slice(0, host.length - suffix.length).indexOf(".") === -1;
};

// 全局默认主题：服务端渲染 index.html 时写进 <head>，个人主题由前端 setTheme() 覆盖
const DEFAULT_THEME: string = "colorful";

let process_copy_env: any;

export class SettingService {

    /** 分享列表缓存：绝对路径 -> 该路径的分享条目，文件列表按路径查它补 share_list */
    private share_path_map = new Map<string, {note?: string, id: string}[]>();


    /**
     * 插件自定义路由的 Express 中间件
     * 必须注册在 useExpressServer 和前端静态资源兜底之前，否则非 /api 路径会先被前端页面接走。
     */
    plugin_route_middleware() {
        return async (req: Request, res: Response, next: Function) => {
            if (await this.handle_plugin_route(req)) return;
            next();
        };
    }

    /**
     * 处理插件自定义路由
     * @returns true 表示已处理（响应已发出），false 表示未命中
     */
    public async handle_plugin_route(ctx: Request): Promise<boolean> {
        // 没有注册任何插件路由时直接跳过，不产生匹配开销
        if (this.plugin_routes.size === 0) return false;
        try {
            let c_url = ctx.originalUrl;
            if (c_url.includes("?")) {
                c_url = c_url.split("?")[0];
            }
            const hit = this.plugin_routes.match(c_url);
            if (!hit) return false;
            const plugin_route = hit.route;
            if (plugin_route.needAuth !== false) {
                const token = ctx.headers.authorization;
                if (!await this.check(token)) {
                    ctx.res.send(AuthFail('failed'));
                    ctx.res.end();
                    return true;
                }
            }
            try {
                if (plugin_route.type === 'resource') {
                    await this.handle_plugin_resource(plugin_route as PluginRoute, hit.rest, ctx);
                } else {
                    // 直接把 ctx (Express Request) 传给插件，让插件自己处理 body 等
                    const r = await (plugin_route as PluginRoute).handler(ctx, ctx.res);
                    if (r !== null && r !== undefined) {
                        ctx.res.status(200).send(r);
                    }
                }
            } catch (e) {
                ctx.res.status(500).send(Sucess(e.toString()));
            }
            return true;

            // 拦截失败
            return false;
        } catch (e) {
            ctx.res.send(Fail(e.toString()))
            console.log(e);
            return true;
        }

    }

    /**
     * 页面资源路由：本地目录映射 或 http 反向代理
     * @param rest router 之后的剩余路径（如 /a/b.js）
     */
    private async handle_plugin_resource(route: PluginRoute, rest: string, ctx: Request) {
        const location = route.location;
        if (!location) throw new Error("resource route location is required");
        if (location.startsWith("http")) {
            // 转发给第三方时剥掉本服务的凭证，避免 filecat token 泄漏给外部地址
            // todo 插件目前是需要自己写的，如果可以安装别人的插件，插件需要重新设计
            const headers: Record<string, any> = {...ctx.headers};
            delete headers['authorization'];
            delete headers['cookie'];
            delete headers['proxy-authorization'];
            const response = await HttpRequest.request({
                url: location + rest,
                method: 'GET',
                headers: headers,
                responseType: 'arraybuffer',
                validateStatus: () => true,
            });
            for (let key in response.headers) {
                // 跳过 transfer-encoding 等导致分块问题的头
                if (['transfer-encoding', 'connection'].includes(key.toLowerCase())) continue;
                ctx.res.setHeader(key, response.headers[key]);
            }
            ctx.res.status(response.status).send(Buffer.from(response.data));
            return;
        }
        let sys_file_path = path.join(location); // 可以删除 .. 符号
        let stats = await FileUtil.statSync(sys_file_path);
        if (!stats.isDirectory()) throw new Error("resource route location must be a directory");
        let p = decodeURIComponent(rest);
        if (p === "/" || !p) {
            const list = await FileUtil.readdirSync(sys_file_path);
            const ok_file_name = list.find((v => v.startsWith("index.htm") || v === "index"));
            if (!ok_file_name) throw new Error("404");
            sys_file_path = path.join(location, ok_file_name);
            stats = await FileUtil.statSync(sys_file_path);
        } else {
            sys_file_path = path.join(location, p);
            stats = await FileUtil.statSync(sys_file_path);
        }
        if (!userService.isSubPath(location, sys_file_path)) throw new Error("404");
        FileServiceImpl.download_one_file(path.basename(sys_file_path), stats.size, sys_file_path, ctx.res, {
            handle_type_: "inline",
            cache_length: route.cache_length
        });
    }

    /**
     * 插件调用的 workflow 控制函数
     * @param file_path workflow 文件绝对路径
     * @param action start 开始执行 / stop 停止运行中的实例
     * @param user_id 执行身份用户 id，不填则用 root 用户
     */
    async plugin_workflow_act(file_path: string, action: 'start' | 'stop', user_id?: string) {
        if (!path.isAbsolute(file_path)) throw new Error("workflow file_path must be absolute");
        if (!await FileUtil.access(file_path)) throw new Error("workflow file not exist");
        if (action === 'stop') {
            await workflowService.act_stop(file_path);
            return true;
        }
        if (action !== 'start') throw new Error("workflow action must be start or stop");
        // 未指定用户时用 root 用户执行
        const uid = user_id ? user_id : this.get_root_user_id();
        if (!uid) throw new Error("workflow need user_id");
        userService.check_user_auth_by_user_id(uid, UserAuth.workflow_exe);
        const user_info = userService.get_user_info_by_user_id(uid);
        // 同一 workflow 不允许并发执行
        if (workflowService.act_get_running_list().some(v => v.path === file_path)) {
            throw new Error("workflow is running");
        }
        await workflowService.exec_file(file_path, user_info);
        return true;
    }

    private get_root_user_id(): string | undefined {
        const mapping = DataUtil.get<{ [id: string]: { is_root?: boolean } }>(data_common_key.user_id_info_data_mapping);
        for (const id in mapping) {
            if (mapping[id].is_root) return id;
        }
    }

    public async check(token: string) {
        if (Cache.check(token)) {
            Cache.updateStamp(token);
            return true;
        }
        return false;
    }

    /**
     * 获取已注册的「登录鉴权」插件回调列表（替代旧版自定义登录 auth）
     * 返回 {id, handler} 数组；登录时任一 handler 返回 true 即放行。
     */
    public get_plugin_login_auth(): { id: string; handler: (headers: any, req: any) => any }[] {
        return this.plugin_login_auth_list;
    }

    /**
     * 获取已注册的「shell 命令校验」插件回调列表（替代旧版自定义 shell 命令校验）
     * 返回 {id, handler} 数组；按注册顺序依次调用。
     */
    public get_plugin_shell_cmd_check(): { id: string; handler: (token: string, cmd: string, params: any[]) => any }[] {
        return this.plugin_shell_cmd_check_list;
    }

    public get_recycle_bin_status() {
        return DataUtil.get(data_common_key.recycle_bin_status) ?? false;
    }

    // public get_customer_api_pre_key():string {
    //     return DataUtil.get(data_common_key.customer_api_pre_key)??get_sys_base_url_pre(); // 必须属于 get_sys_base_url_pre 获取的前缀内 也就是要包括 ***/api
    // }
    //
    // customer_api_pre_key_save(req) {
    //     return DataUtil.set(data_common_key.customer_api_pre_key, req.pre);
    // }

    public get_recycle_dir_str(): string {
        let v = DataUtil.get(data_common_key.recycle_bin_key) ?? "";
        if (typeof v !== "string") {
            const l = v as string[][];
            v = "";
            const item_l = [];
            for (const item of l) {
                item_l.push(item.join(' '));
            }
            v = item_l.join(";");
        }
        return v as string;
    }


    public async get_index_html() {
        const index_path = path.join(__dirname, 'dist', "index.html");
        let index_text = await FileUtil.readFileSync(index_path);
        const web_site_title = this.get_sys_env().web_site_title;
        const logo_url = await this.get_logo_url();
        // 站点访问前缀，模板的 <base href> 和 EXCALIDRAW_ASSET_PATH 都要用它
        const base_url = await get_base();
        index_text = Mustache.render(index_text.toString(), {
            Windows_FileCat: JSON.stringify({
                base_url,
                web_site_title,
                logo_url
            }), // 给前端
            web_site_title,
            base_url,
            // 浏览器标签页图标：配置了自定义 logo 就用它，否则回退到内置的 favicon 文件
            logo_favicon: logo_url || "favicon-32x32.png",
            // 全局默认主题：首屏直接渲染 link，避免等 JS 跑完才插导致闪一下。
            // light 是 base.css 里的默认样式，没有独立文件，所以不加 link。
            default_theme_css: `<link id="theme-css" rel="stylesheet" href="${DEFAULT_THEME}.css">`
        });
        // 构建产物里的 script src 是构建时固化的根路径，这里按运行时 base_url 补前缀
        return this.add_base_url_to_src(index_text.toString(), base_url);
    }

    /**
     * 给 HTML 中 script 标签的 src="/xxx" 补上 base_url 前缀
     * 构建时产物里的 script src 是固化的根路径，运行时前缀它拿不到
     * 跳过协议相对地址 //host 与已带同一前缀的地址，base_url 为空时原样返回
     */
    private add_base_url_to_src(html: string, base_url: string) {
        if (!base_url) {
            return html;
        }
        // 只处理 script 标签，已带前缀的不重复添加，// 开头是协议相对地址不能动
        const escaped = base_url.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        const re = new RegExp(`(<script\\b[^>]*?\\ssrc=")/(?!\\/|${escaped.slice(1)}/)`, "g");
        return html.replace(re, `$1${base_url}/`);
    }


    public async get_logo_url(): Promise<string> {
        const logo = (this.get_sys_env()?.logo ?? "").trim();
        if (!logo) {
            return "";
        }
        if (logo.startsWith("http")) {
            return logo;
        }
        // 本地文件路径：走后端接口读取（带上 filecat 的前缀，兼容自定义 base_url）
        // 拼文件修改时间作为版本号，文件不变则地址不变（永久缓存），文件一改立即生效
        const version = await this.get_logo_mtime();
        const query = version > 0 ? `?v=${version}` : "";
        return `${await get_sys_base_url_pre()}/setting/logo${query}`;
    }

    /** logo 文件 mtime 的缓存：键为文件绝对路径，值为 {mtime, stamp} */
    private logo_mtime_cache: { path: string; mtime: number } | null = null;


    private async get_logo_mtime() {
        const logo = (this.get_sys_env()?.logo ?? "").trim();
        if (!logo || logo.startsWith("http")) {
            this.logo_mtime_cache = null;
            return 0;
        }
        // 路径没变则命中缓存，避免每次都同步读盘
        if (this.logo_mtime_cache && this.logo_mtime_cache.path === logo) {
            return this.logo_mtime_cache.mtime;
        }
        const abs_path = this.get_log_abs_path(logo);
        let mtime = 0;
        try {
            const stats = await FileUtil.statSync(abs_path);
            if (stats.isFile()) {
                mtime = Math.floor(stats.mtimeMs);
            }
        } catch (e) {
            mtime = 0;
        }
        this.logo_mtime_cache = {path: logo, mtime};
        return mtime;
    }

    private get_log_abs_path(logo: string): string {
        return path.isAbsolute(logo) ? logo : path.join(Env.work_dir, logo);
    }

    public async read_logo_file(): Promise<Buffer | null> {
        const logo = (this.get_sys_env()?.logo ?? "").trim();
        // http 地址无需读取本地文件
        if (!logo || logo.startsWith("http")) {
            return null;
        }
        const abs_path = this.get_log_abs_path(logo);
        try {
            const stats = await FileUtil.statSync(abs_path);
            if (!stats.isFile()) {
                return null;
            }
            return await FileUtil.readFileSync(abs_path);
        } catch (e) {
            return null;
        }
    }

    public get_sys_env(): sys_env_pojo {
        const p: sys_env_pojo = DataUtil.get(data_common_key.sys_env_key) ?? {
            web_site_title: 'FileCat',
            show_login_user_info: true,
            hide_version: false,
            // http_proxy: null,
            logo: "",
            browser_proxy_allow: [],
            browser_proxy_port_start: 7000,
            browser_proxy_port_end: 8000
        }
        // if (p.http_proxy == null) {
        //     p.http_proxy = process.env.http_proxy
        //         || process.env.https_proxy
        //         || process.env.HTTP_PROXY
        //         || process.env.HTTPS_PROXY
        // }
        // 白名单兜底为空数组：读取失败/缺失时不能意外放开受限地址（策略侧仍按「白名单为空=更严」处理）
        if (!Array.isArray(p.browser_proxy_allow)) {
            p.browser_proxy_allow = [];
        }
        // 端口范围兜底（防止读取失败导致端口功能不可用）
        if (!(p.browser_proxy_port_start > 0)) {
            p.browser_proxy_port_start = 5610;
        }
        if (!(p.browser_proxy_port_end > 0)) {
            p.browser_proxy_port_end = 5710;
        }
        if (!p.control_env) {
            p.control_env = {...CONTROL_ENV_DEFAULT};
        }
        return p;
    }

    /**
     * 保存系统环境设置。
     * 合并语义：只处理请求里传了的字段，未传的字段保留原值。
     * 这样「通用设置」和「网页代理」等多个 card 可以各自只提交自己负责的字段，互不覆盖。
     */
    public async set_sys_env(req: Partial<sys_env_pojo>) {
        // 用数据库原始值做基线（避免 get_sys_env 的环境变量兜底被固化写回）
        const base: sys_env_pojo = DataUtil.get(data_common_key.sys_env_key) ?? {
            web_site_title: 'FileCat',
            show_login_user_info: true,
            hide_version: false,
            http_proxy: null,
            logo: "",
            browser_proxy_allow: [],
            browser_proxy_port_start: 5610,
            browser_proxy_port_end: 5710
        };
        const result: sys_env_pojo = {...base};
        for (const [key, value] of Object.entries(req ?? {})) {
            if (value === undefined) {
                continue;
            }
            (result as any)[key] = value;
        }
        // logo 可能被替换，清掉 mtime 缓存，保证下次取到新的版本号
        this.logo_mtime_cache = null;
        // 白名单条目做格式校验：非法条目直接丢弃（宁可少放行，不可误放行）
        if (Array.isArray(result.browser_proxy_allow)) {
            result.browser_proxy_allow = result.browser_proxy_allow
                .map(v => String(v ?? '').trim())
                .filter(v => !!v && parse_allow_entry(v) !== null);
        } else {
            result.browser_proxy_allow = [];
        }
        // 端口范围兜底校验（保证 start <= end，且在合法端口区间内）
        result.browser_proxy_port_start = Number(result.browser_proxy_port_start);
        result.browser_proxy_port_end = Number(result.browser_proxy_port_end);
        if (!(result.browser_proxy_port_start >= 1 && result.browser_proxy_port_start <= 65535)) {
            result.browser_proxy_port_start = 5610;
        }
        if (!(result.browser_proxy_port_end >= result.browser_proxy_port_start && result.browser_proxy_port_end <= 65535)) {
            result.browser_proxy_port_end = result.browser_proxy_port_start;
        }
        // 环境控制：保存原始文本，同时解析出运行时用的结构
        if (typeof result.control_env_str === "string") {
            // yaml 语法错误直接抛给前端，避免存进一份解析不了的配置
            const parsed = parse_yaml(result.control_env_str);
            result.control_env = this.normalize_control_env(parsed);
        }
        // 读取 local_setting_paths 里的外部配置合并进来，存库的是合并后的结果
        await this.load_local_settings(result.control_env);
        clear_host_proxy_agent_cache();
        return DataUtil.set(data_common_key.sys_env_key, result);
    }

    /**
     * 把外部 yaml 文件的内容按规则合并到 control_env。
     * 只对顶级 key 处理，不做对象深度合并：
     * 1. 值不是对象：直接覆盖
     * 2. 值是对象：把其中的 k-v 覆盖进目标对象的同名 key
     * 3. 值是数组：元素 push 追加到目标数组
     * local_setting_paths 是加载清单本身，外部文件里出现也忽略，避免递归加载。
     */
    private merge_local_settings(base: control_env_pojo, extra: any) {
        if (!extra || typeof extra !== "object" || Array.isArray(extra)) return;
        for (const [key, value] of Object.entries(extra)) {
            if (key === "local_setting_paths") continue; // 避免递归
            if (value === undefined || value === null) continue;
            const current = (base as any)[key];
            if (Array.isArray(value)) {
                // 数组一律追加：外部文件用来往白名单、转发规则里补条目
                if (!Array.isArray(current)) {
                    (base as any)[key] = [];
                }
                (base as any)[key].push(...value);
                continue;
            }
            if (typeof value === "object") {
                // 对象只覆盖一层属性，不做递归，允许 https 这类配置只改其中一部分
                if (!current || typeof current !== "object" || Array.isArray(current)) {
                    (base as any)[key] = {};
                }
                for (const [sub_key, sub_value] of Object.entries(value)) {
                    if (sub_value === undefined) continue;
                    (base as any)[key][sub_key] = sub_value;
                }
                continue;
            }
            (base as any)[key] = value;
        }
    }

    /**
     * 读取 local_setting_paths 里的每个文件并合并到 control_env。
     * 文件不存在直接跳过，其它读取/解析错误照常抛出，避免配置静默不生效。
     */
    private async load_local_settings(base: control_env_pojo) {
        const paths = base.local_setting_paths;
        if (!paths?.length) return;
        for (const file_path of paths) {
            if (!is_absolute_path(file_path)) {
                throw `local_setting_paths entry must be an absolute path: ${file_path}`;
            }
            let text: string;
            try {
                text = await fs.promises.readFile(file_path, "utf-8");
            } catch (e: any) {
                // 只有“文件不存在”才跳过，权限不足等其它问题要让用户看到
                if (e?.code === "ENOENT") continue;
                throw `failed to read ${file_path}: ${e?.message ?? e}`;
            }
            this.merge_local_settings(base, parse_yaml(text));
        }
    }

    /**
     * 规整 control_env 结构。
     * 配置文本由用户手写，类型写错（如 allowed_hosts 写成字符串）时直接报错，
     * 不做静默兜底，否则运行时会莫名其妙不生效。
     */
    private normalize_control_env(raw: any): control_env_pojo {
        const result: control_env_pojo = {};
        if (!raw || typeof raw !== "object") return result;
        const str_list = (v: any, name: string): string[] | undefined => {
            if (v === undefined || v === null) return undefined;
            if (!Array.isArray(v)) throw `${name} must be a list`;
            return v.map(it => `${it}`);
        };
        if (raw.http_proxy !== undefined && raw.http_proxy !== null) {
            const http_proxy = `${raw.http_proxy}`.trim();
            // Must start with http(s):// when not empty, an invalid proxy makes every request fail silently.
            if (http_proxy !== "" && !/^https?:\/\//i.test(http_proxy)) {
                throw "http_proxy must start with http(s)://";
            }
            result.http_proxy = http_proxy;
        }
        if (raw.local_setting_paths !== undefined && raw.local_setting_paths !== null) {
            if (!Array.isArray(raw.local_setting_paths)) throw "local_setting_paths must be a list";
            result.local_setting_paths = raw.local_setting_paths
                .map((it: any) => `${it ?? ""}`.trim())
                .filter((it: string) => it !== "");
        }
        result.allowed_hosts = str_list(raw.allowed_hosts, "allowed_hosts");
        result.forbid_hosts = str_list(raw.forbid_hosts, "forbid_hosts");
        if (raw.allowed_private_host !== undefined && raw.allowed_private_host !== null) {
            result.allowed_private_host = !!raw.allowed_private_host;
        }
        if (raw.proxy_rules !== undefined && raw.proxy_rules !== null) {
            if (!Array.isArray(raw.proxy_rules)) throw "proxy_rules must be a list";
            result.proxy_rules = raw.proxy_rules.map((it: any, i: number) => {
                if (!it || typeof it !== "object") throw `proxy_rules[${i}] must be an object`;
                if (!it.host) throw `proxy_rules[${i}].host must not be empty`;
                // In target_from_path mode the target comes from the request path, no target needed.
                const from_path = it.target_from_path === true;
                // target and root are mutually exclusive: one proxies to a service, the other serves a local dir.
                const has_target = it.target !== undefined && it.target !== null && `${it.target}`.trim() !== "";
                const has_root = it.root !== undefined && it.root !== null;
                if (has_target && has_root) throw `proxy_rules[${i}] target and root are mutually exclusive`;
                if (from_path && has_root) throw `proxy_rules[${i}] target_from_path and root are mutually exclusive`;
                if (!from_path && !has_target && !has_root) throw `proxy_rules[${i}] requires one of target, root or target_from_path`;
                // target is meaningless in target_from_path mode, reject it to avoid confusion.
                if (from_path && has_target) throw `proxy_rules[${i}] target must not be set when target_from_path is on`;
                let root: control_env_proxy_root = undefined;
                if (has_root) {
                    if (typeof it.root !== "object" || Array.isArray(it.root)) throw `proxy_rules[${i}].root must be an object`;
                    const root_path = it.root.path === undefined || it.root.path === null ? "" : `${it.root.path}`.trim();
                    if (root_path === "") throw `proxy_rules[${i}].root.path must not be empty`;
                    if (!is_absolute_path(root_path)) throw `proxy_rules[${i}].root.path must be an absolute path`;
                    root = {path: root_path};
                    if (it.root.index_file_name !== undefined && it.root.index_file_name !== null) {
                        const index_file_name = `${it.root.index_file_name}`.trim();
                        // Keep the bare file name, a path would make express.static index behavior unpredictable.
                        if (index_file_name !== "") root.index_file_name = index_file_name;
                    }
                    if (it.root.spa !== undefined && it.root.spa !== null) {
                        root.spa = !!it.root.spa;
                    }
                    // fallback and fallback_status are mutually exclusive, filling both leaves the result ambiguous.
                    if (it.root.fallback !== undefined && it.root.fallback !== null) {
                        const fallback = `${it.root.fallback}`.trim();
                        if (fallback !== "") root.fallback = fallback;
                    }
                    if (it.root.fallback_status !== undefined && it.root.fallback_status !== null) {
                        const code = Number(it.root.fallback_status);
                        if (!Number.isInteger(code) || code < 100 || code > 599) {
                            throw `proxy_rules[${i}].root.fallback_status must be an integer between 100 and 599`;
                        }
                        root.fallback_status = code;
                    }
                    if (root.fallback !== undefined && root.fallback_status !== undefined) {
                        throw `proxy_rules[${i}].root fallback and fallback_status are mutually exclusive`;
                    }
                }
                // The target must be http/https so the proxy layer never sees an unexpected protocol.
                if (has_target && !/^https?:\/\//i.test(`${it.target}`)) throw `proxy_rules[${i}].target must start with http(s)://`;
                let path = it.path === undefined || it.path === null ? undefined : `${it.path}`;
                if (path && !path.startsWith("/")) throw `proxy_rules[${i}].path must start with /`;
                let rewrite = it.rewrite === undefined || it.rewrite === null ? undefined : `${it.rewrite}`;
                if (rewrite !== undefined && rewrite !== "") {
                    if (!rewrite.startsWith("/")) throw `proxy_rules[${i}].rewrite must start with /`;
                    // Without a path prefix there is nothing to replace.
                    if (!path) throw `proxy_rules[${i}] rewrite requires path`;
                }
                // Outbound proxy address, only a standard url with protocol is accepted.
                let proxy_url = it.proxy_url === undefined || it.proxy_url === null ? undefined : `${it.proxy_url}`.trim();
                if (proxy_url !== undefined && proxy_url !== "") {
                    if (!/^https?:\/\//i.test(proxy_url)) {
                        throw `proxy_rules[${i}].proxy_url must start with http:// or https://`;
                    }
                    // Static directory rules never forward, so proxy_url would silently do nothing.
                    if (!has_target && !from_path) throw `proxy_rules[${i}].proxy_url only works together with target`;
                }
                // allow_targets only normalizes the list here, matching happens at request time.
                // An empty list is valid and blocks every target, all requests get 400.
                let allow_targets: string[] = undefined;
                if (it.allow_targets !== undefined && it.allow_targets !== null) {
                    if (!from_path) throw `proxy_rules[${i}].allow_targets only works in target_from_path mode`;
                    if (!Array.isArray(it.allow_targets)) throw `proxy_rules[${i}].allow_targets must be a list`;
                    const list = it.allow_targets
                        .map((v: any) => `${v}`.trim().toLowerCase())
                        .filter((v: string) => v !== "");
                    for (const item of list) {
                        // Only host[:port] or *.domain, no protocol and no path.
                        if (/\/\/|^https?:|\//.test(item)) {
                            throw `proxy_rules[${i}].allow_targets item ${item} must be a domain or *.domain without protocol and path`;
                        }
                    }
                    allow_targets = list;
                }
                // target_from_path works without allow_targets, omitting it allows any target.
                if (from_path && allow_targets === undefined) allow_targets = null;
                return {
                    host: `${it.host}`.toLowerCase(),
                    path,
                    target: has_target ? `${it.target}`.trim().replace(/\/+$/, "") : undefined,
                    root,
                    rewrite: rewrite === "" ? undefined : rewrite,
                    proxy_url: proxy_url === "" ? undefined : proxy_url,
                    websocket: it.websocket === undefined ? true : !!it.websocket,
                    target_from_path: from_path ? true : undefined,
                    allow_targets,
                };
            });
        }
        if (raw.https !== undefined && raw.https !== null) {
            if (typeof raw.https !== "object") throw "https must be an object";
            const h = raw.https;
            const result_https: any = {};
            if (h.open !== undefined && h.open !== null) {
                result_https.open = !!h.open;
            }
            const opt_str = (v: any, name: string) => {
                if (v === undefined || v === null) return undefined;
                if (typeof v !== "string") throw `${name} must be a string`;
                return v.trim();
            };
            // cert/key can be a file path or PEM content, only the string type is checked here
            result_https.default_cert = opt_str(h.default_cert, "https.default_cert");
            result_https.default_key = opt_str(h.default_key, "https.default_key");
            if (h.cert_list !== undefined && h.cert_list !== null) {
                if (!Array.isArray(h.cert_list)) throw "https.cert_list must be a list";
                result_https.cert_list = h.cert_list.map((it: any, i: number) => {
                    if (!it || typeof it !== "object") throw `https.cert_list[${i}] must be an object`;
                    const cert = opt_str(it.cert, `https.cert_list[${i}].cert`);
                    const key = opt_str(it.key, `https.cert_list[${i}].key`);
                    // cert and key must come in pairs, TLS handshake fails otherwise
                    if (!cert) throw `https.cert_list[${i}].cert must not be empty`;
                    if (!key) throw `https.cert_list[${i}].key must not be empty`;
                    let server_name = it.server_name === undefined || it.server_name === null ? undefined : `${it.server_name}`.trim().toLowerCase();
                    if (server_name === "") server_name = undefined;
                    return {server_name, cert, key};
                });
            }
            // A default cert pair is required: clients without SNI rely on it,
            // otherwise there is no certificate to pick at startup (same as load_https_context in main.ts)
            if (result_https.open) {
                if (!result_https.default_cert || !result_https.default_key) {
                    throw "https.open requires default_cert and default_key as the default certificate";
                }
            }
            result.https = result_https;
        }
        return result;
    }

    /**
     * 获取 filecat 系统全局 http 代理地址（空表示未设置）。
     * 优先级：环境控制 yaml 里的 http_proxy > 历史通用设置里的 http_proxy > 环境变量。
     * 兼容历史：老用户把地址填在通用设置里，升级后仍能生效，重新保存一次环境控制即可迁移过来。
     */
    public get_http_proxy(): string {
        const env = this.get_sys_env();
        return env?.control_env?.http_proxy;
    }

    /**
     * 判断 Host 头是否放行。
     * 存在 forbid_hosts（未注释）时命中即拒；
     * 存在 allowed_hosts（未注释）时必须命中。
     * 正则均为完整匹配，Host 只取主机名（去掉端口）。
     */
    public check_host_allow(host_header: string): boolean {
        const env = this.get_sys_env().control_env;
        if (!env) return true;
        const allowed = env.allowed_hosts;
        const forbid = env.forbid_hosts;
        // 两项都未启用（默认状态，零开销）
        if (!allowed && !forbid ) return true;
        const host = String(host_header ?? '').split(":")?.[0];
        if (!host) return false;
        if(env.allowed_private_host && is_private_ipv4_literal(host)) {
            return true;
        }
        const hit = (list: string[]) => list.some(r => new RegExp(`^(?:${r})$`, 'i').test(host));
        if (forbid !== undefined && hit(forbid)) {
            return false;
        }
        if (allowed !== undefined && !hit(allowed)) {
            return false;
        }
        return true;
    }

    /**
     * 按 Host 头匹配域名转发规则。
     * 匹配顺序：先精确比 host（大小写不敏感），没有精确命中再试 *.example.com 通配；
     * 通配只匹配一级子域（a.example.com 命中，a.b.example.com 和 example.com 不命中）。
     * 同一域名有多条规则时，path 更具体（更长）的优先，与 nginx 的 location 前缀匹配一致。
     * 没命中返回 null（继续走 filecat 自己的路由）。
     */
    public match_proxy_rule(host_header: string, url: string): control_env_proxy_rule & {pre_path: string} {
        const env = this.get_sys_env().control_env;
        const rules = env?.proxy_rules;
        if (!rules?.length) return null;
        const host = String(host_header ?? '').split(":")?.[0].toLowerCase();
        if (!host) return null;
        const req_path = (url ?? "/").split("?")[0];

        // 先找精确 host，再找通配 host：精确优先，避免通配规则抢走精确配置
        let hit: control_env_proxy_rule = null;
        let hit_wildcard = false;
        for (const rule of rules) {
            const is_wildcard = rule.host.startsWith("*.");
            if (is_wildcard) {
                if (!host_matches_wildcard(host, rule.host)) continue;
            } else if (rule.host !== host) {
                continue;
            }
            if (rule.path) {
                // path 以 / 结尾时（如 /https://）不能再补一个 /，否则永远匹配不上
                const prefix = rule.path.endsWith("/") ? rule.path : rule.path + "/";
                if (!(req_path === rule.path || req_path.startsWith(prefix))) continue;
            }
            if (!hit) {
                hit = rule;
                hit_wildcard = is_wildcard;
                continue;
            }
            // 精确规则永远优先于通配规则
            if (hit_wildcard && !is_wildcard) {
                hit = rule;
                hit_wildcard = false;
                continue;
            }
            if (hit_wildcard !== is_wildcard) continue;
            // 同类型下取 path 最长的那条
            if ((rule.path ?? "").length > (hit.path ?? "").length) {
                hit = rule;
            }
        }
        if (!hit) return null;
        return {...hit, pre_path: hit.path ?? ""};
    }

    // 获取电子书阅读器全局设置。存档即完整快照，无存档（首次）时用默认值。
    public get_ebook_setting(): ebook_setting_pojo {
        const saved = DataUtil.get(data_common_key.ebook_setting_key);
        return saved ? saved as ebook_setting_pojo : {...EBOOK_SETTING_DEFAULT};
    }

    // 保存电子书阅读器全局设置。只处理请求里传了的字段，未传的保留原值。
    public set_ebook_setting(req: Partial<ebook_setting_pojo>): ebook_setting_pojo {
        const result = {...this.get_ebook_setting()};
        for (const [key, value] of Object.entries(req ?? {})) {
            if (value === undefined) {
                continue;
            }
            (result as any)[key] = value;
        }
        DataUtil.set(data_common_key.ebook_setting_key, result);
        return result;
    }

    // 获取 md 编辑器全局设置。存档即完整快照，无存档（首次）时用默认值。
    public get_md_editor_setting(): md_editor_setting_pojo {
        const saved = DataUtil.get(data_common_key.md_editor_setting_key);
        return saved ? saved as md_editor_setting_pojo : {...MD_EDITOR_SETTING_DEFAULT};
    }

    // 保存 md 编辑器全局设置。只处理请求里传了的字段：
    // 配了校验规则的校验后存，校验不通过保留原值；没配规则的原样存。
    public set_md_editor_setting(req: Partial<md_editor_setting_pojo>): md_editor_setting_pojo {
        const result = {...this.get_md_editor_setting()};
        for (const [key, value] of Object.entries(req ?? {})) {
            const check = MD_EDITOR_SETTING_FIELDS[key];
            if (!check) {
                result[key] = value;
                continue;
            }
            const ok = check(value);
            if (ok !== null) {
                result[key] = ok;
            }
        }
        DataUtil.set(data_common_key.md_editor_setting_key, result);
        return result;
    }

    /**
     * 获取版本检测地址（npm registry），首页顶栏的版本检测走这里
     */
    public get_version_check_url(): string {
        const data = DataUtil.get(data_common_key.auto_upgrade_setting) as { version_check_url?: string } | null;
        return data?.version_check_url || 'https://registry.npmjs.org';
    }

    public get_recycle_dir_map_list(): string[][] {
        let v = DataUtil.get(data_common_key.recycle_bin_key) ?? []
        if (typeof v === "string") {
            const list = v.split(";");
            const key_map_list: string[][] = [];
            for (const item of list) {
                const l = item.split(' ');
                key_map_list.push(l);
            }
            v = key_map_list;
        }
        return v as string[][];
    }

    getToken(): TokenSettingReq {
        return DataUtil.get(data_common_key.token_setting);
    }

    saveToken(mode: TokenTimeMode, length: number, persist?: boolean, session_mode?: TokenSessionMode,
              login_max_fail?: number, login_lock_minutes?: number) {
        if (mode === TokenTimeMode.close) {
            Cache.set_default_time_len(60 * 60 * 1000);
        } else if (mode === TokenTimeMode.length) {
            Cache.set_default_time_len(length * 1000);
        } else if (mode === TokenTimeMode.forver) {
            Cache.set_default_time_len(-1);
        }
        // 未传或非法值一律按默认的独立 token 处理
        let session = TokenSessionMode.independent;
        if (session_mode === TokenSessionMode.reuse || session_mode === TokenSessionMode.single) {
            session = session_mode;
        }
        Cache.set_session_mode(session);
        // 登录失败锁定的两个配置，未传时保留原值
        const old = this.getToken();
        const max_fail = login_max_fail ?? old?.login_max_fail ?? 0;
        const lock_minutes = login_lock_minutes ?? old?.login_lock_minutes ?? 0;
        DataUtil.set(data_common_key.token_setting,
            {mode, length, persist, session_mode: session, login_max_fail: max_fail, login_lock_minutes: lock_minutes});
    }

    share_timer: NodeJS.Timeout[] = []

    public reset_share() {

        // 清理旧timer
        if (this.share_timer) {
            for (const it of this.share_timer) {
                clearTimeout(it);
            }
        }
        this.share_timer = [];

        const share_list = this.get_share_file_list();
        const new_share_list = [];
        for (const it of share_list) {
            if (it.left_hour == null || it.left_hour < 0) {
                new_share_list.push(it);
                continue;
            }
            const now = Date.now();
            const targetTime =
                it.time_stamp + it.left_hour * 3600000;
            if (targetTime <= now) {
                // 过期直接跳过
                continue;
            }
            new_share_list.push(it);
            const delay = targetTime - now;
            const timer = setTimeout(() => {
                this.reset_share();
            }, delay);
            this.share_timer.push(timer);
        }
        DataUtil.set(data_common_key.share_file_list_key, new_share_list);
        this.build_share_path_map();
    }


    public init() {
        const data = DataUtil.get(data_common_key.token_setting);
        // mode 可能是 0（关闭），不能写成 !!data['mode']
        if (!!data && data['mode'] !== undefined) {
            this.saveToken(data['mode'], data["length"], data['persist'], data['session_mode'],
                data['login_max_fail'], data['login_lock_minutes']);
        }
        // 加载用户持久化的进程环境变量覆盖（重启后生效）
        this.init_process_env_override();
        // 高版本的 npm 也需要用pty环境了
        const shell_list = ['bash', 'sh', 'cmd.exe', 'pwsh.exe', 'powershell.exe', 'vim', 'nano', 'cat', 'tail']; // 一些必须用 node_pty 执行的 powershell 不行 必须得 powershell.exe
        if (!DataUtil.get(data_common_key.cmd_use_pty_key)) {
            DataUtil.set(data_common_key.cmd_use_pty_key, shell_list);
        }


        // 处理分享
        this.reset_share()
    }

    // update_files_setting: FileSettingItem[];
    ai_agent_setting(): { models: ai_agent_Item[] } {
        const r = DataUtil.get(data_common_key.ai_agent_model_setting, file_key.ai_setting_data) as any;
        if (!r) {
            const doubao_pojo = new ai_agent_Item()
            // 默认添加豆包的 api
            doubao_pojo.url = "https://ark.cn-beijing.volces.com/api/v3/chat/completions"
            doubao_pojo.model = "doubao-seed-1-6"
            doubao_pojo.note = "豆包模型"
            doubao_pojo.open = false
            doubao_pojo.yaml_env = ai_agent_item_dotenv_default
            const longcat_pojo = new ai_agent_Item()
            longcat_pojo.url = 'https://api.longcat.chat/openai/v1/chat/completions'
            longcat_pojo.model = "LongCat-Flash-Chat"
            longcat_pojo.note = "美团龙猫"
            longcat_pojo.open = false
            longcat_pojo.yaml_env = ai_agent_item_dotenv_default
            const zhipu_pojo = new ai_agent_Item()
            zhipu_pojo.url = 'https://open.bigmodel.cn/api/paas/v4/chat/completions'
            zhipu_pojo.model = "glm-5"
            zhipu_pojo.note = "智谱"
            zhipu_pojo.open = false
            zhipu_pojo.yaml_env = ai_agent_item_dotenv_default
            const openai_pojo = new ai_agent_Item()
            openai_pojo.url = 'https://api.openai.com/v1/chat/completions'
            openai_pojo.model = "gpt-4o-mini" // 或 gpt-4.1 / gpt-5.3
            openai_pojo.note = "OpenAI"
            openai_pojo.open = false
            openai_pojo.yaml_env = ai_agent_item_dotenv_default
            const xiaomi_pojo = new ai_agent_Item()
            xiaomi_pojo.url = 'https://api.xiaomimimo.com/v1/chat/completions'
            xiaomi_pojo.model = "mimo-v2-pro"
            xiaomi_pojo.note = "小米AI"
            xiaomi_pojo.open = false
            xiaomi_pojo.yaml_env = ai_agent_item_dotenv_default
            const deepseek_pojo = new ai_agent_Item()
            deepseek_pojo.url = 'https://api.deepseek.com/v1/chat/completions'
            deepseek_pojo.model = "deepseek-v4-pro"
            deepseek_pojo.note = "deepseek"
            deepseek_pojo.open = false
            deepseek_pojo.yaml_env = ai_agent_item_dotenv_default
            deepseek_pojo.request_type = 'completions'
            return {
                models: [
                    doubao_pojo, longcat_pojo, zhipu_pojo, openai_pojo, xiaomi_pojo, deepseek_pojo
                ]
            }
        } else {
            return r
        }
    }

    ai_mcp_setting(): { list: ai_mcp_server_item[] } {
        return DataUtil.get(data_common_key.ai_agent_mcp_setting, file_key.ai_setting_data) ?? {
            list: []
        };
    }

    /** AI 全局默认设置（prompt / 请求参数 json / 额外参数 ini），对所有供应商生效 */
    ai_agent_global_setting(): ai_agent_global_setting {
        return DataUtil.get(data_common_key.ai_agent_global_setting, file_key.ai_setting_data) ?? {};
    }

    ai_agent_global_setting_save(data: ai_agent_global_setting) {
        DataUtil.set(data_common_key.ai_agent_global_setting, data, file_key.ai_setting_data);
    }

    // 系统会话提示词
    ai_system_prompts_get(): ai_system_prompt_item[] {
        return DataUtil.get(data_common_key.ai_system_prompts, file_key.ai_setting_data) ?? [];
    }

    ai_system_prompts_save(list: ai_system_prompt_item[]) {
        DataUtil.set(data_common_key.ai_system_prompts, list, file_key.ai_setting_data);
    }

    // ============ 机器人配置 ============

    ai_rebot_setting(): ai_rebot_setting {
        return DataUtil.get(data_common_key.ai_rebot_setting, file_key.ai_setting_data) ?? {list: []};
    }

    ai_rebot_setting_save(data: ai_rebot_setting) {
        DataUtil.set(data_common_key.ai_rebot_setting, data, file_key.ai_setting_data);
    }

    async ai_mcp_setting_save(token: string, data: { list: ai_mcp_server_item[] }) {
        const source_item = this.ai_mcp_setting();
        if (data?.list != null) {
            for (const it of data.list) {
                if (it.transport === "http") {
                    if (it.endpoint) {
                        try {
                            new URL(it.endpoint);
                        } catch {
                            throw new Error(`MCP HTTP endpoint 无效: ${it.endpoint}`);
                        }
                    }
                } else if (it.cwd) {
                    userService.check_user_path(token, it.cwd);
                }
            }
            source_item.list = data.list;
        }
        DataUtil.set(data_common_key.ai_agent_mcp_setting, source_item, file_key.ai_setting_data);
        // 注意：这里不再同步 await reloadMcp()。
        // MCP server 启动可能很慢，走 HTTP 会阻塞保存接口；
        // 改为由前端保存成功后通过 WS（CmdType.mcp_reload）触发加载，
        // 加载状态通过 CmdType.mcp_status 实时推送。
    }

    ai_docs_setting(): ai_docs_setting {
        return DataUtil.get(data_common_key.ai_agent_docs_setting, file_key.ai_setting_data) ?? {
            list: [],
            param: ai_docs_setting_param_default
        }
    }

    async ai_docs_setting_save(token, data: ai_docs_setting) {
        const source_item = this.ai_docs_setting()
        if (data.list != null) {
            for (const it of data.list) {
                userService.check_user_path(token, it.dir)
            }
            source_item.list = data.list
        }
        if (data.param != null) {
            source_item.param = data.param
        }
        DataUtil.set(data_common_key.ai_agent_docs_setting, source_item, file_key.ai_setting_data);
        if (data.docs_update_tag) {
            ai_agentService.init().catch(console.error);
        }
    }

    // 获取文件分享列表
    get_share_file_list(): file_share_item[] {
        const list: file_share_item[] = DataUtil.get(data_common_key.share_file_list_key) ?? []
        const statics: any = DataUtil.get(data_common_key.share_file_list_key_download_statics, file_key.statics_tag) ?? {}
        for (const item of list) {
            item.download_num = statics[item.id]
        }
        return list;
    }

    /**
     * 分享路径缓存：绝对路径 -> 该路径上的分享条目。
     * 文件列表按每个文件的绝对路径直接查这张表，不用每次遍历整个分享列表。
     * 只在系统初始化和分享列表更新时（都走 init_share）重建。
     */
    private build_share_path_map(): void {
        this.share_path_map.clear();
        for (const item of this.get_share_file_list()) {
            const brief = {note: item.note, id: item.id};
            const exist = this.share_path_map.get(item.path);
            if (exist) {
                exist.push(brief);
                continue;
            }
            this.share_path_map.set(item.path, [brief]);
        }
    }

    /** 取分享路径缓存，调用方不能修改它 */
    get_share_path_map(): Map<string, {note?: string, id: string}[]> {
        return this.share_path_map;
    }

    /** 分享设置：show_share_info 为空或 false 时，文件列表不补分享信息 */
    get_share_file_setting(): share_file_setting {
        return DataUtil.get(data_common_key.share_file_share_setting) ?? {};
    }

    get_show_share_info(): boolean {
        return this.get_share_file_setting()?.show_share_info === true;
    }

    set_share_file_setting(setting: share_file_setting) {
        DataUtil.set(data_common_key.share_file_share_setting, setting);
    }

    add_share_file(item: file_share_item, token) {
        const list = this.get_share_file_list()
        list.push(item)
        this.set_share_file_list(list, token)
    }

    set_share_file_list(list: file_share_item[], token) {
        const time = Date.now()
        const keys = new Set()
        for (const item of list) {
            userService.check_user_path(token, item.path)
            if (!item.id) {
                item.id = generateRandomHash(15)
            }
            if (!item.time_stamp) {
                item.time_stamp = time
            }
            keys.add(item.id)
        }
        DataUtil.set(data_common_key.share_file_list_key, list);
        // 清理一下统计
        const statics: any = DataUtil.get(data_common_key.share_file_list_key_download_statics, file_key.statics_tag);
        if (statics) {
            for (const key of Object.keys(statics)) {
                if (!keys.has(key)) {
                    delete statics[key]
                }
            }
            DataUtil.set(data_common_key.share_file_list_key_download_statics, statics, file_key.statics_tag);
        }
        // 最后重置一下过期时间设置
        this.reset_share()
    }

    public getFilesSetting(token) {
        // if (this.update_files_setting) {
        //     return this.update_files_setting;
        // }
        // const items: FileSettingItem[] = DataUtil.get(files_pre_mulu_key);
        //
        // const list = items ?? [];
        // if (!list.find(v => v.default)) {
        //     base.default = true;
        // }
        // this.update_files_setting = [base, ...list];
        // return this.update_files_setting;
        const user_data = userService.get_user_info_by_token(token);
        const base = new FileSettingItem();
        base.path = user_data.cwd;
        base.note = "default";
        let ok = true;
        for (const item of user_data?.folder_items ?? []) {
            if (item.default) {
                ok = false;
                break;
            }
        }
        if (ok) base.default = true;
        // 补全子目录的相对路径，前端用它跳转
        const folder_items = user_data?.folder_items ?? [];
        for (const item of folder_items) {
            for (const child of item.children ?? []) {
                child.rel = path.relative(item.path, child.path);
            }
        }
        return {
            dirs: [base, ...folder_items],
            quick_cmd: [...user_data?.quick_cmd ?? []],
            file_quick_cmd: [...user_data?.file_quick_cmd ?? []]
        };
    }

    public async saveFilesSetting(data: {
        dirs: FileSettingItem[],
        quick_cmd: QuickCmdItem[],
        file_quick_cmd: FileQuickCmdItem[]
    }, token: string) {
        const user_data = userService.get_user_info_by_token(token);
        if (data.dirs) {
            const items = data.dirs;
            if (!Array.isArray(items) || items.length === 0) {
                return;
            }
            items.shift(); // 删除系统的

            // 校验路径是否合法
            for (const item of items) {
                userService.check_user_path(token, item.path);
                // Validate children: must live under the parent and must not equal it
                if (item.children) {
                    const exists: string[] = [];
                    for (const child of item.children) {
                        if (child.path === item.path) {
                            throw "child path must not equal the parent path";
                        }
                        if (!userService.isSubPath(item.path, child.path)) {
                            throw `child path ${child.path} is not under the parent path ${item.path}`;
                        }
                        if (exists.includes(child.path)) {
                            throw `duplicate child path ${child.path}`;
                        }
                        exists.push(child.path);
                        child.default = false;
                        child.rel = path.relative(item.path, child.path);
                    }
                }
            }
            user_data.folder_items = items;
            let index;
            for (const v of items) {
                if (v.default)
                    index = v.index
            }
            user_data.folder_item_now = index; // 使用默认的 cwd
            if (index === undefined || index === null) {
                user_data.folder_item_now = 0; // 回到默认
            }

        } else if (data.quick_cmd) {
            user_data.quick_cmd = data.quick_cmd;
        } else if (data.file_quick_cmd) {
            user_data.file_quick_cmd = data.file_quick_cmd;
        }
        await userService.save_user_info(user_data.id, user_data);
        // DataUtil.set(files_pre_mulu_key, items);
        // const obj = Cache.getValue(token);
        // obj["root_index"] = 0; // 回到默认
        // this.update_files_setting = null;
    }

    public getFileRootPathById(user_id: string): string {
        const user_data = userService.get_user_info_by_user_id(user_id);
        return get_user_now_pwd(user_data)
    }


    public getFileRootPath(token: string): string {
        // const obj = Cache.getValue(token);
        // const index = obj ? obj["root_index"] ?? null : null;
        // const list = this.getFilesSetting(token);
        // if (index !== null) {
        //     return list[index].path;
        // } else {
        //     for (const item of list) {
        //         if (item.default) {
        //             return item.path;
        //         }
        //     }
        // }
        const user_data = userService.get_user_info_by_token(token);
        return get_user_now_pwd(user_data)
    }

    cacheSysSoftwareItem: SysSoftwareItem[];

    async getFfmpeg() {
        const list = await this.getSoftware();
        for (const item of list) {
            if (item.id === SysSoftware.ffmpeg && item.installed && !!item.path) {
                ffmpeg.setFfmpegPath(item.path);
            }
        }
        return ffmpeg;
    }

    smartctl: string

    async getSmartctl() {
        const list = await settingService.getSoftware();
        for (const item of list) {
            if (item.id === SysSoftware.smartmontools && item.installed && !!item.path) {
                this.smartctl = item.path;
            }
        }
        return this.smartctl;
    }

    // ntfs_3g:string
    //
    // async get_ntfs_3g() {
    //     const list = await settingService.getSoftware();
    //     for (const item of list) {
    //         if (item.id === SysSoftware.ntfs_3g && item.installed && !!item.path) {
    //             this.ntfs_3g = item.path;
    //         }
    //     }
    //     return this.ntfs_3g;
    // }

    // ufw 的「启用」应看 ufw 规则状态（ufw status 输出的 Status: active），
    // 而不是 systemd 的 ufw.service 是否 active。二者可能不一致：
    // ufw.service 可能 active（开机自启的 Unit 在运行），但 ufw 规则本身被 disable（Status: inactive），
    // 会导致「已启用 ✓」与「规则列表：不活动」互相矛盾。
    private async backend_active(): Promise<boolean> {
        try {
            const out = (await SystemUtil.execAsync("ufw status")).toString();
            return /Status:\s*active/i.test(out);
        } catch (e) {
            return false;
        }
    }

    public async getSoftware() {
        if (this.cacheSysSoftwareItem) {
            return this.cacheSysSoftwareItem;
        }
        const items: SysSoftwareItem[] = DataUtil.get(data_common_key.sys_software);
        const map = new Map();
        for (const item of items ?? []) {
            map.set(item.id, item);
        }
        const list: SysSoftwareItem[] = [];
        const s = sysType === SysEnum.win ? ";" : ":";
        const env_list = settingService.get_env_path().split(s)
        for (const key of Object.keys(SysSoftware)) {
            const pojo = new SysSoftwareItem();
            pojo.id = SysSoftware[key];
            const item = map.get(pojo.id);
            pojo.path = item?.path
            if (pojo.path) {
                pojo.installed = SystemUtil.commandIsExistArgv(pojo.path, []);
            } else {
                for (const p of env_list) {
                    const v = await FileUtil.get_exe_path_by_env_dir(p, pojo.id)
                    if (v) {
                        pojo.path = v;
                        pojo.installed = true;
                    }
                }
            }
            if (pojo.id === SysSoftware.ufw) {
                pojo.active = await this.backend_active();
            }
            list.push(pojo);
        }
        this.cacheSysSoftwareItem = list;
        return list;
    }

    public setSoftware(req, token) {
        DataUtil.set(data_common_key.sys_software, req);
        this.cacheSysSoftwareItem = null;
        this.getFilesSetting(token);
    }

    // extra_env_path = data_common_key.extra_env_path

    public get_en_path_list(): env_item[] {
        return DataUtil.get(data_common_key.extra_env_path_list_key) ?? [];
    }

    public get_env_path() {
        const list = this.get_en_path_list()
        const s = sysType === SysEnum.win ? ";" : ":";
        const filter_path_list = list.filter(v => v.open).map(v => v.path)
        // 添加当前的node环境 添加到后面 前面有的话会覆盖
        filter_path_list.push(path.dirname(process.execPath))
        const r_list = filter_path_list.join(s);
        return process.env.PATH + s + r_list;
    }

    setEnvPath(paths: env_item[]) {
        DataUtil.set(data_common_key.extra_env_path_list_key, paths);
        shellServiceImpl.path_init();
        return Sucess("1");
    }

    /**
     * 启动时加载用户持久化的环境变量覆盖，合并到当前进程 process.env。
     * 语义：同名 key 覆盖、新增 key 追加，未在覆盖文本里出现的 key 保留原值。
     */
    public init_process_env_override() {
        process_copy_env = {...process.env};
        const text = DataUtil.get<string>(data_common_key.process_env_override_key);
        if (!text) return;
        this.apply_process_env_text(text);
    }

    // 解析 key=value 文本（每行一条，忽略空行和 # 注释），返回合并后的 env 对象
    private parse_process_env_text(text: string): { [key: string]: string } {
        const result: { [key: string]: string } = {};
        Env.load(text, result)
        return result;
    }

    /**
     * 将 key=value 文本合并进 process.env。
     * 语义：先把上次覆盖新增的 key 移除、被改过的 key 还原成启动快照，
     * 再应用本次覆盖（同名覆盖、新增追加），因此支持通过删行来移除变量。
     *
     * 注意：不能整体赋值 process.env = {...}。Windows 上给 process.env 赋值会重写
     * 整个环境块，可能丢失系统默认变量（如各盘符的当前目录 =C:），导致子进程
     * 找不到 cmd.exe 之类的系统程序。因此这里逐 key 比对、逐个增删改。
     */
    private apply_process_env_text(text: string) {
        const env_map = this.parse_process_env_text(text);
        const snapshot = process_copy_env ?? {};
        // 1. 恢复快照：移除覆盖新增的 key，把被覆盖过的 key 改回快照值
        for (const key of Object.keys(process.env)) {
            if (!(key in snapshot)) {
                delete process.env[key];
            } else if (process.env[key] !== snapshot[key]) {
                process.env[key] = snapshot[key];
            }
        }
        // 2. 应用本次覆盖
        for (const key of Object.keys(env_map)) {
            process.env[key] = env_map[key];
        }
    }

    // 获取当前进程完整环境变量，格式化为 key=value 逐行文本（供「查看」展示真实运行时环境）
    public get_process_env_text(): string {
        return Object.keys(process.env)
            .sort()
            .map((key) => `${key}=${process.env[key]}`)
            .join("\n");
    }

    // 获取用户持久化的进程环境变量覆盖原文（供「编辑」使用，默认空字符串）
    public get_process_env_override_text(): string {
        return DataUtil.get<string>(data_common_key.process_env_override_key) ?? "";
    }

    /**
     * 保存进程环境变量覆盖：持久化原文 + 立即合并到当前 process.env（重启后 init 重新加载）。
     * 返回保存后的实际 process.env 文本。
     */
    public save_process_env(text: string) {
        const trimmed = (text ?? "").replace(/\r\n/g, "\n");
        DataUtil.set(data_common_key.process_env_override_key, trimmed);
        this.apply_process_env_text(trimmed);
        shellServiceImpl.path_init(); // PATH 可能被修改，重新扫描命令补全
    }

    // protection_directory = data_common_key.protection_directory


    protectionDirGet(token): { path: string }[] {
        const user_data = userService.get_user_info_by_token(token);
        // DataUtil.get(this.protection_directory) ?? [];
        return user_data.protection_directory ?? []
    }

    // 获取系统保护目录
    protectionSysDirGet(): { path: string }[] {

        return DataUtil.get(data_common_key.protection_directory) ?? [];
    }

    get_dir_upload_max_num(): dir_upload_max_num_item[] {
        return DataUtil.get(data_common_key.dir_upload_max_num) ?? [];
    }

    get_pty_cmd(): string[] {
        return DataUtil.get(data_common_key.cmd_use_pty_key) ?? [];
    }

    save_pty_cmd(str) {
        if (!str) str = "";
        const list = str.split(/\s+/).filter(v => !!v);
        DataUtil.set(data_common_key.cmd_use_pty_key, list);
    }


    async protectionDirSave(data, token) {
        const user_data = userService.get_user_info_by_token(token);
        user_data.protection_directory = data;
        await userService.save_user_info(user_data.id, user_data);
    }

    protectionSysDirSave(data) {
        DataUtil.set(data_common_key.protection_directory, data);
    }

    save_dir_upload_max_num(data: dir_upload_max_num_item[]) {
        const list = data ?? [];
        for (const item of list) {
            if (!item.path) {
                throw "path is empty";
            }
            if (typeof item.user_upload_num === "string") {
                item.user_upload_num = parseInt(item.user_upload_num);
            }
            if (typeof item.sys_upload_num === "string") {
                item.sys_upload_num = parseInt(item.sys_upload_num);
            }
            if (typeof item.open_ws_file === "string") {
                item.open_ws_file = item.open_ws_file === "true" || item.open_ws_file === true;
            }
            if (item.open_ws_file) {
                if (typeof item.ws_file_block_mb_size !== "number") {
                    throw `item ${item.index} has an invalid file block size`;
                }
                if (typeof item.ws_file_parallel_num !== "number") {
                    throw `item ${item.index} has an invalid parallel count`;
                }
                if (typeof item.ws_file_standard_size !== "number") {
                    throw `item ${item.index} has an invalid large file size`;
                }
            }
        }
        DataUtil.set(data_common_key.dir_upload_max_num, list);
    }

    protectionCheck(sys_path: string) {
        const list = this.protectionSysDirGet() ?? [];
        for (const item of list) {
            if (UserService.path_check_is_child(item.path, sys_path)) {
                // 是子路径
                return true;
            }
        }
        return false;
    }

    isValidCron(expr) {
        if (typeof expr !== "string") return false;

        const parts = expr.trim().split(/\s+/);

        // node-cron: 秒 分 时 日 月 星期 => 6段
        if (parts.length !== 6) return false;

        const ranges = [
            [0, 59], // 秒
            [0, 59], // 分
            [0, 23], // 时
            [1, 31], // 日
            [1, 12], // 月
            [0, 7],  // 星期 (0/7 = Sunday)
        ];

        const isFieldValid = (field, min, max) => {
            // 支持 *, */n, n-m, n,m
            const regex = /^(\*|(\d+(-\d+)?)(,\d+(-\d+)?)*)$|^\*\/\d+$/;
            if (!regex.test(field)) return false;

            // *
            if (field === "*") return true;

            // */n
            if (field.startsWith("*/")) {
                const step = Number(field.slice(2));
                return step > 0;
            }

            // n,m or n-m
            const items = field.split(",");
            for (const item of items) {
                if (item.includes("-")) {
                    const [a, b] = item.split("-").map(Number);
                    if (a < min || b > max || a > b) return false;
                } else {
                    const num = Number(item);
                    if (num < min || num > max) return false;
                }
            }

            return true;
        };

        for (let i = 0; i < 6; i++) {
            const [min, max] = ranges[i];
            if (!isFieldValid(parts[i], min, max)) {
                return false;
            }
        }

        return true;
    }

    get_workflow_setting(): workflow_setting_item[] {
        let list: workflow_setting_item[] = DataUtil.get(data_common_key.workflow_setting_item_list)
        if (!list) {
            list = []
            DataUtil.set(data_common_key.workflow_setting_item_list, list);
        }
        return list;
    }

    save_workflow_setting(list: workflow_setting_item[]) {
        for (let item of list) {
            if (item.cron_str != null && !this.isValidCron(item.cron_str)) {
                throw ` ${item.cron_str} is wrong `;
            }
        }
        DataUtil.set(data_common_key.workflow_setting_item_list, list);
        this.init_corn()
    }

    add_workflow_setting(item: workflow_setting_item) {
        const list = this.get_workflow_setting()
        list.push(item)
        this.save_workflow_setting(list)
    }

    corn_job_running_list: any[] = []

    init_corn() {
        for (const job of this.corn_job_running_list) {
            job.stop()
        }
        this.corn_job_running_list = []
        for (const item of this.get_workflow_setting()) {
            if (!item.open) continue;
            if (item.cron_str && this.isValidCron(item.cron_str)) {
                const job = cron.schedule(item.cron_str, () => {
                    const user_info = userService.get_user_info_by_user_id(item.user_id);
                    workflowService.exec_file(item.file_path, user_info).catch(console.error);
                });
                this.corn_job_running_list.push(job);
            }
        }

    }

    power_on_corn() {
        const list = this.get_workflow_setting()
        for (const item of list) {
            if (!item.open) continue;
            if (!item.sys_power_on) continue;
            const user_info = userService.get_user_info_by_user_id(item.user_id);
            workflowService.exec_file(item.file_path, user_info).catch(console.error);
        }
    }

    // ============ 插件管理 ============

    /** 插件注册的主题列表：{主题标识: CSS文件路径} */
    plugin_themes: Map<string, string> = new Map();

    /** 插件注册的自定义路由：{路由路径: PluginRoute} */
    plugin_routes: PluginRouteTable = new PluginRouteTable();

    /** 插件注册的「登录鉴权」回调列表（替代旧版自定义登录 auth） */
    plugin_login_auth_list: { id: string; handler: (headers: any, req: any) => any }[] = [];

    /** 插件注册的「shell 命令校验」回调列表（替代旧版自定义 shell 命令校验） */
    plugin_shell_cmd_check_list: { id: string; handler: (token: string, cmd: string, params: any[]) => any }[] = [];

    /** 插件注册的「日志」回调列表 */
    plugin_log_list: { id: string; handler: (level: PluginLogLevel, args: any[]) => any }[] = [];

    /** 插件注册的「HTTP 请求」回调列表 */
    plugin_http_list: { id: string; handler: (info: PluginHttpInfo) => any }[] = [];

    running_plugin_list: Plugin[] = []

    // ============ 日志 hook ============
    // 是否已经劫持过 console（只劫持一次，避免重复包装）
    private console_hooked = false;
    // 正在分发日志回调中（防止插件内部打印日志造成无限递归）
    private in_plugin_log_emit = false;
    // 正在分发 HTTP 回调中（防止插件内部发起请求造成回环）
    private in_plugin_http_emit = false;

    /**
     * 劫持 console 的 log/info/warn/error/debug，把日志分发给所有插件日志回调。
     * 只在插件系统首次加载时调用一次；没有插件注册日志回调时不做任何额外动作。
     */
    private _hook_console() {
        if (this.console_hooked) return;
        this.console_hooked = true;
        const levels: PluginLogLevel[] = ['log', 'info', 'warn', 'error', 'debug'];
        for (const level of levels) {
            const original = console[level].bind(console);
            console[level] = (...args: any[]) => {
                // 先按原样输出，保证原有日志行为不变
                original(...args);
                // 再分发给插件（插件的报错不能影响主流程）
                if (this.plugin_log_list.length === 0) return;
                // 防止插件在 on_log 里又打印日志导致无限递归
                if (this.in_plugin_log_emit) return;
                this.in_plugin_log_emit = true;
                try {
                    for (const item of this.plugin_log_list) {
                        try {
                            item.handler(level, args);
                        } catch (e) {
                            original(`[Plugin] on_log 回调异常 (${item.id}):`, e?.message ?? e);
                        }
                    }
                } finally {
                    this.in_plugin_log_emit = false;
                }
            };
        }
    }

    /**
     * 根据请求的 token 解析出登录用户信息（安全字段，不含密码）。
     * 拿不到（未登录/token 失效）时返回 null，绝不抛错。
     */
    public get_http_user_info(token?: string): any | null {
        if (!token) return null;
        try {
            return userService.get_safe_user_data(userService.get_user_info_by_token(token));
        } catch (e) {
            return null;
        }
    }

    /** 把一条 HTTP 请求信息分发给所有插件回调 */
    public emit_plugin_http(info: PluginHttpInfo) {
        if (this.plugin_http_list.length === 0) return;
        // 防止插件在 on_http 里再发起（被本服务接收的）请求造成无限回环
        if (this.in_plugin_http_emit) return;
        this.in_plugin_http_emit = true;
        try {
            for (const item of this.plugin_http_list) {
                try {
                    item.handler(info);
                } catch (e) {
                    console.error(`[Plugin] on_http 回调异常 (${item.id}):`, e?.message ?? e);
                }
            }
        } finally {
            this.in_plugin_http_emit = false;
        }
    }

    get_plugin_list(): plug_item[] {
        return DataUtil.get(data_common_key.filecat_plugin_list) ?? [];
    }


    async save_plugin_list(list: plug_item[]) {
        for (const item of list) {
            if (!item.name) {
                throw 'plugin name must not be empty';
            }
            if (!item.path) {
                throw 'plugin path must not be empty';
            }
        }
        DataUtil.set(data_common_key.filecat_plugin_list, list);
        await this.close_all_plugin()
        await this.load_all_plugin()
        return Sucess('saved successfully');
    }


    async load_all_plugin() {
        this.running_plugin_list = [];
        this.plugin_themes.clear();
        this.plugin_routes.clear();
        this.plugin_login_auth_list = [];
        this.plugin_shell_cmd_check_list = [];
        this.plugin_log_list = [];
        this.plugin_http_list = [];
        // 首次加载插件时劫持 console，让插件能收到全系统日志
        this._hook_console();
        const list = this.get_plugin_list();

        const results = await Promise.allSettled(
            list.map(item => this._load_single_plugin(item))
        );

        results.forEach((result, index) => {
            if (result.status === 'rejected') {
                console.error(`[Plugin] 加载失败: ${list[index].path}`, result.reason);
            }
        });
    }

    /**
     * 获取所有可用主题列表（内置 + 插件注册的）
     */
    get_all_themes(): { label: string, value: string }[] {
        const pluginEntries: { label: string, value: string }[] = [];
        for (const [themeId, cssPath] of this.plugin_themes) {
            pluginEntries.push({
                label: themeId,
                value: themeId
            });
        }
        return pluginEntries;
    }

    /**
     * 根据主题ID获取插件主题的CSS文件路径
     */
    get_plugin_theme_path(themeId: string): string | undefined {
        return this.plugin_themes.get(themeId);
    }

    /**
     * 将 .css 文件注册为主题插件
     */
    private _register_css_theme_plugin(plugin: Plugin) {
        if (!plugin.css_list?.length) return
        for (const item of plugin.css_list) {
            this.plugin_themes.set(item.label, item.path);
        }
    }

    /**
     * 将插件的自定义路由注册到全局路由表
     */
    private _register_plugin_routes(plugin: Plugin) {
        if (!plugin.routes?.length) return;
        for (const route of plugin.routes) {
            if (this.plugin_routes.has(route.router)) {
                console.warn(`[Plugin] 路由冲突: "${route.router}" 被插件 "${plugin.meta.name}" 覆盖`);
            }
            this.plugin_routes.set(route);
        }
        console.log(
            `[Plugin] "${plugin.meta.name}" 已注册路由:`,
            plugin.routes.map(r => `${r.type ?? 'api'}:${r.router}`).join(', ')
        );
    }

    /**
     * 卸载插件的自定义路由
     */
    private _unregister_plugin_routes(plugin: Plugin) {
        if (!plugin.routes?.length) return;
        for (const route of plugin.routes) {
            this.plugin_routes.delete(route.router);
        }
    }

    /**
     * 注册插件的「登录鉴权」回调（替代旧版自定义登录 auth）
     */
    private _register_plugin_login_auth(plugin: Plugin) {
        if (!plugin.login_auth) return;
        this.plugin_login_auth_list.push({id: plugin.meta.id, handler: plugin.login_auth});
        console.log(`[Plugin] "${plugin.meta.name}" 已注册登录鉴权回调`);
    }

    /**
     * 注销插件的「登录鉴权」回调
     */
    private _unregister_plugin_login_auth(plugin: Plugin) {
        this.plugin_login_auth_list = this.plugin_login_auth_list.filter(it => it.id !== plugin.meta.id);
    }

    /**
     * 注册插件的「shell 命令校验」回调（替代旧版自定义 shell 命令校验）
     */
    private _register_plugin_shell_cmd_check(plugin: Plugin) {
        if (!plugin.shell_cmd_check) return;
        this.plugin_shell_cmd_check_list.push({id: plugin.meta.id, handler: plugin.shell_cmd_check});
        console.log(`[Plugin] "${plugin.meta.name}" 已注册 shell 命令校验回调`);
    }

    /**
     * 注销插件的「shell 命令校验」回调
     */
    private _unregister_plugin_shell_cmd_check(plugin: Plugin) {
        this.plugin_shell_cmd_check_list = this.plugin_shell_cmd_check_list.filter(it => it.id !== plugin.meta.id);
    }

    /**
     * 注册插件的「日志」回调
     */
    private _register_plugin_log(plugin: Plugin) {
        if (!plugin.on_log) return;
        this.plugin_log_list.push({id: plugin.meta.id, handler: plugin.on_log});
        console.log(`[Plugin] "${plugin.meta.name}" 已注册日志回调`);
    }

    /**
     * 注销插件的「日志」回调
     */
    private _unregister_plugin_log(plugin: Plugin) {
        this.plugin_log_list = this.plugin_log_list.filter(it => it.id !== plugin.meta.id);
    }

    /**
     * 注册插件的「HTTP 请求」回调
     */
    private _register_plugin_http(plugin: Plugin) {
        if (!plugin.on_http) return;
        this.plugin_http_list.push({id: plugin.meta.id, handler: plugin.on_http});
        console.log(`[Plugin] "${plugin.meta.name}" 已注册 HTTP 请求回调`);
    }

    /**
     * 注销插件的「HTTP 请求」回调
     */
    private _unregister_plugin_http(plugin: Plugin) {
        this.plugin_http_list = this.plugin_http_list.filter(it => it.id !== plugin.meta.id);
    }

    private _resolve_plugin(item: plug_item): Plugin {
        this._evict_require_cache(item.path);

        const raw: any = this._native_require(item.path);

        const plugin: Plugin = raw?.default?.activate
            ? raw.default
            : raw.filecat_plugin;

        if (!plugin?.activate) {
            throw new Error(`插件 ${item.path} 未找到有效导出`);
        }
        return plugin;
    }

    private async _load_single_plugin(item: plug_item): Promise<void> {
        if (!item.open) {
            // 没有开启
            return;
        }
        const plugin = this._resolve_plugin(item);

        const params: Record<string, any> = {};
        if (item.params) {
            Env.load(item.params, params);
        }

        await plugin.activate({
            env: {
                port: Env.port,
                work_dir: Env.work_dir,
                version: process.env.version,
            },
            params,
            workflow_act: (file_path: string, action: 'start' | 'stop', user_id?: string) => this.plugin_workflow_act(file_path, action, user_id),
        });

        this._register_ai_tools(plugin);
        this._register_css_theme_plugin(plugin);
        this._register_plugin_routes(plugin);
        // 注册登录鉴权 / shell 命令校验回调（替代旧版内置功能）
        this._register_plugin_login_auth(plugin);
        this._register_plugin_shell_cmd_check(plugin);
        // 注册日志 / HTTP 请求回调
        this._register_plugin_log(plugin);
        this._register_plugin_http(plugin);

        // 保存 path 供卸载时清缓存
        (plugin as any).__plugin_path__ = item.path;
        this.running_plugin_list.push(plugin);
    }

    private _register_ai_tools(plugin: Plugin): void {
        // if (plugin.meta?.type !== 'ai_tool') return;
        if (!plugin.tools?.length) return;
        for (const tool of plugin.tools) {
            ai_agentService.registerPluginTool(plugin.meta.id, tool);
        }
        console.log(
            `[Plugin] "${plugin.meta.name}" 已注册工具:`,
            plugin.tools.map(t => t.schema.function.name).join(', ')
        );
    }

    async close_all_plugin() {
        await Promise.allSettled(
            this.running_plugin_list.map(plugin => this._unload_single_plugin(plugin))
        );
        this.running_plugin_list = [];
        this.plugin_themes.clear();
        this.plugin_routes.clear();
        this.plugin_login_auth_list = [];
        this.plugin_shell_cmd_check_list = [];
        this.plugin_log_list = [];
        this.plugin_http_list = [];
    }

    private async _unload_single_plugin(plugin: Plugin): Promise<void> {
        try {
            if (plugin.tools?.length) {
                ai_agentService.unregisterPluginTools(plugin.meta.id);
            }
            if (plugin.routes?.length) {
                this._unregister_plugin_routes(plugin);
            }
            // 注销登录鉴权 / shell 命令校验回调
            this._unregister_plugin_login_auth(plugin);
            this._unregister_plugin_shell_cmd_check(plugin);
            // 注销日志 / HTTP 请求回调
            this._unregister_plugin_log(plugin);
            this._unregister_plugin_http(plugin);
            await plugin.deactivate?.();
        } finally {
            // 无论 deactivate 是否报错，都清除缓存
            const pluginPath = (plugin as any).__plugin_path__;
            if (pluginPath) this._evict_require_cache(pluginPath);
        }
    }

    // 热重载单个插件
    async reload_plugin(pluginPath: string): Promise<void> {
        const index = this.running_plugin_list.findIndex(
            p => (p as any).__plugin_path__ === pluginPath
        );

        if (index !== -1) {
            await this._unload_single_plugin(this.running_plugin_list[index]);
            this.running_plugin_list.splice(index, 1);
        }

        const item = this.get_plugin_list().find(i => i.path === pluginPath);
        if (item) await this._load_single_plugin(item);
    }

    private _evict_require_cache(pluginPath: string): void {
        const nativeRequire = this._native_require;
        // require.cache 也要通过 eval require 拿
        const cache = nativeRequire.cache;

        const resolvedPath = nativeRequire.resolve(pluginPath);
        const mod = cache[resolvedPath];
        if (!mod) return;

        const pluginDir = path.dirname(resolvedPath);
        const evict = (m: NodeModule) => {
            if (!cache[m.id]) return;
            delete cache[m.id];
            m.children
                .filter(child => child.id.startsWith(pluginDir))
                .forEach(evict);
        };

        evict(mod);
    }

    _require_fn: any

    private get _native_require(): NodeRequire {
        // 缓存起来，避免每次都 eval
        if (!this._require_fn) {
            this._require_fn = eval("require");
        }
        return this._require_fn;
    }

}

export const settingService: SettingService = new SettingService();
// 注入全局 http 代理地址获取函数，让所有 HttpRequest 请求走 filecat 系统设置的代理
HttpRequest.set_proxy_getter(() => settingService.get_http_proxy());
ServerEvent.on("start", (data) => {
    settingService.init();
    mdThemeService.init().catch(console.error);
    settingService.power_on_corn();
    settingService.init_corn();
    settingService.load_all_plugin().catch(console.error);
})
