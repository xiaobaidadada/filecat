export enum TokenTimeMode {
    close,
    length,//指定长度
    forver // 永不过期
}

/**
 * 登录会话模式（三选一，互斥）
 * 默认 independent：每次登录都是全新的 token，多设备互不影响。
 */
export enum TokenSessionMode {
    independent, // 独立 token：每次登录都签发新 token，旧 token 继续有效
    reuse,       // 复用 token：该用户已有有效 token 时直接返回它，不再新建
    single       // 单会话：签发新 token 并踢掉该用户此前的所有 token
}

export class TokenSettingReq {
    mode: TokenTimeMode;
    length: number; // 秒
    persist?: boolean; // 是否持久化到磁盘（服务重启后还能用）
    session_mode?: TokenSessionMode; // 登录会话模式，不传按 independent 处理
    login_max_fail?: number; // 账号密码错误最大次数，0 表示不限制
    login_lock_minutes?: number; // 超过最大次数后锁定多少分钟
}

export class FileSettingItem {
    path: string;
    default: boolean = false;
    note: string;
    index: number;
    // 子目录：只有两层，子项不带 default
    children?: FileSettingItem[];
    // 相对父目录的路径，由后端在读取时补全，前端用于跳转
    rel?: string;
}

export class QuickCmdItem {
    cmd: string;
    note: string;
    index?: number;
    father_index?: number;
}

export class FileQuickCmdItem {
    file_suffix: string;
    cmd: string;
    note: string;
    params: string;
}

// 挂载标识色预设（个人保存，可自定义颜色与备注）
export class MountColorItem {
    color: string; // 色值，如 #4a9eff
    note?: string; // 备注，鼠标悬停时显示
}

// SQL 查询预设项
export class SqlPresetItem {
    index?: number; // 序号
    note: string; // 备注
    sql: string; // SQL 代码
    env?: string; // env 替换参数：设置了它，在查询页选择该预设时会显示替换输入框，用输入值替换 SQL 中的该占位符
}

export enum SysSoftware {
    ffmpeg = "ffmpeg",
    smartmontools = "smartctl",
    ufw = "ufw",      // 防火墙 ufw
    // ntfs_3g = "ntfs-3g"
}

export class SysSoftwareItem {
    id: SysSoftware;
    installed: boolean; // 是否安装
    active?:boolean;
    path?: string; // 如果没有在path环境变量内可以使用这个
}

export class systemdPojo {
    name: string;
    load_state: string; // 装载状态
    active_state: string; // 激活状态
    unit_state: string; // 存活状态
    comm: string; // 执行命令
    user: string; // 所属用户
    isSys: boolean; // 是系统创建的(或者加入到filecat监管的)
}

// 系统设置类型
export const enum sys_setting_type {
    auth,
    cmd,
    cyc, // 垃圾站
    sys_env= 3,
    private_sys_env,
    auto_upgrade = 6,
}

export interface dir_upload_max_num_item {
    path: string,
    user_upload_num?: number, // 单个用户最大并发数量
    sys_upload_num?: number, // 系统最大并发数量

    open_ws_file?: boolean, // 开启用ws处理大文件 也就是断点传输 和分块
    ws_file_standard_size?: number, // 大文件判断的标准大小
    ws_file_parallel_num?: number, // 并发的ws数量
    ws_file_block_mb_size?: number, // 文件的块大小 用 Mb做单位

    index?: number,
    note?: string,
}
