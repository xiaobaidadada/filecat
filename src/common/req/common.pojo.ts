import {running_type} from "./file.req";

export interface NavIndexItem {
    name: string;
    url: string;
    index?: number
}


export interface tree_item<T = any> {
    name: string;
    children?: tree_item<T>[];
    extra_data?: T; // 额外的字段数据
    code?: number;
}

export type tree_list = tree_item[];

export type workflow_realtime_tree_list = tree_item<{
    running_type?: running_type;
}>[];

// 逻辑卷
export class lv_item {
    name: string;
    size: string; // 格式化展示大小
}

// 物理卷
export class pv_item {
    name: string;
    size: string; // 格式化展示大小
    free_size: string; // 可使用大小
}

// 卷组
export class vg_item {
    name: string;
    pv_cout: any; // 拥有的pv数量
    lv_count: any; // 拥有的逻辑卷数量
    size: string; // 格式化展示大小
    free_size: string; // 可使用大小
    lv_list: lv_item[] = [];
    pv_list: pv_item[] = [];
}

export interface env_item {
    path: string;
    note: string;
    open: boolean;
}

export class tcp_proxy_server_config {
    open: boolean;
    key?: string; // 废弃
    option_keys?: string[]
    port?: number;
}

export class tcp_proxy_client_item {
    proxy_host: string;
    proxy_port: number;
    note?: string;
    server_port: number;
    open: boolean;
}

export class tcp_proxy_bridge_fig_item {
    id?: string;

    server_port: number;
    server_client_num_id: number;
    server_client_name?: string;

    note?: string;
    open: boolean;

    client_num_id: number;
    client_proxy_port: number; // 作为客户端 请求的端口
    client_proxy_host: string; // 作为客户端要建立连接的ip
    client_name?: string;

}

/** 同步目标：一条任务可以配多个目标（客户端 + 目录 + 是否全量） */
export class tcp_proxy_sync_target {
    client_num_id: number;
    client_name?: string;
    dir: string;
    /** 该目标上线时是否递归全量同步一遍 */
    full_sync?: boolean;
}

export class tcp_proxy_sync_task_item {
    id?: string;

    source_client_num_id: number;
    source_client_name?: string;
    source_dir: string;

    /** 多目标同步配置 */
    targets?: tcp_proxy_sync_target[];

    /** 以下为旧单目标字段，保留兼容但不再使用 */
    target_client_num_id: number;
    target_client_name?: string;
    target_dir: string;

    open: boolean;
    note?: string;

    ignore_list?: string[] = [];
    ignore_text?: string

    delete_missing?: boolean = true;

    /** 旧字段：双向同步已移除 */
    two_way_sync?: boolean;

    running_num?: number; // 正在进行同步的文件数量

    /** 旧字段：全量同步已下沉到每个 target */
    full_sync?: boolean;
}

export const fault_ignore_text = `
node_modules
.venv
.gradle
.cache
vendor
`


export class tcp_proxy_server_client {
    // 服务器状态与配置
    index?: number;
    note?: string;

    // 客户端需要的配置
    proxy_fig_list: tcp_proxy_client_item[] = []
    // 客户端原本信息
    // client_id:string;
    client_num_id: number;
    client_name: string;

    status: boolean;
    client_remote_address?: string;
    online_start_time?: number;
    offline_time?: number;

    // 开启目标filecat的访问
    open_filecat?: boolean;
    // 访问filecat的时候使用本地前端
    filecat_use_local_page?: boolean;
    // 可以用 127.0.0.1:5567 的格式形式指定需要代理的地址
    filecat_proxy_host_port?: string;
}


export class tcp_proxy_client_fig {
    client_name: string;
    // client_id?:string;
    client_num_id?: number;
    open: boolean = false;

    serverIp: string;
    serverPort: number;
    key: string = "";

    note?: string;

    //  展示用的
    status?: boolean;

    is_new?: boolean;
    index?: number;

}

export class tcp_proxy_client_all_fig {
    list: tcp_proxy_client_fig[];
}

