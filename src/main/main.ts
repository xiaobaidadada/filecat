import 'reflect-metadata';
import {SecureContext} from 'tls';
import {ServerOptions} from 'https';
import {createExpressServer, useExpressServer} from 'routing-controllers';
// import {config} from "./other/config";
// import dotenv from "dotenv";
import {WsServer} from "../common/frame/ws.server";
import {UserController} from "./domain/user/user.controller";
import {SysController} from "./domain/sys/sys.controller";
import {ShellController} from "./domain/shell/shell.controller";
import {FileController} from "./domain/file/file.controller";
import {AuthMiddleware, init_pre} from "./other/middleware/AuthMiddleware";
import {GlobalErrorHandler} from "./other/middleware/GlobalErrorHandler";
// import {CheckTokenMiddleware} from "./other/middleware/redirect";
import path from "path";
import fs from "fs";
import {DdnsController} from "./domain/ddns/ddns.controller";
import {NetController} from "./domain/net/net.controller";
// import proxy from 'koa-proxies';
// import {NavindexController} from "./domain/navindex/navindex.controller";
import {Env} from "../common/node/Env";
import {SettingController} from "./domain/setting/setting.controller";
import {RdpController} from "./domain/rdp/rdp.controller";
import {ServerEvent} from "./other/config";
import {VideoController} from "./domain/video/video.controller";
import {routerConfig} from "../common/RouterConfig";
import {getWebFirstKey} from "../common/StringUtil";
import {CryptoController} from "./domain/crypto/crypto.controller";
import {Request, Response} from 'express';
import {DataUtil} from "./domain/data/DataUtil";
import {DataMigration} from "./domain/data/DataMigration";
import {userService} from "./domain/user/user.service";
import {shellServiceImpl} from "./domain/shell/shell.service";
import {Cache} from "./other/cache";
import {FileUtil} from "./domain/file/FileUtil";
import {settingService} from "./domain/setting/setting.service";
import mime from "mime-types";
import {get_base, get_package_json, get_sys_base_url_pre} from "./domain/bin/bin";
import {VirtualController} from "./domain/net/virtual/virtual.controller";
import {Ai_AgentController} from "./domain/ai_agent/ai_agent.controller";
import os from "os";
import {TcpForwardController} from "./domain/net/tcp.forward.controller";
import {git_forward_middleware} from "./domain/file/git/git.forward";
import {ai_forward_middleware} from "./domain/ai_agent/ai.forward";
import {GitController} from "./domain/file/git/git.controller";
import {FirewallController} from "./domain/firewall/firewall.controller";
import {MountController} from "./domain/mount/mount.controller";
import {FileServerController} from "./domain/file_server/file_server.controller";
import {BrowserProxyPortController} from "./domain/setting/browser_proxy_port.controller";
import {EbookProgressController} from "./domain/ebook/ebook_progress.controller";
import {control_env_https} from "../common/req/common.pojo";
import {browserProxyPortService} from "./domain/setting/browser_proxy_port.service";
import {use_filecat_middleware, TunnelDuplexStream, use_ws_filecat_middleware} from "./other/middleware/FilecatProxy";
import {handle_host_proxy_upgrade, use_host_proxy_middleware} from "./other/middleware/HostProxy";
import {tcpForwardService} from "./domain/net/tcp.forward.server.service";
import {NetMsgType, NetUtil} from "./domain/net/util/NetUtil";

// import {authorizationChecker} from "./other/middleware/decorator";
const http = require('http');
const https = require('https');
const tls = require('tls');
const Mustache = require('mustache');

const WebSocket = require('ws');
const compression = require('compression'); // webpack-dev-server 包含的有

function is_pro() {
    try {
        if (!process.env.NODE_ENV) {
            return false;
        }
        return process.env.NODE_ENV === "production" || process.env.NODE_ENV.startsWith("pro") || process.env.NODE_ENV.startsWith("PRO");
    } catch  {
        return false;
    }
}

/**
 * 读取证书配置。值既可以是 PEM 内容，也可以是文件路径。
 * 内容含 "-----BEGIN" 就当成 PEM 原文，否则当路径读取文件。
 */
async function read_cert_value(value: string, label: string): Promise<Buffer> {
    const text = `${value ?? ""}`.trim();
    if (!text) throw new Error(`${label} 不能为空`);
    if (text.includes("-----BEGIN")) {
        return Buffer.from(text);
    }
    try {
        return await FileUtil.readFileSync(text);
    } catch (e) {
        throw new Error(`${label} 读取失败，既不是有效的 PEM 内容，也读不到文件 ${text}: ${e?.message ?? e}`);
    }
}

