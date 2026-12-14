import WebSocket from "ws";
import {Env} from "../../../../common/node/Env";
import {CmdType, WsData} from "../../../../common/frame/WsData";
import {ShellInitPojo} from "../../../../common/req/ssh.pojo";
import {MountCommand} from "./file_driver";



/**
 * 通过对端 FileCat 的 CmdType.shell_open 执行命令。
 *
 * 对端的 shell 是 pty 交互式终端（pty-shell 自己解析命令行，不是真实 shell），
 * 所以不能注入 echo 标记，也不能用 { } 分组；对端也没有「命令结束」消息。
 *
 * 这里用对端自己生成的提示符作为命令结束信号：filecat 的 on_prompt_call 固定输出
 * `user:cwd:# `，每条命令执行完都会重新输出它。据此切出命令的输出并判定结束。
 */
export class TcpProxyCommandChannel {
    private ws: WebSocket | null = null;
    private closed = false;
    private text_handler: ((text: string) => void) | null = null;
    private close_handler: (() => void) | null = null;

    constructor(
        private readonly client_num_id: number | string,
        private readonly token: string,
    ) {
    }

    /** pty 输出接给谁 */
    set_text_handler(fn: (text: string) => void) {
        this.text_handler = fn;
    }

    set_close_handler(fn: () => void) {
        this.close_handler = fn;
    }

    /**
     * 建立 ws 并启动 shell。
     * init_path 是相对对端用户文件根目录的路径，对端直接在该目录起 shell，不需要 cd。
     *
     * 走的是本机 FilecatProxy 的 ws 穿透：带上 tcp_client_num_id 和 forward_mount=1，
     * 中间件会把本机 token 换成对端 token 再经隧道转发过去，
     * 和前端在挂载目录下开终端走的是同一条通道。
     * 请求先到本机，所以路径用本机的 base_url（不是对端的）。
     */
    async open(init_path: string): Promise<void> {
        const local_base = String(Env.base_url ?? "").trim().replace(/^[/\\]+|[/\\]+$/g, "");
        const path = local_base ? `/${local_base}/api` : "/api";
        const url = `ws://127.0.0.1:${Env.port}${path}`
            + `?tcp_client_num_id=${this.client_num_id}&forward_mount=1`
            + `&token=${encodeURIComponent(this.token)}&type=0`;
        const ws = new WebSocket(url);
        this.ws = ws;

        ws.on("message", (raw: any) => {
            const text = this.decode_frame(raw);
            if (text !== null) {
                this.text_handler?.(text);
            }
        });
        ws.on("close", () => {
            this.closed = true;
            this.close_handler?.();
        });
        ws.on("error", () => {
            this.closed = true;
            this.close_handler?.();
        });

        await new Promise<void>((resolve, reject) => {
            const timer = setTimeout(() => reject(new Error("connect to remote shell timeout")), 20000);
            ws.on("open", () => {
                clearTimeout(timer);
                resolve();
            });
            ws.on("error", (e) => {
                clearTimeout(timer);
                reject(e);
            });
        });

        // 在对端用户根目录下的指定目录起 shell
        // raw_output 让对端不输出提示符等非必要内容，只推命令本身的输出
        const init = new WsData<ShellInitPojo>(CmdType.shell_open);
        init.context = {
            init_path: init_path || "",
            rows: 48,
            cols: 200,
            raw_output: true,
        } as ShellInitPojo;
        ws.send(init.encode());
    }

    /** 把 ws 的一帧解成终端文本；不是 shell 回包时返回 null */
    private decode_frame(raw: any): string | null {
        const buf = Buffer.isBuffer(raw) ? raw : Buffer.from(raw as ArrayBuffer);
        try {
            const data = WsData.decode(buf);
            if (data.cmdType !== CmdType.shell_getting) {
                return null;
            }
            if (typeof data.context  === "string") {
                return data.context
            }
            const ctx = data.context ;
            return ctx?.context ;
        } catch (e) {
            return null;
        }
    }

    /** 往 pty 写输入（相当于键盘输入） */
    write(input: string) {
        if (!this.ws || this.closed) {
            return;
        }
        const data = new WsData<any>(CmdType.shell_send);
        data.context = input;
        this.ws.send(data.encode());
    }

    get alive() {
        return Boolean(this.ws) && !this.closed;
    }

    close() {
        this.closed = true;
        try {
            this.ws?.close();
        } catch (e) {
            // 已经关了
        }
    }
}

/**
 * 把对端 pty 里跑的一条命令包装成 MountCommand。
 *
 * 对端以 raw_output 模式运行，不输出提示符、不回显，推回来的就是命令本身的输出。
 */
export class TcpProxyMountCommand implements MountCommand{
    private finished = false;
    private exit_runs: ((code: number) => void)[] = [];
    private output_runs: ((chunk: {stdout?: string; stderr?: string}) => void)[] = [];

    constructor(
        private readonly channel: TcpProxyCommandChannel,
        private readonly command: string,
    ) {
    }

    on_exit(run: (code: number) => void) {
        this.exit_runs.push(run);
    }

    on_output(run: (chunk: {stdout?: string; stderr?: string}) => void) {
        this.output_runs.push(run);
    }

    feed(raw_text: string) {
        if (this.finished || !raw_text) {
            return;
        }
        this.output_runs.forEach(fn => fn({stdout: raw_text}));
    }

    finish(code: number) {
        if (this.finished) {
            return;
        }
        this.finished = true;
        this.exit_runs.forEach(fn => fn(code));
    }

    write(input: string) {
        this.channel.write(input);
    }

    kill() {
        this.channel.close();
        this.finish(-1);
    }
}