export interface server_client_proxy {
    server_port: number;
    client_name: string;
    proxy_host: string;
    proxy_port: number;

    server_port_note?: string;
    open_success: boolean // 服务器是否开启成功
}

export interface workflow_setting_item {
    file_path: string;
    cron_str?: string; // cron定时器表达式 秒 分 时 日 月 星期
    sys_power_on?: boolean; // 开机就启动
    note?: string;
    user_id: string
    open: boolean
}

export interface browser_file_pojo {

    fullPath: string;
    isDir: boolean;
    name: string;
    size: number
}


// 6MB
export const max_req_size = 6250000

export interface sys_env_pojo {
    web_site_title: string,
    show_login_user_info: boolean,
    // 隐藏左下角的版本信息
    hide_version?: boolean,
    http_proxy?: string
    // 网站 logo：http(s):// 开头视为远程 URL，其它视为服务器本地文件路径；为空使用内置默认 logo
    logo?: string
    // 网页代理（WebVPN）目标访问白名单。
    // 每项可为 CIDR 网段（192.168.1.0/24）、精确 IP（192.168.1.1）或精确域名（router.local）。
    // 未配置时：普通公网地址仍可访问，私网/环回/链路本地/元数据等受限地址一律禁止。
    browser_proxy_allow?: string[]
    // 网页代理端口模式使用的端口范围 [起始, 结束]（在范围内自动分配空闲端口）
    browser_proxy_port_start?: number
    browser_proxy_port_end?: number
    // 环境控制（yaml 风格的通用配置文本）
    // 前端直接编辑并保存这份原始文本
    control_env_str?: string
    // control_env_str 解析后的结果，由后端在保存时填充，供运行时判断使用
    control_env?: control_env_pojo
}

// 域名转发规则（类似 nginx 的 server 段）
// host：必填，匹配的主机名（不含端口），大小写不敏感；支持 *.example.com 通配一级子域
// path：可选，路径前缀，命中后把请求转发到目标服务
// target：目标地址，如 http://127.0.0.1:3000；与 root 二选一
// root：静态目录配置，与 target 二选一
export interface control_env_proxy_root {
    // 静态目录绝对路径，命中后把该目录作为 web 根
    path: string
    // 访问目录时默认返回的文件名，默认 index.html
    index_file_name?: string
    // 找不到文件时回退到 index.html，供前端路由的单页应用使用
    spa?: boolean
    // 找不到文件时返回的文件（相对 path 的路径或绝对路径），与 fallback_status 二选一
    fallback?: string
    // 找不到文件时直接返回的状态码，如 404；与 fallback 二选一
    fallback_status?: number
}

// rewrite：可选，纯前缀替换，如 path 为 /v1、rewrite 为 /api，则 /v1/user 转到 /api/user；
//          不填则剥掉 path 前缀
// proxy_url：可选，转发 HTTP 请求时使用的代理地址（http:// 或 https://，如 http://127.0.0.1:7890）；
//            仅对 target 转发生效，配了 root 的本地静态目录不走代理
// websocket：是否支持 websocket 升级转发
export interface control_env_proxy_rule {
    host: string
    path?: string
    target?: string
    root?: control_env_proxy_root
    rewrite?: string
    proxy_url?: string
    websocket?: boolean
    // 把请求路径当作完整的转发目标 URL，用于 gh-proxy 这类反代。
    // 开启后 target 不参与转发，目标地址完全由路径决定，且必须在 allow_targets 白名单内。
    target_from_path?: boolean
    // target_from_path 模式下的目标白名单。每项匹配目标 URL 的 host（可带端口），
    // 支持 * 通配前缀，如 *.github.com。
    // 不配置表示放行任何目标
    allow_targets?: string[]
}

// HTTPS 证书条目，语义同 nginx 的 ssl_certificate / ssl_certificate_key。
// cert / key 既可以填证书文件路径，也可以直接填 PEM 内容。
// server_name 精确匹配 SNI 域名；留空表示作为默认证书。
export interface control_env_https_cert {
    server_name?: string
    cert: string
    key: string
}

