import {Readable} from "stream";
import {pipeline} from "stream/promises";
import {FileDriver, DriverCaps, MountDriverType} from "./file_driver";
import {FileItemData, FileTypeEnum} from "../../../../common/file.pojo";
import {getFileFormat} from "../../../../common/FileMenuType";
import {driver_item_to_file_item, norm_mount_path, mount_join} from "./file_driver_type";

/** 动态加载 basic-ftp，依赖缺失时给出明确提示而不是启动就崩 */
function load_basic_ftp(): any {
    try {
        return require("basic-ftp");
    } catch (e) {
        throw new Error("FTP 驱动不可用：basic-ftp 模块未安装");
    }
}

export interface FtpConfig {
    host: string;
    port?: string | number;
    username?: string;
    password?: string;
    /** 是否启用 FTPS（显式 TLS） */
    secure?: string;
    root?: string;
}

/**
 * FTP 驱动。
 *
 * FTP 只有一条控制连接，且同一时刻只能跑一个命令，并发操作会互相打断，
 * 所以所有操作都串行排队执行，连接在队列空转一段时间后断开。
 */
export class FtpDriver implements FileDriver {
    readonly type = MountDriverType.ftp;
    readonly display_name = "FTP";
    readonly caps: DriverCaps = {
        list: true,
        read: true,
        write: true,
        remove: true,
        mkdir: true,
        move: true,
        copy: true,
        direct_url: false,
        quota: false,
        compress: false,
        recycle: false,
        share: false,
    };

    private readonly config: FtpConfig;
    private client: any = null;
    /** 所有命令串行执行，避免并发命令在一条控制连接上互相打断 */
    private queue: Promise<any> = Promise.resolve();
    private readonly idle_timeout = 60 * 1000;
    private idle_timer: NodeJS.Timeout | null = null;
    /** 远端根目录（连接后由 pwd 得到，保证是绝对路径） */
    public remote_root = "/";

    constructor(config: FtpConfig) {
        if (!config?.host) {
            throw new Error("FTP 挂载缺少主机");
        }
        this.config = config;
    }

    /** 把操作排进串行队列 */
    private run<T>(fn: () => Promise<T>): Promise<T> {
        const next = this.queue.then(fn, fn);
        // 队列本身吞掉异常，保证后面的任务还能继续排
        this.queue = next.then(() => undefined, () => undefined);
        return next;
    }

    /**
     * 数据连接相关的底层报错对用户没有意义，这里统一带上数据通道的说明。
     * 被动模式的端口由服务端分配，连不上通常是服务端没有真正监听该端口、
     * 未放通被动端口范围，或者只支持主动模式。
     */
    private data_error(action: string, e: any): Error {
        const msg = String(e?.message ?? e);
        if (/passive mode|ECONNREFUSED|data connection|426/i.test(msg)) {
            // 连接已经不可用，丢掉以便下次重连
            this.close_client();
            return new Error(`${action}失败：服务端无法建立 FTP 数据连接（${msg}）。` +
                `FTP 的目录列表和文件传输需要额外的数据连接，请确认服务端的数据端口可用`);
        }
        return new Error(`${action}失败：${msg}`);
    }

    private async get_client(): Promise<any> {
        if (this.client) {
            return this.client;
        }
        const {Client} = load_basic_ftp();
        const client = new Client(30 * 1000);
        const secure = String(this.config.secure ?? "") === "1";
        try {
            await client.access({
                host: this.config.host,
                port: this.config.port ? Number(this.config.port) : 21,
                user: this.config.username ?? "anonymous",
                password: this.config.password ?? "",
                secure,
            });
        } catch (e) {
            client.close();
            throw new Error(`FTP 连接失败：${e.message}`);
        }
        this.client = client;
        // 取当前目录作为根，用户填的起始目录按它解析
        const pwd = await client.pwd();
        this.remote_root = pwd || "/";
        const root = (this.config.root ?? "").trim();
        if (root) {
            // 起始目录可以是相对登录目录，也可以以 / 开头表示服务器绝对路径
            const target = root.startsWith("/") ? root : `${this.remote_root.replace(/\/+$/, "")}/${root}`;
            try {
                await client.cd(target);
                this.remote_root = await client.pwd();
            } catch (e) {
                this.close_client();
                throw new Error(`FTP 起始目录不可用：${target}`);
            }
        }
        this.touch_idle();
        return client;
    }

