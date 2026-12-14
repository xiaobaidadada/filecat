/** 会话状态：running 表示命令还没结束，exited 表示已拿到退出码 */
export type CommandSessionStatus = "running" | "exited" | "stopped";

/** 单条流的增量读取结果 */
export interface CommandSessionOutput {
    stdout: string;
    stderr: string;
    /** 缓冲区超限被丢弃的旧字节数，用于提示模型有丢失 */
    dropped: number;
}

/** 底层通道：启动一条命令后，只负责往里发输入 / 收输出 / 终止 */
export interface CommandChannel {
    /** 命令结束时回调，只回调一次 */
    on_exit(run: (code: number) => void): void;
    /** 收输出，chunk 已区分 stdout / stderr */
    on_output(run: (chunk: {stdout?: string; stderr?: string}) => void): void;
    write(input: string): void;
    kill(): void;
}

/**
 * 一条命令会话。
 *
 * 生命周期与 tool 调用分离：tool 启动完即返回 session_id，命令继续在后台跑，
 * 后续 tool 通过 session_id 读增量、写输入或终止。
 *
 * 输出存的是「还没被读走的部分」：每次 read 都把已读部分从头部裁掉，
 * 所以不会重复返回给模型；超过上限时同样从头部丢弃旧数据，并累计 dropped。
 */
export class CommandSession {
    public status: CommandSessionStatus = "running";
    public exit_code: number | null = null;
    public readonly created_at = Date.now();

    private stdout_buf: Buffer[] = [];
    private stderr_buf: Buffer[] = [];
    private dropped = 0;
    /** read 的等待者：有新输出 / 命令结束时唤醒 */
    private waiters: (() => void)[] = [];

    constructor(
        public readonly id: string,
        public readonly session_id: string,
        public readonly command: string,
        private readonly channel: CommandChannel,
        /** 单条流缓冲上限，超出后丢弃旧数据 */
        private readonly max_buffer_bytes = 4 * 1024 * 1024,
    ) {
        channel.on_output((chunk) => this.append(chunk));
        channel.on_exit((code) => {
            this.status = "exited";
            this.exit_code = code;
            this.wake();
        });
    }

    private append(chunk: {stdout?: string; stderr?: string}) {
        if (this.status !== "running") {
            return;
        }
        if (chunk.stdout) {
            this.stdout_buf.push(Buffer.from(chunk.stdout));
            this.drop_overflow(this.stdout_buf);
        }
        if (chunk.stderr) {
            this.stderr_buf.push(Buffer.from(chunk.stderr));
            this.drop_overflow(this.stderr_buf);
        }
        this.wake();
    }

    /** 超过上限就从头部丢弃，至少保留最后一块，避免把刚到的输出丢掉 */
    private drop_overflow(buf: Buffer[]) {
        let size = buf.reduce((s, b) => s + b.length, 0);
        while (size > this.max_buffer_bytes && buf.length > 1) {
            const first = buf[0];
            if (size - first.length < this.max_buffer_bytes) {
                break;
            }
            buf.shift();
            size -= first.length;
            this.dropped += first.length;
        }
    }

    private wake() {
        const list = this.waiters;
        this.waiters = [];
        list.forEach(fn => fn());
    }

    private has_output(): boolean {
        return this.stdout_buf.length > 0 || this.stderr_buf.length > 0;
    }

    /** 已有未读输出或命令已结束时立即返回，否则最多等 wait_ms 毫秒 */
    private wait_change(wait_ms: number): Promise<void> {
        if (this.status !== "running" || this.has_output()) {
            return Promise.resolve();
        }
        return new Promise<void>(resolve => {
            let done = false;
            const finish = () => {
                if (done) {
                    return;
                }
                done = true;
                clearTimeout(timer);
                resolve();
            };
            const timer = setTimeout(() => {
                const index = this.waiters.indexOf(finish);
                if (index >= 0) {
                    this.waiters.splice(index, 1);
                }
                finish();
            }, wait_ms);
            this.waiters.push(finish);
        });
    }

    /** 读取增量输出；有未读数据立即返回，否则最多等 wait_ms */
    async read(wait_ms: number, max_bytes: number): Promise<CommandSessionOutput> {
        await this.wait_change(wait_ms);
        const stdout = this.take(this.stdout_buf, max_bytes);
        const stderr = this.take(this.stderr_buf, max_bytes);
        const dropped = this.dropped;
        this.dropped = 0;
        return {stdout, stderr, dropped};
    }

    /**
     * 取走最多 max_bytes 字节并清空已取部分。
     * 按字节切会切断 UTF-8 多字节字符，所以切点回退到字符边界，剩下的留到下次读。
     */
    private take(buf: Buffer[], max_bytes: number): string {
        if (!buf.length) {
            return "";
        }
        const all = Buffer.concat(buf);
        if (all.length <= max_bytes) {
            buf.length = 0;
            return all.toString("utf-8");
        }
        let end = max_bytes;
        while (end > 0 && (all[end] & 0xc0) === 0x80) {
            end--;
        }
        const out = all.subarray(0, end).toString("utf-8");
        buf.length = 0;
        buf.push(Buffer.from(all.subarray(end)));
        return out;
    }

    write(input: string) {
        this.channel.write(input);
    }

    stop() {
        if (this.status !== "running") {
            return;
        }
        this.channel.kill();
        this.status = "stopped";
        this.wake();
    }
}

/**
 * 会话管理器：命令按「AI 会话 id + 命令 id」归属，避免不同对话读到对方的命令。
 */
class CommandSessionManager {
    private sessions = new Map<string, CommandSession>();
    private seq = 0;

    create(session_id: string, command: string, channel: CommandChannel): CommandSession {
        const id = `cmd_${++this.seq}`;
        const session = new CommandSession(id, session_id, command, channel);
        this.sessions.set(this.map_key(session_id, id), session);
        return session;
    }

    get(session_id: string, id: string): CommandSession | undefined {
        return this.sessions.get(this.map_key(session_id, id));
    }

    list(session_id: string): CommandSession[] {
        const prefix = `${session_id}\u0000`;
        return [...this.sessions.entries()]
            .filter(([k]) => k.startsWith(prefix))
            .map(([, v]) => v);
    }

    remove(session_id: string, id: string) {
        this.sessions.delete(this.map_key(session_id, id));
    }

    /** AI 会话结束统一清理；仍像后台进程一样继续跑的命令由调用方决定是否先 kill */
    cleanup(session_id: string, kill_running: boolean) {
        for (const s of this.list(session_id)) {
            if (kill_running) {
                s.stop();
            }
            this.remove(session_id, s.id);
        }
    }

    private map_key(session_id: string, id: string) {
        return `${session_id}\u0000${id}`;
    }
}

export const commandSessionManager = new CommandSessionManager();
