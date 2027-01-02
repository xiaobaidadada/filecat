import {FileQuickCmdItem, FileSettingItem, MountColorItem, QuickCmdItem, SqlPresetItem, SysSoftware, SysSoftwareItem} from "./setting.req";
import {ebook_setting_pojo} from "./common.pojo";
import {path_join} from "pty-shell/dist/path_util";

export class UserLogin {
    username: string;
    password: string;
    confirm_password?: string; // 只用于修改密码的时候 二次确认
    hash_password?: string; // hash 过后的
    user_id?: string; // 只有登录用
}


export enum SysEnum {
    win,
    linux,
    mac,
    unknown = 3
}

export type UserLanguage = "zh-CH"|"en"|"sys";

export class UserBaseInfo {
    language: string; // 废弃字段
    sys: SysEnum; // 系统
    sysSoftWare: { [key in SysSoftware]: SysSoftwareItem } | {};
    runing_time_length: any; // 系统运行的时间
    user_data: SafeUserData; // 用户数据（后端返回时已脱敏，逐个字段组装，不含密码字段）
    dir_user_upload_max_num: { path: string, user_upload_num?: number, sys_upload_num?: number }[];
    // watch:boolean
    latest_version?:string;
    sys_ai_is_open:boolean;

    process_env_run_env:string | "exe"|"npm"

    sys_env:{ web_site_title: string, show_login_user_info:boolean, logo?: string, hide_version?: boolean}
    // 解析后的网站 logo 可访问地址（http 远程地址或后端 logo 接口地址），为空表示使用内置默认 logo
    logo_url?: string

    // 电子书阅读器全局设置，前端打开阅读器时判断是否记录进度
    ebook_setting: ebook_setting_pojo

    // 复制/剪切剪贴板，内存态不落盘，存文件系统绝对路径
    file_clipboard?: file_clipboard_pojo

    public static get_now_dir(user_base_info:UserBaseInfo) {
        let path = user_base_info.user_data.cwd
        if(user_base_info.user_data.folder_item_now && user_base_info.user_data.folder_items?.length) {
            path =user_base_info.user_data.folder_items[user_base_info.user_data.folder_item_now-1].path
        }
        return path;
    }

}



