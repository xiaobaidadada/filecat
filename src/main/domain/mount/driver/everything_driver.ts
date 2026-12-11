import {Readable} from "stream";
import {FileDriver, DriverCaps, MountDriverType} from "./file_driver";
import {FileItemData} from "../../../../common/file.pojo";
import {file_deep_search_type} from "../../../../common/req/file.req";
import {getFileFormat} from "../../../../common/FileMenuType";
import {driver_item_to_file_item, norm_mount_path} from "./file_driver_type";

/** 去掉末尾斜杠，统一地址格式 */
function normalize_url(url: string): string {
    return String(url || "").trim().replace(/\/+$/, "");
}

/** 1601-01-01 到 1970-01-01 的毫秒数，用于把 FILETIME 转成 Unix 时间 */
const FILETIME_UNIX_DIFF = 11644473600000;

/** 单次搜索最多返回多少条，Everything 不传 count 时只给 30 条 */
const SEARCH_LIMIT = 2000;

/** 请求超时：索引百万级文件的机器也是几百毫秒返回，8 秒足够 */
const REQUEST_TIMEOUT = 8000;

export interface EverythingConfig {
    /** HTTP Server 根地址，例如 http://主机:端口 */
    url: string;
    username?: string;
    password?: string;
}

/** Everything 一条搜索结果里我们用得到的字段 */
interface EverythingHit {
    type?: string;
    name?: string;
    path?: string;
    size?: string | number;
    date_modified?: string;
}

/** Everything 搜索接口的返回体 */
interface EverythingResult {
    totalResults?: number;
    results?: EverythingHit[];
}

/**
 * Everything HTTP Server 驱动。
 *
 * Everything 是一台机器上的文件索引服务，没有「目录」概念，
 * 索引的是整块磁盘，所以这个挂载不需要、也无法指定起始目录。
 *
 * 挂载点内路径规则：磁盘路径的盘符去掉冒号，其余原样。
 * 例如 C:\Windows\notepad.exe 在挂载内就是 /C/Windows/notepad.exe。
 *
 * 盘符不能带冒号：项目里 isAbsolutePath("C:/x") 会判定为 Windows 绝对路径，
 * 那样路径会直接绕过挂载点，导致「路径不存在」。
 *
 * 限制：
 *  · 完全只读 —— HTTP Server 只提供搜索和文件下载，没有任何写接口
 *  · 列目录靠搜索实现 —— 没有 list 接口，用 parent: 查直接子项
 */
export class EverythingDriver implements FileDriver {
    readonly type = MountDriverType.everything;
    /** Everything 走服务端索引，只能按文件名搜索 */
    readonly deep_search_types: file_deep_search_type[] = ["name"];
    readonly display_name = "Everything";
    readonly caps: DriverCaps = {
        list: true,
        read: true,
        // 只读服务，写操作一律声明为不支持，业务层会在入口拦掉
        write: false,
        remove: false,
        mkdir: false,
        move: false,
        copy: false,
        // 文件要带认证头才能取，交给服务器中转
        direct_url: false,
        quota: false,
        compress: false,
        recycle: false,
        share: false,
    };

    private readonly config: EverythingConfig;
    /** A page load fires several requests in a row, so sockets are kept alive instead of reopened. */
    private readonly agent: any;

    constructor(config: EverythingConfig) {
        const url = normalize_url(String(config?.url ?? ""));
        if (!url) {
            throw new Error("Everything 挂载缺少 HTTP Server 地址");
        }
        if (!/^https?:\/\//i.test(url)) {
            throw new Error("Everything 地址必须以 http:// 或 https:// 开头");
        }
        this.config = {...config, url};
        const lib = url.toLowerCase().startsWith("https:") ? require("https") : require("http");
        this.agent = new lib.Agent({keepAlive: true, maxSockets: 8});
    }

    /** 拼认证头，没配账号就不带（Everything 可以关闭认证） */
    private auth_headers(): Record<string, string> {
        if (!this.config.username) {
            return {};
        }
        const raw = `${this.config.username}:${this.config.password ?? ""}`;
        return {Authorization: `Basic ${Buffer.from(raw, "utf8").toString("base64")}`};
    }