    private touch_idle() {
        if (this.idle_timer) {
            clearTimeout(this.idle_timer);
        }
        this.idle_timer = setTimeout(() => {
            // 关连接也要进队列，避免正在执行的命令被打断
            this.run(async () => this.close_client());
        }, this.idle_timeout);
        this.idle_timer.unref?.();
    }

    private close_client() {
        if (this.idle_timer) {
            clearTimeout(this.idle_timer);
            this.idle_timer = null;
        }
        try {
            this.client?.close();
        } catch (e) {
            // ignore
        }
        this.client = null;
    }

    dispose(): void {
        this.run(async () => this.close_client());
    }

    /** 挂载点内相对路径 → 远端绝对路径 */
    private abs(p: string): string {
        const inner = norm_mount_path(p).replace(/^\/+/, "");
        const root = this.remote_root || "/";
        if (!inner) {
            return root;
        }
        return root.endsWith("/") ? root + inner : `${root}/${inner}`;
    }

    /** 远端绝对路径 → 挂载点内相对路径 */
    private inner(abs_path: string): string {
        const root = this.remote_root || "/";
        let s = abs_path;
        if (s === root) {
            return "/";
        }
        if (root !== "/" && s.startsWith(root)) {
            s = s.slice(root.length);
        }
        return norm_mount_path(s);
    }

    /** 取远端真实根目录（确保连接已建立），用于给 AI 提示词拼绝对路径 */
    async get_remote_root(): Promise<string> {
        await this.get_client();
        return this.remote_root;
    }

    async list(dir: string): Promise<FileItemData[]> {
        return this.run(async () => {
            const client = await this.get_client();
            let raw: any[];
            try {
                raw = await client.list(this.abs(dir));
            } catch (e) {
                throw this.data_error("读取目录", e);
            }
            this.touch_idle();
            const out: FileItemData[] = [];
            for (const f of raw) {
                // 用库自带的 getter 判断类型，避免依赖 FileType 枚举的具体数值
                const is_dir = f.isDirectory === true;
                out.push(driver_item_to_file_item({
                    name: f.name,
                    path: mount_join(dir, f.name),
                    is_dir,
                    size: is_dir ? undefined : (f.size ?? 0),
                    // modifiedAt 只在服务端支持 MLSD 时才有，否则为 undefined
                    mtime: f.modifiedAt ? new Date(f.modifiedAt).getTime() : 0,
                }, getFileFormat));
            }
            return out;
        });
    }

    async stat(path: string): Promise<FileItemData | null> {
        return this.run(async () => {
            const client = await this.get_client();
            const abs = this.abs(path);
            const inner = norm_mount_path(path);
            const name = inner === "/" ? "/" : (inner.slice(inner.lastIndexOf("/") + 1) || "/");
            // 根目录本身一定是目录，不用问服务端（对 / 列父目录也还是它自己）
            if (inner === "/") {
                return driver_item_to_file_item({name: "/", path: "/", is_dir: true}, getFileFormat);
            }
            // 列父目录再找自己：FTP 没有通用的 stat，但 LIST 普遍可用，
            // 且能同时拿到类型、大小和修改时间
            const parent = abs.replace(/\/[^/]*$/, "") || "/";
            try {
                const raw = await client.list(parent);
                this.touch_idle();
                const hit = raw.find((f: any) => f.name === name);
                if (hit) {
                    const is_dir = hit.isDirectory === true;
                    return driver_item_to_file_item({
                        name,
                        path: inner,
                        is_dir,
                        size: is_dir ? undefined : (hit.size ?? 0),
                        mtime: hit.modifiedAt ? new Date(hit.modifiedAt).getTime() : 0,
                    }, getFileFormat);
                }
            } catch (e) {
                throw this.data_error("读取文件信息", e);
            }
            return null;
        });
    }