export enum UserAuth {
    sys_process_close = 1,
    docker_container_update = 2,
    docker_images_delete = 3,
    systemd = 4,
    vir_net = 5, // 和虚拟网络有关系的所有功能
    token_update = 6, // token 过期时间
    code_auth = 7, // 自定义 auth 废弃
    code_resource = 8, // 已废弃：自定义资源路由移除
    code_api = 9, // 已废弃：自定义 api 路由移除
    update_password = 10, // 修改密码
    net_site_tag_update = 11, // 网址收藏修改 废弃
    // ssh_proxy_tag_update = 12, 已废弃：ssh 代理功能移除，值保留不复用
    http_proxy_tag_update = 13, // http 代理标签修改
    browser_proxy_tag_update = 14, // 浏览器代理标签修改
    rdp_proxy_tag_update = 15, // rdp 代理标签修改
    wol_proxy_tag_update = 16, // 网络唤醒代理标签修改
    rtsp_proxy_tag_update = 17, // rtsp 播放器代理标签修改
    sys_disk_mount = 18, // 系统磁盘挂载操作
    ddns = 19, // 所有和ddns有关的功能
    crypto_ssh_file = 20, // 非对称密钥保存到文件
    outside_software_path = 21, // 外部软件路径
    user_manage = 22, // 用户管理
    filecat_file_delete_cut_rename = 23, // 非命令的filecat文件删除功能 剪切 重命名
    // filecat_file_cut = 24, // 废弃
    // filecat_file_rename = 25,  // 废弃
    filecat_file_context_update_upload_created_copy_decompression = 26,// 文件创建 文件内容更新 上传 复制 解压缩
    filecat_file_context_update = 27, // 仅仅是内容更新 这个和上一个有一个可以，就可以更新
    shell_cmd_check = 28, // cmd shell 命令 检测是否能运行
    role_manage = 29, //角色管理
    env_path_update = 30,  // 环境路径管理
    pty_cmd_update = 31, // pty cmd 环境更新
    sys_protection_dir = 32,// 系统保护路径  所有用户都有的
    recycle_file_save = 33, // 文件垃圾回收
    // ssh_proxy = 34, // ssh 代理功能
    http_proxy = 35, // http 代理功能
    browser_proxy = 36, // 浏览器代理功能
    rdp_proxy = 37, // rdp 代理功能
    wol_proxy = 38, // 网络唤醒功能
    rtsp_proxy = 39, // rtsp 功能
    workflow_exe = 40, // workflow 执行 功能
    workflow_exe_user= 41, // 能被设置执行的 workflow
    // workflow_job,// low 用户
    // workflow_api, // 已废弃：workflow 触发路由移除
    dir_upload_max_num = 43, // 目录上传数量限制
    http_proxy_download_cancel, // 关闭下载
    // customer_api_pre_key, // 自定义api前缀修改 todo 放弃了 下次用 46开始
    sys_env_setting_key, // 全局变量设置 通用设置
    nav_net_tag   , // 网址导航页面
    all_sys = 47, // 系统页面
    shell_cmd_filecat_restart, // shell 重启命令
    ai_agent_setting, // ai 模型设置
    ai_agent_page= 50, // ai 聊天页面
    share_file , // 文件分享功能
    sys_env_page, //  系统页面
    auth_router_page= 53, // 已废弃：自定义路由页面移除
    firewall = 89, // 防火墙管理（页面可见 + 全部接口）
    shell_cmd_filecat_upgrade , // 升级命令
    shell_cmd_filecat_kill_self= 55, //
    ai_chat_cmd,
    private_sys_env, //个性化设置 语言 属性
    tcp_proxy = 85, // 内网穿透
    sys_setting_page, // 系统设置页面
    // https_file,
    port_scan, // TCP端口扫描
    ai_model_switch = 91, // 允许切换 AI 模型（AI 聊天主页的模型选择）
    md_editor_setting = 92, // md 编辑器全局设置（正文宽度/字号等）的修改
    file_mount = 93, // 目录挂载（把本地目录挂载到网盘/远程协议，含管理挂载与百度网盘授权）
    md_theme = 94, // md 编辑器主题的新建/修改/删除
    browser_proxy_edit = 95, // 浏览器代理目标的编辑权限（新增/修改/删除代理目标）
    file_server = 96, // 文件服务（把本地目录以 SMB/WebDAV/SFTP 对外提供）
    git_use = 97, // Git 管理（GitStudio 页面与全部 git 接口）
    mount_ssh_shell = 98, // 挂载目录终端（在 SSH 挂载目录下打开交互式 shell）
}


export enum FileListShowTypeEnum {
    block = "",
    list = "list",
    gallery = "gallery",
}

export const fileTypes = Object.values(FileListShowTypeEnum);

export enum DirListShowTypeEmum {
    defualt = "defualt", // 操作系统默认的 ； NTFS  默认按字母顺序存储目录项 Ext4、APFS、XFS 等 返回的文件顺序是 文件系统的原始存储顺序（不保证按字母顺序）
    time_minx_max = "time_minx_max", // 时间从小到大排序
    time_max_min = "time_max_min",
    size_min_max = "size_min_max", // 从小到大
    size_max_min = "size_max_min", // 从大到小排序
    name = "name", // 按字母顺序排序
    comprehensive = "comprehensive" // 综合排序：最近修改、超大文件、隐藏文件、常见工程文件依次靠前，最后按名称
}

export enum FileListPaginationModeEmum {
    all = "all", // 全部加载（默认）
    pagination = "pagination" // 分页滚动加载
}

export type themes = "light" | "dark" | "colorful" | "colorful-dark" | (string & {}) | "" | undefined;


// 静态的 fallback 主题列表
export const themes_list = [
    {title:"light",value:"light"},
    {title:"dark",value:"dark"},
    {title:"colorful",value:"colorful"},
    {title:"colorful dark",value:"colorful-dark"}
];

