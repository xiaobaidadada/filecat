
// 数据库 json 文件


export enum file_key {
    data = "data.json",
    systemd = "systemd.json",
    http_tag = "http_tag.json", // 专门用于 http post 功能的
    navindex_key = "navindex_key.json", // 专门用于 网址 导航的
    data_version = "data_version",
    statics_tag = "statics_tag_json", // 统计用的
    // flexsearch_index_db = "flexsearch_index_db.db",
    // flexsearch_name_index_db = "flexsearch_name_index_db.db",
    fts5_rag_db = "fts5_rag_db.db",
    tcp_proxy_server_client = "tcp_proxy_server_client.json",
    ai_setting_data = "ai_setting_data.json" // 和ai相关的设置
}

// 数据目录
export enum data_dir_tem_name {
    tempfile = "tempfile", // 临时文件
    http_tempfile = "http_tempfile", // http 请求的临时文件
    all_user_api_file_dir = "datafile", // 用户的 自定义 api 临时目录 datafile 之前用过了 兼容一下
    sys_file_dir = "sys_file_dir", // 系统目录 和用户的临时分开 不让用户自定义的文件重复了
    http_proxy_server_dir = "http_proxy_server_dir",
    sys_database_dir = "sys_database_dir", // 存放一些数据库
    filecat_upgrade_dir = "filecat_upgrade_dir",
    ai_agent_chat_session_dir = "ai_agent_chat_session_dir",
    md_theme_dir = "md_theme_dir", // md 编辑器主题（一个主题一个 css 文件）
    mount_upload_file_dir = "mount_upload_file_dir", // 挂载上传的落地临时文件，写完即删
}

// todo 现在都是加载到内存 如果对于用户特别多的情况 做持久化选择
// key
export enum data_common_key {
    // 用户相关
    username = "username", // 作废
    password = "password", // 作废
    password_hash = "password_hash", // 作废

    // navindex_remote_ssh_key = "navindex_remote_ssh_key", 已废弃：ssh 代理功能移除
    user_id_name_mapping = "user_id_name_mapping", // 每个用户都有一个唯一 递增数字 id 与 username 做对应关系 name 是key id 是值
    user_id_info_data_mapping = "user_id_info_data_mapping", // 用户基本信息 id _mapping
    user_unique_id_num = "user_unique_id_num", // 全局用户递增用户 id 用数字表示

    role_unique_id_num = "role_unique_id_num",
    sys_all_roles = "sys_all_roles", // 系统上所有的角色

    ddns_http_url_key = "ddns_http_url_key", // IP 获取来源（HTTP 接口）列表
    ddns_list = "ddns_list", // 所有 DDNS 配置（各平台统一一个列表）
    ddns_sync_interval = "ddns_sync_interval", // DDNS 同步间隔（秒）
    navindex_net_key_list = "navindex_net_key_list",
    navindex_wol_key = "navindex_wol_key",
    customer_router_key = "customer_router_key",
    customer_workflow_router_key = "customer_workflow_router_key",
    // customer_api_pre_key = "customer_api_pre_key", // 自定义apikey
    customer_api_router_key = "customer_api_router_key",
    token_setting = "token_setting",
    // files_pre_mulu_key = "files_pre_mulu_key", // 废弃 文件目录
    sys_software = "sys_software",
    // extra_env_path = "extra_env_path",
    protection_directory = "sys_protection_directory", // 系统保护路路径
    dir_upload_max_num = "dir_upload_max_num", // 上传并发数量限制
    navindex_video_key = "navindex_video_tag_key",
    systemd_key = "systemd_key",
    vir_server_data_key = "vir_server_net_data_key",
    vir_client_data_key = "vir_client_net_data_key",
    vir_data_client_hash_key = "vir_data_client_hash_key",
    vir_data_server_hash_key = "vir_data_server_hash_key",
    language = "user_language", // 废弃
    navindex_rdp_key = "navindex_rdp_tag_key",
    // 独立文件部分
    navindex_key = "navindex_key_list",
    http_tag_key = "http_tag_key",
    extra_env_path_list_key = "extra_env_path_list_key", // 额外环境变量 List
    process_env_override_key = "process_env_override_key", // 覆盖进程环境变量的 key=value 文本（重启时加载到 process.env）
    cmd_use_pty_key = "cmd_use_pty_key", // 使用node pty 的变量
    recycle_bin_key = "recycle_bin_key", // 文件回收站目录
    recycle_bin_status = "recycle_bin_status", // 文件回收站 功能是否开启