    /**
     * 发一次 GET 请求。
     * 不用全局 fetch：它会读 HTTP_PROXY 环境变量，
     * 内网地址会被转给外网代理而必然超时，这里用 node 原生实现直连。
     */
    private request(path_with_query: string): Promise<any> {
        return new Promise((resolve, reject) => {
            const parsed = new URL(`${this.config.url}${path_with_query}`);
            const lib = parsed.protocol === "https:" ? require("https") : require("http");
            const req = lib.request({
                protocol: parsed.protocol,
                hostname: parsed.hostname,
                port: parsed.port,
                path: `${parsed.pathname}${parsed.search}`,
                method: "GET",
                headers: this.auth_headers(),
                // Direct connection on the internal network, no proxy. The shared agent keeps sockets alive.
                agent: this.agent,
            }, (res: any) => {
                if (res.statusCode === 401) {
                    res.resume();
                    reject(new Error("Everything 认证失败，请检查账号密码"));
                    return;
                }
                if (res.statusCode !== 200) {
                    res.resume();
                    reject(new Error(`Everything 返回 HTTP ${res.statusCode}`));
                    return;
                }
                const chunks: Buffer[] = [];
                res.on("data", (c: Buffer) => chunks.push(c));
                res.on("end", () => {
                    const text = Buffer.concat(chunks).toString("utf8");
                    try {
                        resolve(JSON.parse(text));
                    } catch (e) {
                        reject(new Error("返回内容不是 JSON，请确认地址指向 Everything 的 HTTP Server"));
                    }
                });
            });
            req.setTimeout(REQUEST_TIMEOUT, () => {
                req.destroy(new Error("连接 Everything 超时，请检查地址是否可达"));
            });
            req.on("error", (e: any) => {
                reject(new Error(`连接 Everything 失败：${e?.message || e?.code || "网络不可达"}`));
            });
            req.end();
        });
    }

    /** 发起搜索。search_text 原样交给 Everything，用户可自己写 ext:、size: 等语法 */
    private async query(search_text: string, limit: number): Promise<EverythingResult> {
        const params = new URLSearchParams({
            search: search_text,
            json: "1",
            path_column: "1",
            size_column: "1",
            date_modified_column: "1",
            count: String(limit),
        });
        return this.request(`/?${params.toString()}`);
    }

    /**
     * 挂载点内路径 → 磁盘绝对路径。
     * /C/Windows/a.txt → C:\Windows\a.txt
     * /C → C:\
     */
    private to_disk(path: string): string {
        const p = norm_mount_path(path);
        const segs = p.split("/").filter(Boolean);
        if (!segs.length) {
            return "";
        }
        // 第一段是盘符（不带冒号）
        const first = segs.shift()!;
        const drive = first.endsWith(":") ? first.toUpperCase() : first.toUpperCase() + ":";
        return segs.length ? drive + "\\" + segs.join("\\") : drive + "\\";
    }

    /**
     * 磁盘绝对路径 → 挂载点内路径。
     * C:\Windows\a.txt → /C/Windows/a.txt
     */
    /**
     * Mount path to the URL path Everything serves that directory on.
     * /C -> /C%3A, /C/Windows -> /C%3A/Windows
     * A plain path request returns the direct children with size and mtime,
     * which is exactly what a directory listing needs.
     */
    private to_url_path(path: string): string {
        const disk = this.to_disk(path);
        if (!disk) {
            return "/";
        }
        const segs = disk.split("\\").filter(Boolean);
        const drive = segs.shift() || "";
        return "/" + [encodeURIComponent(drive), ...segs.map(encodeURIComponent)].join("/");
    }

    private to_mount(disk_path: string): string {
        const s = String(disk_path ?? "").replace(/\\/g, "/");
        // 盘符的冒号去掉：C:/Windows/a.txt → /C/Windows/a.txt
        return norm_mount_path(s.replace(/^([a-zA-Z]):/, "$1"));
    }

    /** 拼出搜索结果在对方机器上的完整磁盘路径 */
    private hit_full(hit: EverythingHit): string | null {
        const name = String(hit.name ?? "");
        if (!name) {
            return null;
        }
        const parent = String(hit.path ?? "");
        return parent ? `${parent}\\${name}` : name;
    }