/** 内置主题里哪些属于暗色，用于代码高亮等需要跟随明暗的配色 */
const dark_theme_values = new Set(["dark", "colorful-dark"]);

/**
 * 主题是否是暗色。插件主题由用户自己写样式，无法判断明暗，一律按亮色处理。
 */
export function is_dark_theme(theme: string | undefined | null): boolean {
    if (!theme) {
        return false;
    }
    return dark_theme_values.has(theme);
}

export enum user_file_time_show_type {
    current = "current",
    time="time",
}

// 支持自动保存的编辑器
export enum EditorAutoSaveEnum {
    ace = "ace", // 文本编辑器
    md = "md",
    mind = "mind", // 思维导图
    draw = "draw",
    timeline = "timeline",
    image = "image",
    excel = "excel",
    csv = "csv", // CSV 表格
    docx = "docx", // Word 文档
    pptx = "pptx", // 演示文稿
}

// ai 聊天内容区对齐方式
export type ai_chat_content_align = "center" | "left" | "right";

export class UserData extends UserLogin {
    cwd: string; // 目录顶级范围 (role 作用)
    access_dirs: string[] = []; // cwd 是第一个 这里是其它的可访问的 (role 作用)
    not_access_dirs: string[] = []; // 禁止访问的目录 (role 作用)
    only_read_dirs: string[] = []; // 只读的目录
    note: string; // 备注
    id: string; // 用户 id
    language: string; // (role 作用)
    access_cmd: string; // 可以执行的命令 使用 空格区分多个 (role 作用)
    not_access_cmd: string; // 禁止执行的命令
    theme: themes; // 主题

    auth_list: UserAuth[] = [];  // 权限 (role 作用)
    is_root: boolean; // 是否是root账号
    is_admin?:boolean; // 和root同样多的作用同样的权限 只是is_root的账号是不能删除的

    login_lock_ms?: number; // 连续登录失败次数
    login_lock_until?: number; // 锁定截止时间戳，0 或空表示未锁定
    lock_ms?: number; // 返回给前端的剩余锁定毫秒数，不持久化

    folder_items: FileSettingItem[]; // 多个切换文件夹的选项
    folder_item_now: number; // 当前使用的哪个选项 一般是默认的位置
    protection_directory: any[]; // 保护目录
    bind_role_id: string; // 绑定的角色id
    quick_cmd: QuickCmdItem[]; // 多个快捷命令
    file_quick_cmd: FileQuickCmdItem[];

    // 用于角色的
    role_id: string;
    role_name: string;
    role_note: string; // 角色备注

    // 用于额外的属性
    file_list_show_type: FileListShowTypeEnum;
    dir_show_type: DirListShowTypeEmum; // 目录列表样式
    not_pre_show_image:boolean; // 是否预览图片
    file_list_pagination_mode?: FileListPaginationModeEmum; // 文件列表加载模式：全部加载或分页加载
    file_time_show_type?:user_file_time_show_type
    // 文件列表状态信息：为 false 时后端只 readdir 不 stat，列表只显示文件名和类型
    // 这个字段对挂载目录无效，只对本地目录生效
    file_list_stat?: boolean

    file_list_zoom?:number;

    sql_preset_list?: SqlPresetItem[]; // SQL 查询预设列表（个人保存）
    mount_color_list?: MountColorItem[]; // 挂载标识色预设列表（个人保存）
    search_exclude_names?: string[]; // 深度搜索时按名字忽略的项（个人保存）
    md_editor_theme?: string; // md 编辑器主题 id（个人保存；空表示跟随系统设置里的默认主题）
    ai_chat_zoom?: number; // ai 聊天记录内容缩放百分比（个人保存）
    ai_chat_content_max_width?: number; // ai 聊天内容区最大宽度（em，个人保存）
    ai_chat_content_align?: ai_chat_content_align; // ai 聊天内容区对齐方式（个人保存）
    comprehensive_sort?: ComprehensiveSortRule[]; // 综合排序的自定义优先级（个人保存，按数组顺序生效）

    upload_file_ignore?:string
    upload_file_ignore_list?:string[]

