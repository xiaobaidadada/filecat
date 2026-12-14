import {Readable} from "stream";
import {FileItemData} from "../../../../common/file.pojo";
import {file_deep_search_type} from "../../../../common/req/file.req";

/**
 * 驱动能力声明 —— 网盘/协议的能力差异很大（比如 S3 没有原生的移动、WebDAV 没有原生复制），
 * 用一张能力表统一描述，业务层据此决定「这个操作能不能做」，
 * 而不是在每个驱动里写一堆 if，也不用让业务层去 instanceof 判断驱动类型。
 */
export interface DriverCaps {
    /** 读目录 */
    list: boolean;
    /** 读文件内容（支持 range） */
    read: boolean;
    /** 写文件（流式，不落盘） */
    write: boolean;
    /** 删除 */
    remove: boolean;
    /** 新建目录 */
    mkdir: boolean;
    /** 移动 / 重命名 */
    move: boolean;
    /** 复制（无原生复制的驱动可用 读+写 兜底，见 FileDriver.copy 默认实现） */
    copy: boolean;
    /** 能否拿到直链（拿到就让浏览器直连网盘，不消耗服务器带宽） */
    direct_url: boolean;
    /** 能否查询容量 */
    quota: boolean;
    /** 压缩 / 解压（网盘一律不支持，只能服务器中转，故统一声明为 false） */
    compress: boolean;
    /** 回收站（网盘无此概念） */
    recycle: boolean;
    /** 分享（只有网盘自家有分享，无法统一抽象） */
    share: boolean;
}

/** 挂载驱动类型的枚举值 */
export enum MountDriverType {
    local = "local",
    webdav = "webdav",
    sftp = "sftp",
    ftp = "ftp",
    smb = "smb",
    s3 = "s3",
    baidu = "baidu",
    // 通过内网穿透客户端访问对端 FileCat，用它的 HTTP 接口做文件操作
    tcp_proxy = "tcp_proxy",
    // Everything HTTP Server：搜索引擎 + 静态文件服务，本身不提供任何写操作
    everything = "everything",
}

/**
 * 统一的文件驱动接口。
 * 本地磁盘和各类网盘都实现它，业务层只依赖这个接口，
 * 从而做到「挂载目录和本地目录走同一套代码路径」。
 *
 * 约定：
 *  - path 一律是「挂载点内部的相对路径」，以 / 开头，驱动内部自行拼接各自的根；
 *    这样业务层不需要关心各网盘根目录的差异。
 *  - 所有返回的 FileItemData.path 也是「挂载点内相对路径」，
 *    由上层负责拼上挂载点前缀还给前端。
 */
export interface FileDriver {
    /** 驱动类型 */
    readonly type: MountDriverType;
    /** 能力声明 */
    readonly caps: DriverCaps;
    /** 展示用的驱动名 */
    readonly display_name: string;

    /** 列目录（返回该目录下直接子项，不递归） */
    list(dir: string): Promise<FileItemData[]>;

    /** 文件/目录信息；不存在返回 null */
    stat(path: string): Promise<FileItemData | null>;

    /** 读文件，range 为 [start, end]（闭区间，end 可省略表示到末尾） */
    read(path: string, range?: [number, number]): Promise<Readable>;

    /** 写文件（流式转发，不落服务器磁盘） */
    write(path: string, data: Readable, size?: number): Promise<void>;

    /** 删除文件或目录 */
    remove(path: string): Promise<void>;

    /** 新建目录 */
    mkdir(path: string): Promise<void>;

    /** 移动 / 重命名 */
    move(from: string, to: string): Promise<void>;

    /** 复制；无原生复制的驱动走「读 + 写」兜底 */
    copy(from: string, to: string): Promise<void>;

    /** 获取直链，拿不到返回 null（调用方回退到服务器中转） */
    getDirectUrl(path: string): Promise<string | null>;

    /** 查询容量，不支持返回 null */
    quota(): Promise<{used: number; total: number} | null>;

    /**
     * 可选：本驱动支持哪些深度搜索模式。
     * 本地空壳的网盘只能在服务端检索，能做的模式有限（如百度只有文件名）。
     * 未实现表示走本地扫描，全部模式都可用。
     */
    readonly deep_search_types?: file_deep_search_type[];

    /** 可选：取远端真实根目录绝对路径（需要连接的驱动内部自行确保连接已建立） */
    get_remote_root?(): Promise<string>;

