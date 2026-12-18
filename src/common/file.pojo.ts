// import {MaterialIcon} from "material-icons";
import {dir_upload_max_num_item} from "./req/setting.req";
import {file_deep_search_type} from "./req/file.req";
import {MaterialIcon} from "material-icons";
import {MountMatch} from "../main/domain/mount/mount.pojo";

export enum FileTypeEnum {
    audio = "audio",
    blob = 'blob',
    database = "database",
    image = "image",
    pdf = 'pdf',
    text = 'text',
    media = 'media',
    invalid_link = 'invalid_link',
    folder = 'folder',
    upload_folder = 'upload_folder',
    studio_file = 'studio_file',
    studio_folder = 'studio_folder',
    directory = 'directory', // 一些目录操作 点击一些目录下的资源
    unknow = "unknow",
    uncompress = "uncompress", // 压缩文件
    md = "md",
    excalidraw = "excalidraw",
    // draw = "draw",
    /** 思维导图文件 */
    mind = "mind",
    /** 时间轴文件 */
    timeline = "timeline",
    /** 表格文件 xlsx */
    excel = "excel",
    /** CSV 表格（纯文本表格，用表格编辑器打开） */
    csv = "csv",
    /** Word 文档 docx */
    docx = "docx",
    /** 演示文稿 pptx */
    pptx = "pptx",
    /** 电子书 epub/mobi/azw3/fb2/cbz */
    ebook = "ebook",
    workflow_act = "act",
    dev = "dev", // linux设备 不是文件或者目录
    url = "url"
}

export interface FileItemData {
    type?: FileTypeEnum,
    name: string,
    mtime?: string | number,
    show_mtime?: string,
    origin_size?: any,
    size?: any, // 数字和字符串
    isLink?: boolean,
    path?: string,
    icon?: MaterialIcon,
    /** 该目录是网盘/远程协议的挂载点（前端据此加特殊样式） */
    mount?: boolean,
    /** 挂载记录 id，用于对该挂载做编辑/取消 */
    mount_id?: string,
    /** 挂载驱动类型 */
    mount_driver?: string,
    /** 挂载标识色 */
    mount_color?: string,
    /** 该挂载是否只读 */
    mount_readonly?: boolean,
    /** 挂载状态检测结果：true 正常 / false 断联；尚未探测时为 undefined */
    mount_status?: boolean,
    /** 该挂载是否开启了状态检测 */
    mount_check_status?: boolean,

    // 分享列表说明被分享过
    share_list?:{note?:string,id:string}[];
}

export interface FileInfoItemData {
    path?: string;
    name?: string;
    total_size?: any;
    left_size?: any;
    used_size?: any;
    fs_type?: string;
    now_absolute_path?: string; // 当前决定路径
    dir_upload_max_num_value?: dir_upload_max_num_item;
    /** 当前目录是网盘/远程协议的挂载点 */
    mount?: boolean;
    /** 挂载驱动类型 */
    mount_driver?: string;
    /** 挂载标识色 */
    mount_color?: string;
}

export interface GetFilePojo {
    files?: FileItemData[],
    folders?: FileItemData[],
    mount_info?:dir_mount_info
}

/**
 * 一次「路径解析」的结果。
 * 命中挂载时 driver 非空，inner_path 是挂载点内相对路径；
 * 未命中时 driver 为 null，real_path 是本地绝对路径。
 */
export interface PathResolution {
    /** 挂载匹配信息；null 表示本地路径 */
    match: MountMatch | null;
    /** 本地绝对路径（本地场景直接用；挂载场景是「挂载点 + 相对路径」拼出来的，仅用于展示/日志） */
    real_path: string;
    /** 挂载点内相对路径；本地场景恒为 "/" */
    inner_path: string;
}