    // 编辑器自动保存配置（个人保存）：哪些编辑器开启、间隔几秒
    editor_auto_save?: {
        enable: boolean;
        interval: number;
        editors: EditorAutoSaveEnum[]; // 选中的编辑器
    }

    // 界面字号（个人保存），单位 px
    ace_font_size?: number;

    // 面包屑点击后是否切换到输入框跳转目录（个人保存）
    breadcrumbs_input_jump?: boolean;
}

// 个人隐私保存接口的请求体：字段名 = UserData 上的字段名
export type user_private_attr_req = Partial<Pick<UserData,
    "file_list_show_type" | "dir_show_type" | "not_pre_show_image" | "file_list_pagination_mode" |
    "file_time_show_type" | "file_list_stat" | "file_list_zoom" | "sql_preset_list" | "mount_color_list" |
    "search_exclude_names" | "md_editor_theme" | "ai_chat_zoom" | "ai_chat_content_max_width" | "ai_chat_content_align" | "comprehensive_sort" | "editor_auto_save" |
    "ace_font_size" | "breadcrumbs_input_jump">>;

// 请求字段 -> UserData 字段 的取值映射，取不到就是 undefined，表示本次不更新
export const USER_PRIVATE_ATTR_FIELDS: Record<keyof user_private_attr_req, (body: user_private_attr_req) => any> = {
    file_list_show_type: b => b.file_list_show_type,
    dir_show_type: b => b.dir_show_type,
    not_pre_show_image: b => b.not_pre_show_image,
    file_list_pagination_mode: b => b.file_list_pagination_mode,
    file_time_show_type: b => b.file_time_show_type,
    file_list_stat: b => b.file_list_stat,
    file_list_zoom: b => b.file_list_zoom,
    sql_preset_list: b => b.sql_preset_list,
    mount_color_list: b => b.mount_color_list,
    search_exclude_names: b => b.search_exclude_names,
    md_editor_theme: b => b.md_editor_theme,
    ai_chat_zoom: b => b.ai_chat_zoom,
    ai_chat_content_max_width: b => b.ai_chat_content_max_width,
    ai_chat_content_align: b => b.ai_chat_content_align,
    comprehensive_sort: b => b.comprehensive_sort,
    editor_auto_save: b => b.editor_auto_save,
    ace_font_size: b => b.ace_font_size,
    breadcrumbs_input_jump: b => b.breadcrumbs_input_jump,
};

// 综合排序的一条优先级规则
export interface ComprehensiveSortRule {
    key: ComprehensiveSortKey;
    enable: boolean;
}

// 综合排序可选的规则类型
export enum ComprehensiveSortKey {
    recent = "recent",     // 最近修改（按修改时间从新到旧）
    size_asc = "size_asc",   // 按大小顺序（小在前）
    size_desc = "size_desc", // 按大小逆序（大在前）
    hidden = "hidden",     // 隐藏文件（点开头）
    common = "common",     // 常见工程文件名
    ext = "ext",           // 按后缀归组排序
    file_type = "file_type", // 按文件类型归组排序
}

// 综合排序默认优先级，与内置行为保持一致
export const COMPREHENSIVE_SORT_DEFAULT: ComprehensiveSortRule[] = [
    {key: ComprehensiveSortKey.recent, enable: true},
    {key: ComprehensiveSortKey.size_asc, enable: false},
    {key: ComprehensiveSortKey.size_desc, enable: false},
    {key: ComprehensiveSortKey.hidden, enable: true},
    {key: ComprehensiveSortKey.common, enable: true},
    {key: ComprehensiveSortKey.ext, enable: false},
    {key: ComprehensiveSortKey.file_type, enable: false},
];

// 返回给前端的用户数据（不含密码等敏感字段）
// 用 Omit 从 UserData 里排除密码字段，任何试图把密码塞进去的代码都会在类型检查阶段报错
export type SafeUserData = Omit<UserData, "password" | "hash_password" | "confirm_password">;

/** 复制/剪切剪贴板，存文件系统绝对路径 */
export interface file_clipboard_pojo {
    /** 文件系统绝对路径 */
    path_list: string[];
    /** true=剪切，false=复制 */
    is_cut: boolean;
}