async function load_https_context(config: control_env_https) {
    // 每对证书只加载一次：context 给 SNI 用，原文给顶层 cert/key（不支持 SNI 的客户端会用到）
    const load_pair = async (cert_val: string, key_val: string, label: string) => {
        const cert = await read_cert_value(cert_val, `${label} 证书`);
        const key = await read_cert_value(key_val, `${label} 私钥`);
        try {
            return {cert, key, context: tls.createSecureContext({cert, key})};
        } catch (e) {
            throw new Error(`${label} 证书解析失败: ${e?.message ?? e}`);
        }
    };

    if (!config.default_cert || !config.default_key) {
        // 保存时已校验过必须有默认证书，这里兜住手动改过数据文件的情况
        throw new Error("HTTPS 已启用但缺少默认证书，请配置 default_cert 和 default_key");
    }
    const fallback = await load_pair(config.default_cert, config.default_key, "默认");

    const map = new Map<string, SecureContext>();
    for (const item of config.cert_list ?? []) {
        const loaded = await load_pair(item.cert, item.key, `域名 ${item.server_name ?? "未命名"}`);
        // 未写 server_name 的条目只是额外的默认证书副本，不参与 SNI 匹配
        if (item.server_name) {
            map.set(item.server_name.toLowerCase(), loaded.context);
        }
    }

    console.log(`HTTPS 已启用，共 ${map.size} 个域名证书`);

    const options: ServerOptions = {
        cert: fallback.cert,
        key: fallback.key,
        SNICallback: (servername, cb) => {
            const hit = map.get(`${servername ?? ""}`.toLowerCase());
            cb(null, hit ?? fallback.context);
        },
    };
    return {options};
}

// dev 模式下会代理给 webpack dev server 的静态资源后缀，其它带点的路径按前端路由处理
const STATIC_FILE_EXTS = new Set([
    'js', 'mjs', 'css', 'map', 'json', 'html', 'png', 'jpg', 'jpeg', 'gif', 'svg', 'ico', 'webp',
    'woff', 'woff2', 'ttf', 'otf', 'eot', 'mp4', 'wasm',
]);