export interface dir_mount_info {
    /** 挂载记录 id，前端据此打开编辑/取消挂载 */
    id: string;
    note: string; // 挂载备注
    driver: string;
    color: string;
    mount_path: string;
    /** start path by dir of mount dir */
    url_path: string;
    // 主动设置是否只读
    readonly: boolean;
    /** 凭据备注（展示用） */
    credential_note: string;
    /** 账号备注（仅百度等一凭据多账号的类型有；展示用，为空时回退账号名） */
    account_note: string;
    /** 转发到对端：该挂载目录下的请求在对端 FileCat 执行 */
    ai_forward_to_remote: boolean;
    /** 转发目标穿透客户端 id；未开启转发或取不到时为 null */
    forward_client_num_id?: number ;
    /** 挂载的起始目录（对端视角），用于把本机 URL 路径换算成对端真实路径 */
    root_dir: string;

    /**
     * 该挂载支持的深度搜索模式。
     * 本地空壳的网盘只支持服务端能做的那些模式（如百度只有 name），
     * 前端据此隐藏不可用的选项；为空表示走本地扫描，全部模式可用。
     */
    deep_search_types?: file_deep_search_type[];
    /** 驱动名（用于终端提示） */
    driver_name: string;
    path_resolution: PathResolution;
}

export class FileVideoFormatTransPojo {
    source_filename: string;
    to_format: string;
    to_filename: string;
    token: string;
}

export enum FileCompressType {
    zip = ".zip", // zip 支持多文件
    tar = ".tar",
    gz = ".gz", // gz 不支持多文件 只支持单文件
    rar = ".rar", // 只解压
    sevenZip = ".7z", // 只支持 单个的解压缩
    tar_gz = ".tar.gz",
}

// 有优先级的 后缀的 选择
export const file_select_list = [
    FileCompressType.sevenZip,
    FileCompressType.zip,
    FileCompressType.tar_gz,
    FileCompressType.gz,
    FileCompressType.rar,
    FileCompressType.tar,
]

export class FileCompressPojo {
    format: FileCompressType;
    token: string;
    tar_dir: string; // 目标目录
    source_file: string; // 源文件
    filePaths: string[];
    tar_filename: string; // 目标压缩文件名字
    compress_level: number | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9; //压缩级别
}

export interface FileTree {
    type: string & "folder" | "file";
    name: string;
    size: number;
    mtime?: number;
    children?: FileTree[];
}

export type FileTreeList = FileTree[];

export class LogViewerPojo {
    path: string;

    position: number = 0; // 文件读取的偏移位置
    line: number = 1000; // 读取一千行
    once_max_size: number = 1024 * 60; // 一次读取最大的字节数 60 KB
    encoding:string;

    back: boolean; // 往回查找

    find_back_enter_index: boolean; // 往前找到最近的行位置

    // 返回用的
    context: string;
    context_list: string[] = []; // 多个数组
    context_start_position_list: number[] = []; // 多个数组 对应的开始位置
    context_position_list: number[] = []; // 多个数组 对应的结束位置
    max_size: number; // 当前文件的最大字节数
    query_text: string;
}

export interface FileInfo {
    /** 文件名称 */
    name: string;

    /** 文件完整路径 */
    path: string;


    /** 可读文件大小（如 1.23 MB） */
    size: number;

    /** 原始文件大小（字节） */
    // sizeBytes: number;

    /** 是否是普通文件 */
    isFile: boolean;

    /** 是否是软链接 */
    isSymbolicLink: boolean;

    /** 创建时间（格式化后的字符串）；网盘等远端挂载拿不到该信息 */
    createdAt?: number;

    /** 最后修改时间 */
    modifiedAt?: number;

    /** 最后访问时间；网盘等远端挂载拿不到该信息 */
    accessedAt?: number;

    /** 文件 mode 原始值；网盘等远端挂载拿不到该信息 */
    mode?: number;

    /** 可读权限字符串 (rwxr-xr-x) */
    // permissions: string;

    /** 文件所有者 id；网盘等远端挂载拿不到该信息 */
    uid?: number

    /** 文件所有者名称；网盘等远端挂载拿不到该信息 */
    uname?: string
}