// HTTPS 监听配置。
// 只监听一个端口，按 SNI 的域名选择不同证书，
// 等价于 nginx 里一个 listen 下配多个 server_name + 各自证书。
// default_cert / default_key 为 SNI 未命中或客户端不支持 SNI 时使用的兜底证书。
export interface control_env_https {
    open?: boolean
    default_cert?: string
    default_key?: string
    cert_list?: control_env_https_cert[]
}

// 环境控制配置（yaml 语法）。
// 目前支持：
//   allowed_hosts        —— 只允许匹配的 Host 访问
//   forbid_hosts         —— 拒绝匹配的 Host 访问
//   allowed_private_host —— 放行私网 IP 直连
//   proxy_rules          —— 按域名转发 HTTP 请求
//   https                —— HTTPS 监听与按域名选择证书
// allowed_hosts / forbid_hosts 的每一项为正则表达式（完整匹配），Host 只取主机名（不含端口）。
export interface control_env_pojo {
    // filecat 系统自身发出的 HTTP 请求使用的代理地址，留空则回退到历史配置和环境变量
    http_proxy?: string
    // 额外的本地 yaml 配置清单，逐个读取后按规则合并到本对象
    local_setting_paths?: string[]
    allowed_hosts?: string[]
    forbid_hosts?: string[]
    allowed_private_host?: boolean
    proxy_rules?: control_env_proxy_rule[]
    https?: control_env_https
}

// Default control env value, defined only here and shared by frontend and backend.
export const CONTROL_ENV_DEFAULT: control_env_pojo = {}

// Default yaml text for control env (empty or commented out means disabled).
export const CONTROL_ENV_STR_DEFAULT: string =
`# Proxy used for outgoing HTTP requests made by filecat itself (update check, DDNS, command download, ...)
# Leave it empty to fall back to the http_proxy / https_proxy environment variables.
# http_proxy: 'http://127.0.0.1:7890'

# Extra local yaml config files (absolute paths), merged into this config one by one.
# Only top level keys are merged: scalars are overwritten, objects are merged key by key, arrays are appended.
# local_setting_paths:
#   - '/etc/filecat/extra.yaml'

# Host access control (regular expression, full match, port excluded).
# allowed_hosts:
#   - '^localhost$'
#   - '^127\\.0\\.0\\.1$'
# forbid_hosts:
#   - '^evil\\.com$'

# Allow direct access from private network IPs, so intranet hosts need no whitelist entry.
allowed_private_host: false

# Forward HTTP requests by domain, similar to nginx.
# proxy_rules:
#   - host: 'app.example.com'
#     target: 'http://127.0.0.1:3000'
#     websocket: true
#   - host: 'api.example.com'
#     path: '/v1'
#     target: 'http://127.0.0.1:8080'
#   # Wildcard for one subdomain level: a.example.com matches, example.com and a.b.example.com do not.
#   - host: '*.example.com'
#     target: 'http://127.0.0.1:4000'
#   # Path prefix rewrite: /v1/user -> /api/user. Without rewrite the path prefix is stripped.
#   - host: 'rw.example.com'
#     path: '/v1'
#     rewrite: '/api'
#     target: 'http://127.0.0.1:8080'
#   # Send the request through the given HTTP proxy (http:// or https://). Both HTTP and WebSocket go through it.
#   # Only applies to target, rules with root serve local files and never use the proxy.
#   - host: 'via-proxy.example.com'
#     target: 'https://api.example.com'
#     proxy_url: 'http://127.0.0.1:7890'
#   # Path as target: the whole request path is the target URL, handy for reverse proxies like gh-proxy.
#   # A request to /https://github.com/a/b.git is forwarded to https://github.com/a/b.git
#   # allow_targets is optional. It supports exact domains and *.domain wildcards.
#   # Omit it to allow any target; an empty list blocks every target.
#   - host: 'gh-proxy.example.com'
#     target_from_path: true
#     allow_targets:
#       - 'github.com'
#       - '*.githubusercontent.com'
#   # Serve a local directory as web root, mutually exclusive with target.
#   - host: 'static.example.com'
#     root:
#       path: '/var/www/site'
#   # Single page application: fall back to index.html when the file is missing.
#   - host: 'docs.example.com'
#     root:
#       path: '/var/www/docs'
#       spa: true
#   # Custom default index file name (index.html by default), returned when accessing a directory.
#   - host: 'home.example.com'
#     root:
#       path: '/var/www/site'
#       index_file_name: 'home.html'
#   # Return the given static file when the request file is missing (relative to root.path or absolute).
#   - host: 'err.example.com'
#     root:
#       path: '/var/www/site'
#       fallback: '404.html'
#   # Return a status code directly when the file is missing.
#   - host: 'api-doc.example.com'
#     root:
#       path: '/var/www/doc'
#       fallback_status: 404

# Load HTTPS certificates by domain, similar to nginx ssl_certificate.
# cert and key accept either a file path or PEM content pasted inline.
# server_name in cert_list matches the SNI domain exactly. Requests without SNI or without a match use the default pair.
# https:
#   open: false
#   default_cert: '/etc/ssl/a/fullchain.pem'
#   default_key: '/etc/ssl/a/privkey.pem'
#   cert_list:
#     - server_name: 'a.example.com'
#       cert: '/etc/ssl/a/fullchain.pem'
#       key: '/etc/ssl/a/privkey.pem'
#     - server_name: 'b.example.com'
#       cert: '/etc/ssl/b/fullchain.pem'
#       key: '/etc/ssl/b/privkey.pem'
`

