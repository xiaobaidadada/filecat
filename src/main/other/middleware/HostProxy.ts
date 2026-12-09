import {Request, Response, NextFunction} from "express";
import HttpProxy from "http-proxy";
import express from "express";
import path from "path";
import {HttpsProxyAgent} from "https-proxy-agent";
import {settingService} from "../../domain/setting/setting.service";
import {control_env_proxy_root, control_env_proxy_rule} from "../../../common/req/common.pojo";

/**
 * 域名转发代理：类似 nginx 的 server/location，按 Host + 路径前缀把请求转发到目标服务，
 * 或者把本地目录当成该域名的 web 根。
 *
 * 单独创建一个 http-proxy 实例，不复用 FilecatProxy 里那个：
 * 那个实例绑定的是内网穿透通道，且用 once 挂事件，多个请求之间会互相干扰。
 */
const proxy = HttpProxy.createProxyServer({
    changeOrigin: true,
    // 改成目标服务的 host，避免目标服务按 Host 做校验时拒绝
    followRedirects: false,
    // 透传客户端真实地址
    xfwd: true,
});

// 代理本身出错时不能抛到进程上，回一个 502
proxy.on("error", (err, req, res: any) => {
    console.error("[host_proxy] 转发失败:", err?.message ?? err);
    if (!res) return;
    if (typeof res.writeHead === "function" && !res.headersSent) {
        res.writeHead(502, {"Content-Type": "text/plain; charset=utf-8"});
        res.end("Bad Gateway");
    } else if (typeof res.end === "function") {
        res.end();
    }
});

// 静态目录按 root 缓存 express.static 中间件，避免每个请求都重建
const static_handler_cache = new Map<string, any>();

// 转发代理 agent 按 proxy_url 缓存。
// agent 内部维护连接池，每次请求都新建会不断堆积 socket，必须复用。
const proxy_agent_cache = new Map<string, HttpsProxyAgent<string>>();

/**
 * 按规则取转发 agent。
 * http-proxy 的 agent 只接受单个 Agent 实例，它会直接塞进 node 的底层请求；
 * HttpsProxyAgent 对 http 和 https 目标都能用（对 http 走 CONNECT 隧道），所以不需要按协议分开。
 * 返回 undefined 表示不走代理（规则没配 proxy_url，或规则是 root 静态目录）。
 */
const get_proxy_agent = (rule: control_env_proxy_rule) => {
    if (rule.root || !rule.proxy_url) return undefined;
    let agent = proxy_agent_cache.get(rule.proxy_url);
    if (!agent) {
        agent = new HttpsProxyAgent(rule.proxy_url);
        proxy_agent_cache.set(rule.proxy_url, agent);
    }
    return agent;
};

/**
 * 环境配置变更后清空缓存。
 * proxy_url 可能被改掉，旧 agent 的连接池不会再用到，留着只是占内存。
 */
export const clear_host_proxy_agent_cache = () => {
    for (const agent of proxy_agent_cache.values()) {
        // destroy 会关掉池里的空闲 socket，不调会和已废弃的代理地址保持长连接
        agent.destroy?.();
    }
    proxy_agent_cache.clear();
};

const get_static_handler = (root_path: string, index_file_name: string) => {
    // 同一个目录可配不同的索引文件，缓存 key 要带上文件名
    const cache_key = root_path + "\0" + index_file_name;
    let handler = static_handler_cache.get(cache_key);
    if (!handler) {
        handler = express.static(root_path, {index: index_file_name});
        static_handler_cache.set(cache_key, handler);
    }
    return handler;
};


/**
 * 静态目录里找不到文件时的兜底处理，由规则配置决定：
 * - fallback_status：直接返回该状态码（如 404）
 * - fallback / spa：返回指定文件，交给前端路由或自定义错误页
 * 都没配就不接管，继续 next() 交给 filecat 自己的路由。
 */
const static_fallback = (root: control_env_proxy_root) => {
    if (root.fallback_status) {
        const code = root.fallback_status;
        return (req: Request, res: Response) => {
            res.status(code).end();
        };
    }
    const index_file_name = root.index_file_name || "index.html";
    const file = root.fallback ?? (root.spa ? index_file_name : "");
    if (!file) return null;
    // 相对路径按 root 拼接，绝对路径直接使用，方便把错误页放到目录外面
    const file_path = path.isAbsolute(file) ? file : path.join(root.path, file);
    return (req: Request, res: Response, next: NextFunction) => {
        // 保留原始 URL 给前端路由使用，只把实际要读的文件换掉
        const origin_url = req.url;
        req.url = "/" + path.basename(file_path);
        res.sendFile(file_path, (err: any) => {
            req.url = origin_url;
            if (err) next();
        });
    };
};

/**
 * 按 rewrite / path 把请求路径改写掉，返回改写后的路径。
 * 配了 rewrite 就做前缀替换，没配就剥掉 path 前缀，目标服务不必感知外层前缀。
 */
const rewrite_path = (url: string, rule: {path?: string, rewrite?: string}) => {
    if (!rule.path) return url;
    const [pathname, search] = url.split("?");
    const rest = pathname.slice(rule.path.length);
    // 前缀替换：/v1/user -> /api/user；没配 rewrite 时 rest 就是 /user
    const next_path = rule.rewrite === undefined ? rest : rule.rewrite + rest;
    const final_path = next_path === "" ? "/" : next_path;
    return search === undefined ? final_path : final_path + "?" + search;
};

/**
 * 判断目标 host 是否命中白名单。
 * 传 null 表示没配置白名单，放行任何目标；
 * 否则每项既可以是精确的 host（可带端口），也支持 *. 开头的通配后缀，空列表表示禁止任何目标。
 */