    guid_key = "guid_key",
    tcp_proxy_key = "tcp_proxy_key",
    sys_env_key = "sys_env_key", // 系统全局变量
    md_editor_setting_key = "md_editor_setting_key", // md 编辑器全局设置（正文宽度/字号等，所有用户共用）
    ebook_setting_key = "ebook_setting_key", // 电子书阅读器全局设置
    http_server_key = "http_server_key",
    proxy_server_code_prefix = "proxy_server_code_prefix",
    ai_agent_model_setting = "ai_agent_model_setting", // ai模型的设置
    ai_agent_global_setting = "ai_agent_global_setting", // ai 全局默认设置（prompt/json参数/额外参数）
    ai_agent_mcp_setting = "ai_agent_mcp_setting", // ai mcp 服务设置
    ai_agent_docs_setting = "ai_agent_docs_setting",
    ai_agent_chat_session_store = "ai_agent_chat_session_store",
    share_file_list_key = "share_file_list_key",
    share_file_list_key_download_statics = "share_file_list_key_download_statics",
    share_file_share_setting = "share_file_share_setting",
    tcp_proxy_server_base = "tcp_proxy_server_base",
    // 服务器的客户端配置
    tcp_proxy_server_client_list = "tcp_proxy_server_client_list",
    tcp_proxy_client_fig = "tcp_proxy_client_fig",
    tcp_proxy_client_all_fig = "tcp_proxy_client_all_fig",
    tcp_proxy_sync_task_list = "tcp_proxy_sync_task_list",
    workflow_setting_item_list = "workflow_setting_item_list",
    server_bridge_config_list = "server_bridge_config_list",
    ai_agent_status = "ai_agent_status",
    ai_system_prompts = "ai_system_prompts",
    // https_tunnel_server_fig = "https_tunnel_server_fig",
    filecat_plugin_list = "filecat_plugin_list", // 插件配置列表
    ai_rebot_setting = "ai_rebot_setting", // 机器人配置
    token_cache = "token_cache", // token 缓存持久化
    auto_upgrade_setting = "auto_upgrade_setting", // 自动升级设置
    ai_long_term_memory_setting = "ai_long_term_memory_setting", // 长期记忆开关设置
    file_mount_list = "file_mount_list", // 文件挂载列表（把本地目录挂载到网盘/远程协议）
    mount_enabled = "mount_enabled", // 挂载功能总开关（关闭时不解析任何挂载，全部按本地目录处理）
    file_server_list = "file_server_list", // 文件服务列表（把本地目录以 SMB/WebDAV/SFTP 协议对外提供）
    mount_credential_list = "mount_credential_list", // 挂载凭据列表（账号/身份信息，可被多个挂载复用）
    mount_baidu_app = "mount_baidu_app", // [已废弃，仅迁移用] 百度网盘开放平台应用配置
    mount_baidu_account = "mount_baidu_account", // [已废弃，仅迁移用] 百度网盘已授权账号列表
    browser_proxy_port_list = "browser_proxy_port_list", // 网页代理端口映射列表（每个代理目标占用一个独立端口）
}


// data_version 数据库 版本
export enum data_version_type {
    undefine = 0,
    filecat_not = 1, // 没有使用版本的阶段
    filecat_1 = 2, // 这个版本会 将navindex_key http_tag_key 独立文件检测独立拷贝出来
    handle_tcp_proxy_server_key = 3,
    tcp_proxy_client_all_fig = 4,
    http_proxy_server_multi_port = 5, // http代理服务器从单端口升级为多端口列表
    remove_sys_level_tag = 6, // 移除系统级别的tag功能
    user_notify_tag_delete = 7, // 已废弃：原「tag 删除提示」功能已移除，保留编号避免后续版本号错位
    ai_setting_data = 8, // ai 相关字段从 data.json 抽离到 ai_setting_data.json
    baidu_credential_merge = 9, // 百度网盘应用配置+授权账号合并为普通凭据
    mount_credential_note = 10, // 挂载/凭据的 name 改名为 note；凭据=应用、账号拆到 accounts；挂载加 account_id
    control_env_yaml = 11, // 环境控制配置 control_env_str 从 env 语法迁移为 yaml 语法
    ai_agent_yaml_env = 12, // ai 供应商额外参数从 ini(dotenv) 迁移为 yaml(yaml_env)，并抽出 command_env
    https_to_control_env = 13, // HTTPS 证书配置合并进 control_env 的 https 段（旧 key 为 https_setting）
    ai_json_params_to_request_param = 14, // AI 请求参数从 json_params(JSON 字符串) 迁移为 yaml_env 里的 request_param 对象
    ai_rebot_uuid = 15, // 机器人配置补 uuid，用于连接与增删改的稳定定位
    theme_colorful = 16, // 内置主题 google/google-dark 改名为 colorful/colorful-dark
}




