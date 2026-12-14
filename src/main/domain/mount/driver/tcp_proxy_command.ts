import WebSocket from "ws";
import {Env} from "../../../../common/node/Env";
import {CmdType, WsData} from "../../../../common/frame/WsData";
import {ShellInitPojo} from "../../../../common/req/ssh.pojo";
import {MountCommand} from "./file_driver";



/** 去掉 ANSI 转义（颜色、光标控制等），pty 输出里全是这些 */
export function strip_ansi(str: string): string {
    return str
        .replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, "")
        .replace(/\x1b\][^\x07\x1b]*(\x07|\x1b\\)/g, "")
        .replace(/\x1b[@-_]/g, "")
        .replace(/[^\n]\x08/g, "");
}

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
        const init = new WsData<ShellInitPojo>(CmdType.shell_open);
        init.context = {
            init_path: init_path || "",
            rows: 48,
            cols: 200,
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
 * 输出流大致是：
 *   1. shell 起来后的初始提示符  `admin:temp:# `（没有换行）
 *   2. 我们写进去的命令回显     `echo hello\r\n`
 *   3. 命令输出                 `hello\r\n`
 *   4. 执行完的新提示符         `admin:temp:# `
 *
 * 所以起始提示符必须丢掉，否则它会被误当成「命令已结束」；
 * 结束信号要用命令输出之后出现的那个提示符。
 */
export class TcpProxyMountCommand implements MountCommand{
    /**
     * filecat 的 pty 提示符格式：`用户名:目录名:# `，由 on_prompt_call 生成。
     * 用户名和目录名都可能含中文等字符，所以只约束结构
     */
    static readonly prompt_re = /[^\s:]+:[^\s:]*:# /;

    /** idle：等初始提示符；running：已发命令，等结束提示符 */
    private phase: "idle" | "running" = "idle";
    private buffer = "";
    /** 已经丢掉命令回显那一行 */
    private echoed = false;
    private finished = false;
    private exit_runs: ((code: number) => void)[] = [];
    private output_runs: ((chunk: {stdout?: string; stderr?: string}) => void)[] = [];

    constructor(
        private readonly channel: TcpProxyCommandChannel,
        private readonly command: string,
        private readonly prompt_re: RegExp,
    ) {
    }

    on_exit(run: (code: number) => void) {
        this.exit_runs.push(run);
    }

    on_output(run: (chunk: {stdout?: string; stderr?: string}) => void) {
        this.output_runs.push(run);
    }

    /** 命令已经写进 pty，从这里开始找结束提示符 */
    mark_sent() {
        this.phase = "running";
        this.buffer = "";
    }

    /** pty 原始文本进来 */
    feed(raw_text: string) {
        if (this.finished) {
            return;
        }
        this.buffer += strip_ansi(raw_text).replace(/\r/g, "");

        if (this.phase === "idle") {
            // 丢掉初始提示符，命令还没发出去，这里的内容都不属于命令输出
            const match = this.prompt_re.exec(this.buffer);
            if (match) {
                this.buffer = this.buffer.slice(match.index + match[0].length);
            }
            return;
        }

        // 先丢掉命令回显那一行（pty 会把我们写进去的命令原样回显）
        if (!this.echoed) {
            const nl = this.buffer.indexOf("\n");
            if (nl < 0) {
                return;
            }
            this.buffer = this.buffer.slice(nl + 1);
            this.echoed = true;
        }

        // 命令输出之后出现的提示符表示执行完了
        const match = this.prompt_re.exec(this.buffer);
        if (!match) {
            // pty-shell 执行失败时不会重发提示符（例如 spawn 找不到可执行文件），
            // 这类错误行本身就是命令的最终结果，读到就结束，否则只能等到超时
            const err = this.find_end_line();
            if (err) {
                const out = this.buffer.slice(0, err.index + err.text.length);
                this.emit(out);
                this.buffer = "";
                this.finish(err.code);
                return;
            }
            // 没结束，把已确定的部分吐出去，末尾保留一点防止提示符被切开
            // 但末尾如果有半截结束行，这一轮就先不输出，等它写完整
            const keep = 32;
            if (this.buffer.length > keep && !this.has_pending_end_line()) {
                const out = this.buffer.slice(0, this.buffer.length - keep);
                this.buffer = this.buffer.slice(this.buffer.length - keep);
                this.emit(out);
            }
            return;        }

        const out = this.buffer.slice(0, match.index);
        if (out) {
            this.emit(out);
        }
        this.buffer = "";
        this.finish(-1);
    }

    /**
     * 找 pty-shell 的结束行。
     *
     * 命令执行失败时 pty-shell 只把错误信息当普通输出推回来，不会重发提示符，
     * 所以这些行必须自己识别：
     *   spawn xxx ENOENT          spawn 找不到可执行文件
     *   process exited with code N  命令结束但没走提示符路径
     * 识别到就认为命令结束，退出码取能拿到的那部分。
     */
    private find_end_line(): {index: number; text: string; code: number} | null {
        // 必须要求这一行以换行结尾，否则逐字符到达时 `spawn echo ENO` 会提前匹配
        const patterns: {re: RegExp; code: (m: RegExpExecArray) => number}[] = [
            {re: /^spawn .+ E[A-Z]{2,5}$(?=\n)/m, code: () => -1},
            {re: /^process exited with code (-?\d+)$(?=\n)/m, code: (m) => Number(m[1])},
        ];
        for (const {re, code} of patterns) {
            const m = re.exec(this.buffer);
            if (m) {
                return {index: m.index, text: m[0], code: code(m)};
            }
        }
        return null;
    }

    /**
     * buffer 末尾是不是某个结束行的「半截」。
     * 逐字符到达时 `spawn echo ENO` 还不满足正则，但已经不能再往外输出，
     * 否则末尾字符会被提前发走，完整的错误行就拼不回来了。
     */
    private has_pending_end_line(): boolean {
        const tail = this.buffer.slice(-64);
        const prefixes = ["spawn ", "process exited with code "];
        for (const p of prefixes) {
            const index = tail.lastIndexOf(p);
            if (index < 0) {
                continue;
            }
            // 前缀所在行之后还没有换行，说明这一行仍在写入
            if (tail.indexOf("\n", index) < 0) {
                return true;
            }
        }
        return false;
    }

    private emit(text: string) {
        if (!text) {
            return;
        }
        this.output_runs.forEach(fn => fn({stdout: text}));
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