const match_allow_target = (host: string, allow_targets: string[]) => {
    if (!allow_targets?.length) return true;
    const target_host = host.toLowerCase();
    for (const item of allow_targets) {
        const pattern = String(item).trim().toLowerCase();
        if (!pattern) continue;
        if (pattern.startsWith("*.")) {
            // *.github.com 命中 api.github.com，但不命中 github.com 本身
            const suffix = pattern.slice(1); // .github.com
            if (target_host.endsWith(suffix)) return true;
        } else if (pattern === target_host) {
            return true;
        }
    }
    return false;
};

/**
 * 从请求路径里解析出完整的目标 URL，用于 target_from_path 模式。
 *
 * 请求形如 /https://github.com/a/b.git?x=1，取路径开头那段当成 URL。
 * 只接受 http/https；host 必须在 allow_targets 里，否则拒绝，避免变成任意地址的开放代理。
 *
 * 返回 { url } 表示可转发，返回 { error } 表示要直接回 400。
 */
const resolve_target_from_path = (original_url: string, rule: control_env_proxy_rule): { url?: string, error?: string } => {
    // 去掉开头的 /，后面的整段就是目标 URL（含 query）
    let raw = original_url.startsWith("/") ? original_url.slice(1) : original_url;
    // 规则配了 path 前缀时先去前缀，剩下的才是目标 URL
    if (rule.path && raw.startsWith(rule.path.replace(/^\//, ""))) {
        raw = raw.slice(rule.path.replace(/^\//, "").length);
    }
    let parsed: URL;
    try {
        parsed = new URL(raw);
    } catch (e) {
        return {error: "target url in path is invalid"};
    }
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
        return {error: "only http and https targets are allowed"};
    }
    const allow_targets = rule.allow_targets ?? [];
    if (!match_allow_target(parsed.host, allow_targets)) {
        return {error: `target host ${parsed.host} is not allowed`};
    }
    return {url: parsed.toString()};
};

/** 回 400，带上原因，方便配置排查 */
const send_bad_request = (res: Response, message: string) => {
    if (res.headersSent) return;
    res.status(400).type("text/plain; charset=utf-8").end(message);
};

/**
 * 创建域名转发中间件。
 * 命中规则就处理并中止后续处理；未命中直接 next()，交给 filecat 自己的路由。
 */
export const use_host_proxy_middleware = () => {
    return (req: Request, res: Response, next: NextFunction) => {
        const rule = settingService.match_proxy_rule(req.headers.host, req.originalUrl);
        if (!rule) {
            next();
            return;
        }

        if (rule.root) {
            // 配置可能来自旧版本或手写错误，静态目录结构不对时直接提示，不能让 express.static 抛栈
            const root_path = rule.root.path;
            const index_file_name = rule.root.index_file_name || "index.html";
            // 静态目录：同样要先把路径前缀处理掉，再交给 express.static 去找文件
            const origin_url = req.url;
            req.url = rewrite_path(origin_url, rule);
            const fallback = static_fallback(rule.root);
            const handler = fallback
                ? express.Router().use(get_static_handler(root_path, index_file_name)).use(fallback)
                : get_static_handler(root_path, index_file_name);
            handler(req, res, (err: any) => {
                req.url = origin_url;
                if (err) {
                    next(err);
                } else {
                    next();
                }
            });
            return;
        }

        // http-proxy 在 ignorePath=false 时会自己拼 target + req.url，
        // 所以这里直接改 req.url，转发完（proxyRes / error）再还原回去，
        // 避免影响后续中间件看到原始地址。
        const origin_url = req.url;
        const restore_url = () => {
            req.url = origin_url;
        };
        res.once("finish", restore_url);
        res.once("close", restore_url);

        if (rule.target_from_path) {
            // 路径本身就是完整目标 URL，target 不参与转发
            const resolved = resolve_target_from_path(req.originalUrl, rule);
            if (resolved.error) {
                send_bad_request(res, resolved.error);
                return;
            }
            // 目标 URL 已包含完整路径和 query，这里把 req.url 置空，
            // 让 http-proxy 直接使用 target，不额外拼接原路径。
            req.url = "";
            proxy.web(req, res, {target: resolved.url, agent: get_proxy_agent(rule)});
            return;
        }

        req.url = rewrite_path(origin_url, rule);

        // 规则配了 proxy_url 时经代理转发，否则直连
        proxy.web(req, res, {target: rule.target, agent: get_proxy_agent(rule)});
    };
};

/**
 * 处理 WebSocket 升级请求的域名转发。
 * 返回 true 表示已接管（命中规则），调用方不要再走 filecat 自己的 ws 逻辑。
 * 未命中返回 false，继续原有流程。
 */
export const handle_host_proxy_upgrade = (request: any, socket: any, head: any): boolean => {
    const rule = settingService.match_proxy_rule(request.headers.host, request.url);
    if (!rule) return false;
    // 静态目录规则没有上游服务可转，WS 不接管
    if (rule.root) return false;
    // 规则显式关闭了 websocket 就不接管，避免把不该转的升级请求送过去
    if (rule.websocket === false) return false;

    if (rule.target_from_path) {
        // WS 也要支持路径即目标，解析失败直接断开，避免变成无目标转发
        const resolved = resolve_target_from_path(request.url, rule);
        if (resolved.error) {
            try {
                socket.write("HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n" + resolved.error);
            } catch (e) {
                // socket 可能已被对端关掉，忽略
            }
            socket.destroy();
            return true;
        }
        request.url = "";
        proxy.ws(request, socket, head, {target: resolved.url, agent: get_proxy_agent(rule)});
        return true;
    }

    request.url = rewrite_path(request.url, rule);

    proxy.ws(request, socket, head, {target: rule.target, agent: get_proxy_agent(rule)});
    return true;
};