    /**
     * 可选：按文件名递归搜索（挂载点内）。
     * 只有支持服务端搜索的驱动才实现（如百度网盘），
     * 未实现表示该挂载不能用深度搜索。
     *
     * dir 为挂载点内相对路径，keyword 为文件名关键词，
     * 返回项的 path 也是挂载点内相对路径。
     */
    search?(dir: string, keyword: string): Promise<FileItemData[]>;

    /**
     * 可选：把 git 接口调用转给本驱动的后端执行。
     * 只有「对端就是另一个 FileCat」的驱动才实现（内网穿透），
     * inner 是挂载点内的相对路径，route 是 git 接口名（如 status、log），
     * 返回对端接口的完整响应（{code, message, data}）。
     *
     * 未实现表示该挂载不能执行 git；返回 null 表示「本机执行」。
     */
    git_request?(inner: string, route: string, body: any): Promise<any>;

    /**
     * 可选：把 AI 聊天的接口调用转给本驱动的后端执行。
     * AI 接口参数里没有目录路径，由前端把当前挂载的绝对路径放进 mount_path 头，
     * 中间件据此找到挂载后调到这里。route 是接口名（如 session、audio/speech）。
     *
     * 未实现表示该挂载不转发 AI 请求，按本机处理。
     */
    ai_request?(route: string, method: string, body: any, base_path?: string, dir_path?: string): Promise<{content_type: string; session_id: string; body: Buffer}>;

    /**
     * 可选：把挂载点内的相对路径还原成本机 git 能直接用的真实目录。
     * 只有本地目录挂载能给出（见 local_driver），其余返回 null。
     */
    local_real_path?(inner: string): string | null;

    /**
     * 可选：在远端启动一条命令并返回会话通道（exec 通道，无 PTY）。
     * 命令的生命周期由调用方通过通道控制，不随一次请求结束而终止。
     * local_token 是本机登录 token，filecat 挂载要靠它走 FilecatProxy 的 ws 穿透转发。
     * 只有「远端本身就是一台可登录主机」的驱动才实现（目前是 SFTP 和 filecat 挂载）。
     */
    open_command?(command: string, cwd: string, local_token: string): Promise<MountCommand>;

    /**
     * 可选：在远端开一个交互式 shell。
     * 只有「远端本身就是一台可登录的主机」的驱动才实现（目前是 SFTP）；
     * 未实现表示该挂载不能开终端。
     */
    open_shell?(inner: string, rows: number, cols: number): Promise<MountShell>;
}

/**
 * 驱动提供的远端命令会话通道。
 *
 * 与 MountShell 的区别：exec 通道（不申请 PTY），stdout/stderr 分开，
 * 适合跑一次性命令和 tail -f 这类持续输出但不需要交互的程序。
 */
export interface MountCommand {
    /** 命令结束时回调（只回调一次），code 拿不到时为 -1 */
    on_exit(run: (code: number) => void): void;
    /** 收到输出时回调，已区分 stdout / stderr */
    on_output(run: (chunk: {stdout?: string; stderr?: string}) => void): void;
    /** 写入 stdin */
    write(input: string): void;
    /** 终止命令 */
    kill(): void;
}

/**
 * 驱动提供的远端交互式 shell，语义对齐 pty：
 *  - on_data 收到的是远端原始终端字节，直接写给前端 xterm
 *  - write 写的是前端键入的原始按键
 */
export interface MountShell {
    /** 注册输出回调 */
    on_data(cb: (data: string) => void): void;
    /** 写入用户输入 */
    write(data: string): void;
    /** 终端尺寸变化 */
    set_window(rows: number, cols: number): void;
    /** 关闭会话（只关这一条 shell，不断开驱动的底层连接） */
    close(): void;
}

/**
 * 操作不被驱动支持时抛的统一错误。
 * 后端捕获后原样把 message 返回给前端，前端不用专门适配。
 */
export class DriverNotSupportError extends Error {
    constructor(driver_name: string, action: string) {
        super(`当前挂载（${driver_name}）不支持「${action}」操作`);
        this.name = "DriverNotSupportError";
    }
}

/**
 * 校验某个能力，不支持直接抛错。
 * 各驱动在每个方法开头调用，避免写重复的 if。
 */
export function require_cap(
    driver: {type: MountDriverType; display_name: string; caps: DriverCaps},
    cap: keyof DriverCaps,
    action_name: string
): void {
    if (!driver.caps[cap]) {
        throw new DriverNotSupportError(driver.display_name, action_name);
    }
}