export async function start_main() {

    Env.parseArgs();

    // --install 模式下不启动 web 服务器，install.js 会自行处理生命周期
    if (Env.installMode) {
        return;
    }

    await init_pre()
    DataMigration.run();
    Cache.restore();
    await userService.root_init();
    await shellServiceImpl.path_init();

    const sys_pre = await get_sys_base_url_pre(); // 如果请求的是后端的 api

    // ==========================================
    // 1. 先创建一个干净的原生 Express 实例
    // ==========================================
    const express = require('express');
    const expressApp = express();

    // 2. 挂载最基础的解析器（必须在最顶层）
    // =======================================================
    // 主机头访问控制：最高优先级，未通过直接断开连接（不返回任何响应）
    // =======================================================
    expressApp.use((req: Request, res: Response, next) => {
        if (settingService.check_host_allow(req.headers.host)) {
            next();
            return;
        }
        req.socket?.destroy();
    });
    const cookieParser = require('cookie-parser');
    expressApp.use(cookieParser());
    expressApp.use(compression());

    // =======================================================
    // 域名转发：命中 control_env 里的 proxy_rules 时直接转发到目标服务，
    // 与 nginx 的 server/location 行为一致；未命中继续走 filecat 自己的路由
    // =======================================================
    expressApp.use(use_host_proxy_middleware());


    // =======================================================
    // 3. 全系统最高优先级代理拦截（凌驾于一切中间件之上）
    // =======================================================
    const filecat_middleware = use_filecat_middleware(sys_pre);
    expressApp.use(filecat_middleware);

    // =======================================================
    // 插件 HTTP 请求回调：响应结束后把请求信息分发给插件
    // =======================================================
    expressApp.use((req: Request, res: Response, next) => {
        const start = Date.now();
        res.on('finish', () => {
            try {
                const token = (req.headers.authorization as string)
                    || (req.query && req.query['token'] as string);
                settingService.emit_plugin_http({
                    // 原始请求/响应对象：HTTP 的所有内容都能从这两个对象拿到
                    req,
                    res,
                    method: req.method,
                    url: req.originalUrl,
                    path: req.originalUrl.split('?')[0],
                    ip: (req.headers['x-forwarded-for']?.toString().split(',')[0].trim())
                        || req.socket?.remoteAddress || '',
                    headers: req.headers,
                    query: req.query,
                    params: req.params,
                    body: req.body,
                    search: req.originalUrl.includes('?') ? req.originalUrl.slice(req.originalUrl.indexOf('?')) : '',
                    protocol: req.protocol,
                    hostname: req.hostname,
                    httpVersion: req.httpVersion,
                    status: res.statusCode,
                    duration: Date.now() - start,
                    user: settingService.get_http_user_info(token),
                });
            } catch (e) {
                // 回调分发失败不能影响正常请求
                console.error('[Plugin] emit_plugin_http 异常:', e?.message ?? e);
            }
        });
        next();
    });

    // Git 接口：目标目录落在「转发到对端」的挂载里时，整个请求交给对端 FileCat 执行。
    // 放在路由之前，业务层的 60 个 git 接口都不用各自判断。
    expressApp.use(`${sys_pre}/git`, git_forward_middleware);

    // AI 聊天接口：同上，挂载目录下由对端提供会话、模型和 prompt。
    // AI 接口没有目录参数，靠前端带上来的 mount_path 头判断。
    expressApp.use(`${sys_pre}/ai_agent`, ai_forward_middleware);

    // 插件自定义路由：api / resource / workflow 三种类型。
    // 必须放在 useExpressServer 和前端页面兜底之前，否则非 /api 的插件路由会被前端页面接走。
    expressApp.use(settingService.plugin_route_middleware());

    // 创建 应用并注册控制器
    const app = useExpressServer(expressApp, {
        cors: false,
        routePrefix: await get_sys_base_url_pre(),
        classTransformer: true,
        controllers: [
            UserController, SysController, ShellController,
            FileController, DdnsController, NetController,
            VirtualController, SettingController,
            RdpController, VideoController,
            CryptoController, Ai_AgentController, TcpForwardController, GitController, FirewallController, MountController,
            FileServerController,
            BrowserProxyPortController,
            EbookProgressController
        ],
        middlewares: [AuthMiddleware, GlobalErrorHandler],
        defaultErrorHandler: false, // 有自己的错误处理程序再禁用默认错误处理
        // authorizationChecker
    });
    app.use(compression());

    const wss = new WebSocket.Server({noServer: true});
    (new WsServer(wss)).start(settingService.check.bind(settingService));

    if (is_pro()) {
        const router = new Set();
        for (const item of Object.values(routerConfig)) {
            router.add(`/${item}`)
            router.add(`${item}`)
        }
        router.add(await get_base()); // base_url

        let index_text = await settingService.get_index_html();
        ServerEvent.on("sys_env_update", async (data) => {
            index_text = await settingService.get_index_html();
        })


        app.use(async (req: Request, res: Response, next) => {
            if (req.originalUrl && (req.originalUrl.startsWith(sys_pre))) {
                next();
                return;
            }
            try {
                if (router.has(req.originalUrl) || router.has(getWebFirstKey(req.originalUrl))) {
                    res.type('text/html').send(index_text);
                    return;
                }
                // let url
                // if (req.originalUrl.includes("excalidraw-assets")) {
                //     req.originalUrl = req.originalUrl.slice(1); // 删去/
                //     url = path.join(__dirname, 'dist', req.originalUrl);
                // } else {
                const url = path.join(__dirname, 'dist', path.basename(req.originalUrl));
                // }
                if (!await FileUtil.access(url)) {
                    res.type('text/html').send(index_text);
                    return;
                }

                const readStream = fs.createReadStream(url);
                res.type(mime.lookup(url));
                if (url.endsWith('.js') || url.endsWith(".woff2")) {
                    res.setHeader('Cache-Control', 'public, max-age=86400 '); // 让js类型的数据缓存一下 有一些类库的资源请求 js 除非版本变了否则不会更改 webpack打包的有版本hash会变名字
                }
                // 处理流错误，防止请求挂起：readStream 读取失败 或 客户端提前断开连接时，需要正确结束响应
                readStream.on('error', (err) => {
                    console.error(`静态资源读取失败: ${url}`, err?.message);
                    if (!res.headersSent) {
                        res.status(500).end();
                    } else {
                        res.end();
                    }
                });
                res.on('close', () => {
                    // 客户端断开连接时，销毁读取流，释放资源
                    readStream.destroy();
                });
                readStream.pipe(res);
            } catch (e) {
                // 静态资源匹配不到或读取失败，直接抛 500，不再兜底返回 index.html
                let txt: string;
                if (typeof e === 'string') {
                    txt = e as string;
                } else if (e?.message) {
                    txt = e.message;
                } else {
                    txt = "file not found "
                }
                res.status(500).send(`${txt}: ` + req.originalUrl);
            }
        });
    } else {
        const {createProxyMiddleware} = require('http-proxy-middleware');

        // 使用正则表达式匹配路径并代理
        // const self_pre = settingService.get_customer_api_pre_key();
        // const regex = new RegExp(`^(?!(\/${sys_pre}|${self_pre}))`);
        const regex = new RegExp(`^(?!(\/${sys_pre}))`);
        app.use(regex, createProxyMiddleware({
            target: `http://127.0.0.1:${process.env.webpack_port ?? "3301"}`,
            pathRewrite: (path, req) => {
                path = path.split("?")[0]
                if (path.endsWith(".md")) {
                    return "/"; // md 特殊文件
                }
                const last = path.slice(path.lastIndexOf('/') + 1);
                if (last.includes('.') && STATIC_FILE_EXTS.has(last.slice(last.lastIndexOf('.') + 1))) {
                    // 带静态文件后缀，只取文件名交给 dev server
                    if (last.includes('.woff2')) {
                        // excalidraw 字体文件映射到 /fonts 目录
                        if (path.startsWith('/fonts/')) {
                            return path;
                        }
                        // CSS 中引用的字体（如 roboto）由 webpack 处理为 hash 文件名，直接取文件名
                        return '/' + last;
                    }
                    return '/' + last;
                }
                return '/'; // 其它所有的非文件类型
            }
        }));
    }

    const base_url = await get_base()

    // 检查是否启用了 HTTPS（配置来自通用设置里的 control_env，按 SNI 域名选择证书）
    const https_config = settingService.get_sys_env()?.control_env?.https;
    let server;
    let protocol = 'http';

    if (https_config?.open) {
        try {
            const loaded = await load_https_context(https_config);
            server = https.createServer(loaded.options, app);
            protocol = 'https';
        } catch (e) {
            // 证书加载失败不能让整个服务起不来，退回 HTTP 保证可用，同时明确告警
            console.error('HTTPS 证书加载失败，已退回 HTTP 启动:', e?.message ?? e);
            server = http.createServer(app);
        }
    } else {
        server = http.createServer(app);
    }

    // 启动服务器
    server.listen(Env.port, () => {
        const version = get_package_json().version;

        const urls = [`${protocol}://localhost:${Env.port}${base_url}`];
        try {
            const interfaces = os.networkInterfaces();
            for (const name of Object.keys(interfaces)) {
                for (const iface of interfaces[name]) {
                    // 只关心 IPv4 且非内部地址
                    if (iface.family === "IPv4") {
                        const ip = iface.address;
                        urls.push(`${protocol}://${ip}:${Env.port}${base_url}`);
                    }
                }
            }
        } catch (error) {
            console.error(error?.message);
        }
        // 打印
        console.log(`server running version: ${version},node version:${process.version} pid:${process.pid}`);
        console.log(`node work dir: ${process.cwd()}, filecat data dir: ${Env.work_dir}`)
        console.log(`node.exe place: ${process.execPath}, entry位置: ${__filename} __dirname:${__dirname}`);
        urls.forEach(url => {
            console.log(url);
        });
    });

    // ====================================================================
    // 基于 Socket 管道直连的高性能 WebSocket 穿透机制
    // ====================================================================
    const ws_filecat_middleware = use_ws_filecat_middleware(sys_pre)
    server.on('upgrade', async (request, socket, head) => {
        // 域名转发规则命中时优先转发（含 websocket 升级）
        if (handle_host_proxy_upgrade(request, socket, head)) return;
        if (await ws_filecat_middleware(request, socket, head) === 'contiue') {
            // 【回源】若非穿透连接，继续流转原系统的 WebSocket（保持你原有的逻辑不变）
            wss.handleUpgrade(request, socket, head, (ws) => {
                wss.emit('connection', ws, request);
            });
        }
    });
    ServerEvent.emit("start");

    // 恢复网页代理端口模式：为每个已保存的目标重新启动独立端口服务
    try {
        browserProxyPortService.start_all();
    } catch (e) {
        console.error('启动网页代理端口服务失败', e);
    }


    process.on('uncaughtException', (err) => {
        console.error('未捕获的异常:', err);
    });
    process.on('unhandledRejection', (reason, promise) => {
        console.error('未处理的 Promise 拒绝:', reason);
    });
}

// start();

/**
 * 程序入口：单进程直接运行，没有父子进程、没有 worker。
 * 参数（--env / --port / --work_dir ...）由 Env.parseArgs 从 process.argv 读取。
 */
start_main();

const log = console.log.bind(console);
console.log = (...args) => {
    log((new Date()).toLocaleString(), ...args);
}
console.info = (...args) => {
    log((new Date()).toLocaleString(), ...args);
}
console.error = (...args) => {
    log((new Date()).toLocaleString(), 'error', ...args);
}
// ====== 进程生命周期 ======

process.on('SIGINT', () => {
    process.exit(0);
});

process.on('SIGTERM', () => {
    process.exit(0);
});

process.on('uncaughtException', (err) => {
    console.error('❌ 未捕获异常:', err);
});

process.on('unhandledRejection', (err) => {
    console.error('❌ Promise异常:', err);
});