// md 编辑器全局设置（所有用户共用，由管理员在设置页调整）
// 尺寸类字段存成「数值+单位」的 CSS 字符串，单位由用户自己选（px/%/rem/em/vw），
// 例如 "1400px"、"80%"、"40rem"。直接塞进 CSS 变量用，不做二次换算。
export interface md_editor_setting_pojo {
    // 正文最大宽度
    content_max_width: string
    // 正文左右内边距
    content_padding: string
    // 正文字号
    font_size: string
    // 行高（无单位倍数，如 "1.8"）
    line_height: string
    // 当前启用的主题 id，空字符串表示不使用主题（走编辑器自带外观）
    theme: string
}

// md 编辑器设置的默认值 —— 唯一定义处，前后端都从这里取，禁止各写一份。
// 后端用它给缺失字段兜底，前端的初值、placeholder、恢复默认按钮也都用它。
export const MD_EDITOR_SETTING_DEFAULT: md_editor_setting_pojo = {
    // 用百分比：跟随编辑区宽度自适应，窄屏不会有横向滚动，宽屏也不会撑太开
    content_max_width: "70%",
    // 边距也用百分比，随宽度缩放，避免窄屏上留白占比过大
    content_padding: "4%",
    font_size: "16px",
    line_height: "1.8",
    // 默认不启用主题：空字符串保持编辑器原本外观，也不会去请求主题内容
    theme: "",
};

// md 编辑器主题。
// 主题就是一个 css 文件（<主题名>.css），列表接口只返回主题名，不返回 css 正文。
export interface md_theme_item {
    id: string;      // 主题名，同时是主题目录下 css 文件名（不含扩展名）
}

// 电子书阅读器全局设置。存在 data.json 的 ebook_setting_key，不是数据库表。
export interface ebook_setting_pojo {
    // 是否开启阅读进度
    progress_open: boolean
    // 每个用户最多保存多少本图书的进度
    max_book_num: number
    // 进度记录用绝对路径还是用文件名
    progress_key_type: ebook_progress_key_type
}

export enum ebook_progress_key_type {
    path = 'path',   // 记录绝对路径
    name = 'name',   // 只记录文件名
}

export const EBOOK_SETTING_DEFAULT: ebook_setting_pojo = {
    progress_open: false,
    max_book_num: 1000,
    progress_key_type: ebook_progress_key_type.path,
};