    async read(path: string, range?: [number, number]): Promise<Readable> {
        // FTP 的 RETR 不支持指定区间，只能用 REST 定位起点，且拿不到区间终点，
        // 调用方需要精确区间时由上层截断，这里只处理起点。
        const abs = this.abs(path);
        const start = range?.[0] ?? 0;
        const {PassThrough} = require("stream");
        const out = new PassThrough();
        // 下载要一直占着控制连接，整段下载都放进队列
        this.run(async () => {
            const client = await this.get_client();
            if (start > 0) {
                try {
                    await client.send(`REST ${start}`);
                } catch (e) {
                    // 服务端不支持 REST 就只能从头下载
                }
            }
            try {
                await client.downloadTo(out, abs);
            } catch (e) {
                throw this.data_error("下载", e);
            }
            this.touch_idle();
        }).catch((e) => {
            out.destroy(e);
        });
        return out;
    }

    async write(path: string, data: Readable, size?: number): Promise<void> {
        const abs = this.abs(path);
        // 下载/上传都独占控制连接，放进队列末尾等待前面的命令完成
        const task = this.queue.then(async () => {
            const client = await this.get_client();
            try {
                await client.uploadFrom(data, abs);
            } catch (e) {
                throw this.data_error("上传", e);
            }
            this.touch_idle();
        });
        this.queue = task.then(() => undefined, () => undefined);
        await task;
    }

    private async remove_recursive(client: any, abs: string): Promise<void> {
        const raw = await client.list(abs);
        for (const f of raw) {
            const child = abs.endsWith("/") ? abs + f.name : `${abs}/${f.name}`;
            if (f.isDirectory === true) {
                await this.remove_recursive(client, child);
            } else {
                await client.remove(child);
            }
        }
        await client.removeDir(abs);
    }

    async remove(path: string): Promise<void> {
        // 类型判断放在队列外面做：stat 自己也要排队，
        // 在 run 的回调里再 await stat 会等待一个排在后面的任务，直接死锁
        const info = await this.stat(path);
        const is_dir = info?.type === FileTypeEnum.folder;
        await this.run(async () => {
            const client = await this.get_client();
            const abs = this.abs(path);
            if (is_dir) {
                await this.remove_recursive(client, abs);
            } else {
                await client.remove(abs);
            }
            this.touch_idle();
        });
    }

    async mkdir(path: string): Promise<void> {
        await this.run(async () => {
            const client = await this.get_client();
            // ensureDir 会逐级创建，已存在不报错
            await client.ensureDir(this.abs(path));
            this.touch_idle();
        });
    }

    async move(from: string, to: string): Promise<void> {
        await this.run(async () => {
            const client = await this.get_client();
            await client.rename(this.abs(from), this.abs(to));
            this.touch_idle();
        });
    }

    /** FTP 没有原生复制，目录递归复制、文件走「下载 + 上传」 */
    async copy(from: string, to: string): Promise<void> {
        const src = await this.stat(from);
        if (!src) {
            throw new Error("源路径不存在");
        }
        if (src.type === FileTypeEnum.folder) {
            const children = await this.list(from);
            await this.mkdir(to);
            for (const c of children) {
                await this.copy(mount_join(from, c.name), mount_join(to, c.name));
            }
            return;
        }
        const rs = await this.read(from);
        await this.write(to, rs, src.size);
    }

    async getDirectUrl(): Promise<string | null> {
        return null;
    }

    async quota(): Promise<{used: number; total: number} | null> {
        return null;
    }
}
