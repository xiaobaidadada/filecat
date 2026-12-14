/**
 * 把 AI 的命令工具发到 filecat 挂载（对端）执行。
 *
 * 和前端在挂载目录下开终端走的是同一条通道：连本机 FilecatProxy 的 ws，
 * 带 tcp_client_num_id 和 forward_mount=1，中间件会把 token 换成对端的再经隧道转发。
 *
 * 单独开一条 ws 专管命令，断了就等于这次 AI 会话结束，
 * 对端会在连接 close 时把这条连接起的命令和后台进程清掉。
 */
import WebSocket from "ws";
import {Env} from "../../../../common/node/Env";
import {CmdType, WsData} from "../../../../common/frame/WsData";
import {RCode} from "../../../../common/Result.pojo";

/** 心跳间隔：半分钟一次 */
const HEART_INTERVAL = 30_000;

/** WsConnection 用的是浏览器 WebSocket，node 下没有，这里用 ws 包做同样的收发 */
export class TcpProxyRemoteCmd {
    private ws: WebSocket | null = null;
    private connecting: Promise<WebSocket> | null = null;
    private pending = new Map<string, {resolve: (v: any) => void; reject: (e: any) => void; timer: any}>();
    private heart_timer: any = null;

    constructor(
        private readonly client_num_id: number | string,
        private readonly token: string,
    ) {
    }

    private build_url(): string {
        const local_base = String(Env.base_url ?? "").trim().replace(/^[/\\]+|[/\\]+$/g, "");
        const ws_path = local_base ? `/${local_base}/api` : "/api";
        return `ws://127.0.0.1:${Env.port}${ws_path}`
            + `?tcp_client_num_id=${this.client_num_id}&forward_mount=1`
            + `&token=${encodeURIComponent(this.token)}&type=0`;
    }

    private get_conn(): Promise<WebSocket> {
        if (this.ws && this.ws.readyState === WebSocket.OPEN) {
            return Promise.resolve(this.ws);
        }
        if (this.connecting) {
            return this.connecting;
        }
        const ws = new WebSocket(this.build_url());
        ws.binaryType = "nodebuffer";
        ws.on("message", (raw: Buffer) => {
            try {
                const data = WsData.decode(raw);
                const key = data.random_id;
                if (!key) return;
                const item = this.pending.get(key);
                if (!item) return;
                this.pending.delete(key);
                clearTimeout(item.timer);
                if (data.code === RCode.Fail) {
                    item.reject(new Error(data.message || "remote command failed"));
                    return;
                }
                item.resolve(data.context);
            } catch {
                // 非本次请求的回包，忽略
            }
        });
        const on_close = () => {
            if (this.ws === ws) {
                this.ws = null;
                this.stop_heart();
            }
            for (const [, item] of this.pending) {
                clearTimeout(item.timer);
                item.reject(new Error("remote command connection closed"));
            }
            this.pending.clear();
        };
        ws.on("close", on_close);
        ws.on("error", () => { /* close 会跟着触发 */ });

        this.connecting = new Promise<WebSocket>((resolve, reject) => {
            const timer = setTimeout(() => {
                reject(new Error("connect to remote filecat timeout"));
            }, 20000);
            ws.once("open", () => {
                clearTimeout(timer);
                this.ws = ws;
                this.start_heart(ws);
                resolve(ws);
            });
            ws.once("error", (e) => {
                clearTimeout(timer);
                reject(e);
            });
        }).finally(() => {
            this.connecting = null;
        });
        return this.connecting;
    }

    /** 发请求等回包 */
    public async request<T = any>(cmdType: CmdType, context: any, timeout_ms = 120000): Promise<T> {
        const ws = await this.get_conn();
        const data = new WsData<any>(cmdType);
        data.context = context;
        data.random_id = data.random_id || Math.random().toString(36).slice(2, 11);
        return await new Promise<T>((resolve, reject) => {
            const timer = setTimeout(() => {
                this.pending.delete(data.random_id);
                reject(new Error(`remote command timeout: ${cmdType}`));
            }, timeout_ms);
            this.pending.set(data.random_id, {resolve, reject, timer});
            try {
                ws.send(data.encode());
            } catch (e) {
                clearTimeout(timer);
                this.pending.delete(data.random_id);
                reject(e);
            }
        });
    }

    private start_heart(ws: WebSocket) {
        this.stop_heart();
        this.heart_timer = setInterval(() => {
            if (this.ws !== ws || ws.readyState !== WebSocket.OPEN) {
                return;
            }
            try {
                const data = new WsData<any>(CmdType.heart);
                data.context = {};
                ws.send(data.encode());
            } catch {
                // 发送失败交给 close 事件
            }
        }, HEART_INTERVAL);
    }

    private stop_heart() {
        if (this.heart_timer !== null) {
            clearInterval(this.heart_timer);
            this.heart_timer = null;
        }
    }

    close() {
        this.stop_heart();
        try {
            this.ws?.close();
        } catch {
            // 已经关了
        }
        this.ws = null;
    }
}