    /** Everything 返回的 FILETIME 转毫秒时间戳，无效值返回 0 */
    private filetime_to_ms(raw: string | undefined): number {
        const n = Number(raw);
        if (!Number.isFinite(n) || n <= 0) {
            return 0;
        }
        return Math.round(n / 10000) - FILETIME_UNIX_DIFF;
    }

    /** 把一条搜索结果转成挂载内的文件项 */
    private hit_to_item(hit: EverythingHit): FileItemData | null {
        const full = this.hit_full(hit);
        if (!full) {
            return null;
        }
        const is_dir = String(hit.type ?? "") !== "file";
        return driver_item_to_file_item({
            name: String(hit.name ?? ""),
            path: this.to_mount(full),
            is_dir,
            size: Number(hit.size) || 0,
            mtime: this.filetime_to_ms(hit.date_modified),
        }, getFileFormat);
    }

    /**
     * List a directory.
     * Everything serves any path as a directory listing carrying size and mtime,
     * so one request is enough; the mount root lists the drives instead.
     */
    async list(dir: string): Promise<FileItemData[]> {
        const normalized = norm_mount_path(dir);
        if (normalized === "/") {
            return this.list_drives();
        }
        const url_path = this.to_url_path(normalized);
        const data = await this.request(`${url_path}?json=1`);
        const list = Array.isArray(data?.results) ? data.results : [];
        const out: FileItemData[] = [];
        const seen = new Set<string>();
        for (const hit of list) {
            const name = String(hit?.name ?? "");
            if (!name) {
                continue;
            }
            const key = name.toLowerCase();
            if (seen.has(key)) {
                continue;
            }
            seen.add(key);
            const is_dir = String(hit?.type ?? "") !== "file";
            // 盘符子项要去掉冒号，保持与 to_mount / list_drives 同一套路径风格
            const seg = /^[A-Za-z]:$/.test(name) ? name.replace(/:$/, "") : name;
            out.push(driver_item_to_file_item({
                name,
                path: norm_mount_path(`${normalized}/${seg}`),
                is_dir,
                size: Number(hit?.size) || 0,
                mtime: this.filetime_to_ms(hit?.date_modified),
            }, getFileFormat));
        }
        return out;
    }

    /**
     * 列出盘符。
     * Everything 索引的是所有盘，根目录就展示这些盘。
     */
    private async list_drives(): Promise<FileItemData[]> {
        // Without a search Everything returns the drive roots directly, names already end with a backslash.
        const data = await this.request("/?json=1");
        const list = Array.isArray(data?.results) ? data.results : [];
        const out: FileItemData[] = [];
        for (const hit of list) {
            const name = String(hit?.name ?? "");
            const letter = name.replace(/[^A-Za-z]/g, "").toUpperCase();
            if (letter.length !== 1) {
                continue;
            }
            out.push(driver_item_to_file_item({
                name,
                path: `/${letter}`,
                is_dir: true,
                size: Number(hit?.size) || 0,
                mtime: this.filetime_to_ms(hit?.date_modified),
            }, getFileFormat));
        }
        return out;
    }

    /**
     * 按文件名搜索。
     * 关键词原样交给 Everything 的 HTTP 接口，用户可以直接写 ext:、size: 等语法，
     * 搜索范围是整个索引，不做任何路径限定。
     */
    async search(_dir: string, keyword: string): Promise<FileItemData[]> {
        const k = String(keyword ?? "").trim();
        if (!k) {
            return [];
        }
        const data = await this.query(k, SEARCH_LIMIT);
        const list = Array.isArray(data?.results) ? data.results : [];
        const out: FileItemData[] = [];
        for (const hit of list) {
            const item = this.hit_to_item(hit);
            if (item) {
                out.push(item);
            }
        }
        return out;
    }

    /** 按完整路径精确搜索一条记录，Everything 没有 stat 接口 */
    private async find_one(disk_path: string): Promise<EverythingHit | null> {
        const data = await this.query(`"${disk_path}"`, 10);
        const list = Array.isArray(data?.results) ? data.results : [];
        for (const hit of list) {
            const full = this.hit_full(hit);
            if (full && full.toLowerCase() === disk_path.toLowerCase()) {
                return hit;
            }
        }
        return null;
    }

    async stat(path: string): Promise<FileItemData | null> {
        const normalized = norm_mount_path(path);
        if (normalized === "/") {
            return driver_item_to_file_item({name: "/", path: "/", is_dir: true}, getFileFormat);
        }
        // Everything answers a path request with the direct children of that directory,
        // so the entry itself is looked up in its parent listing.
        const cut = normalized.lastIndexOf("/");
        const parent = cut > 0 ? normalized.slice(0, cut) : "/";
        const name = normalized.slice(cut + 1).replace(/:$/, "").toLowerCase();
        const siblings = await this.list(parent);
        return siblings.find((item) => String(item.name).replace(/:$/, "").toLowerCase() === name) || null;
    }

    /**
     * 读文件。
     * Everything 的 HTTP Server 同时是文件服务器，
     * 路径规则是把磁盘路径里的冒号转义：E:\a\b.epub → /E%3A/a/b.epub
     */
    async read(path: string, range?: [number, number]): Promise<Readable> {
        const disk = this.to_disk(path);
        // 逐段编码，保留 / 作为分隔符；冒号会被编成 %3A，正是 Everything 要的形式
        const url_path = disk.split("\\").map((seg) => encodeURIComponent(seg)).join("/");
        const headers: Record<string, string> = this.auth_headers();
        if (range) {
            headers.Range = range[1] === undefined || range[1] === null
                ? `bytes=${range[0]}-`
                : `bytes=${range[0]}-${range[1]}`;
        }
        const parsed = new URL(`${this.config.url}/${url_path}`);
        const lib = parsed.protocol === "https:" ? require("https") : require("http");
        return new Promise((resolve, reject) => {
            const req = lib.request({
                protocol: parsed.protocol,
                hostname: parsed.hostname,
                port: parsed.port,
                path: parsed.pathname,
                method: "GET",
                headers,
                agent: false,
            }, (res: any) => {
                // 206 是 Range 命中的正常响应
                if (res.statusCode !== 200 && res.statusCode !== 206) {
                    res.resume();
                    reject(new Error(`Everything 读取文件失败：HTTP ${res.statusCode}`));
                    return;
                }
                resolve(res as Readable);
            });
            req.setTimeout(30000, () => {
                req.destroy(new Error("Everything 读取文件超时"));
            });
            req.on("error", (e: any) => {
                reject(new Error(`Everything 读取文件失败：${e?.message || e?.code || "网络不可达"}`));
            });
            req.end();
        });
    }

    async write(): Promise<void> {
        throw new Error("Everything 是只读服务，不支持上传文件");
    }

    async remove(): Promise<void> {
        throw new Error("Everything 是只读服务，不支持删除文件");
    }

    async mkdir(): Promise<void> {
        throw new Error("Everything 是只读服务，不支持新建目录");
    }

    async move(): Promise<void> {
        throw new Error("Everything 是只读服务，不支持移动文件");
    }

    async copy(): Promise<void> {
        throw new Error("Everything 是只读服务，不支持复制文件");
    }

    async getDirectUrl(): Promise<string | null> {
        // 取文件要带上 Basic 认证头，不能让浏览器直连，统一由服务器中转
        return null;
    }

    async quota(): Promise<{used: number; total: number} | null> {
        return null;
    }
}

/** 测试连接：用一条空搜索确认地址、认证和返回格式都正确 */
export async function test_everything_connection(config: EverythingConfig): Promise<{ok: boolean; message: string; total: number}> {
    const url = normalize_url(String(config?.url ?? ""));
    if (!url) {
        return {ok: false, message: "请填写 HTTP Server 地址", total: 0};
    }
    try {
        const driver = new EverythingDriver({...config, url});
        const data = await (driver as any).query("", 1);
        if (typeof data?.totalResults !== "number") {
            return {ok: false, message: "返回格式不匹配，请确认是 Everything 的 HTTP Server", total: 0};
        }
        return {ok: true, message: "连接正常", total: Number(data.totalResults) || 0};
    } catch (e: any) {
        return {ok: false, message: e?.message || "连接失败", total: 0};
    }
}
