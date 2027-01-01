import {base_data_record} from "./data.pojo";


export interface fileReq {
    files: string[]
}

export interface saveTxtReq {
    context: string
    path: string
}

/** 二进制文件保存（xlsx） */
export interface saveBinReq {
    base64: string
}

export interface sqliteQueryReq {
    path: string;
    sql: string;
}

export interface sqliteQueryResult {
    columns: string[];
    rows: Record<string, any>[];
    row_count: number;
}

export interface cutCopyReq {
    files: string[],
    to: string
    /** 冲突策略，不传按 skip 处理：目标已存在就不动它 */
    conflict?: conflict_resolve
    /** 逐文件的冲突策略，键是 files 里的那个相对路径；有则覆盖 conflict */
    per_file_conflict?: Record<string, conflict_resolve>
    /** 前端生成的任务 id，用于把进度和这次请求对应上 */
    task_id?: string
}

/** 剪贴板粘贴，要复制的文件由后端按当前用户的剪贴板取，前端不用传 */
export interface pasteReq {
    /** 直接指定源文件（拖拽用），传了就忽略剪贴板 */
    files?: string[]
    to: string
    conflict?: conflict_resolve
    per_file_conflict?: Record<string, conflict_resolve>
    task_id?: string
}

export interface fileInfoReq {
    name: string,
    newName: string;
    context?: string
}

/** 按类型新建文件的请求，文件内容由后端按 type 生成 */
export interface newFileReq {
    /** 目标文件相对路径，需带扩展名 */
    name: string;
    /** 文件类型，取 new_file_type 的值（即扩展名），空串表示纯空文件 */
    type: string;
    /** .url 类型写入的地址 */
    site_url?: string;
}


/** workflow 输入项的下拉选项（对象形式） */
export interface workflow_pre_input_option {
    name: string;
    value: string | number;
}

export class workflow_pre_input {
    key: string; // 必须有
    description?: string; // 描述显示
    required?: boolean; // 是否必须要有
    default?: any; // 默认值
    // 下拉选项：值类型（显示值即提交值），或对象类型 {name, value}（显示 name，提交 value）
    options?: (string | number | workflow_pre_input_option)[];
}

export enum WorkRunType {
    start, // 开始
    stop // 结束
}

export class WorkflowReq {
    path: string;
    // token 已经可以通用获得了
    run_type: WorkRunType;

    inputs: workflow_pre_input[]; // 输入参数
}


export const workflow_dir_name = ".filecat_work_flows";

export enum running_type {
    not = 0,
    running = 1,
    success = 2,
    fail = 3
}

export interface step_item {
    // 这几个命令只能执行一个
    run: string; // 运行命令
    'use-yml': string; // 运行其它配置文件中的元素
    "run-js"?: string; // 纯执行js代码，可以操作环境变量
    runs?: string[] // 多个cmd命令一起直接被执行

    "catch-js"?: string;
    sleep?: number;

    "with-env": any; // use 使用的环境变量 覆盖对方的环境变量

    message?: string;

    duration?: string; // 运行时长
    code?: number; // 运行的结果 后面的可能都是空 因为没有执行

    use_job_children_list?: job_item[];

    running_type?: running_type;
    if?: string; // 配合 run
    while?: string; // 是否在执行一次

    "out-env"?: string; // run执行后输出的日志保存到这个变量

    "then-log-file"?: string; // 输出一些内容到这个文件
    "then-log"?: string;

    "hidden-param"?: boolean; // 隐藏参数显示
}

export interface job_item {
    key: string; // 是job的key属性
    cwd: string;
    name: string;
    "need-jobs": string [] | undefined;
    steps: step_item[];
    // repl?: boolean;

    env: any
    "exclude-env"?: boolean; // 是否排除外部的env引入进来，默认不排除直接引入
    // 额外字段
    // fail_message?: string;
    // success_message?: string;
    message?: string;
    code?: number; // 完成的code 0 完成 -1 失败

    duration?: string; // 运行时长

    running_type?: running_type; // 是否正在运行  空是不在运行，有值是正在运行，结果是code
    if?: string; // 执行js代码返回布尔值

    "run-js"?: string; // 纯执行js代码，可以操作环境变量
    while?: string; // 是否在执行一次
    "catch-js"?: string;
}

// 目录下所有正在执行的任务实时输出
export class WorkFlowRealTimeReq {
    dir_path: string;
}

export class WorkFlowRealTimeRsq {
    sucess_file_list: string[] = [];
    failed_file_list: string[] = [];
    running_file_list: string[] = [];
}

export class WorkFlowRealTimeOneReq {
    filename_path: string;

}


// 查询
export class WorkflowGetReq {
    dir_path: string;

    page_size: number;
    page_num: number;

    index: number; // 数据的索引 如果存在忽略 page参数

    search_name: string;

}

export type work_flow_record = base_data_record<
    {
        is_running: boolean, // 额外添加的对于正在运行中的
        name: string,
        "run-name": string,
        is_success?: boolean,
        duration?: number,
        timestamp?: string
    },
    {
        success_list?: job_item[],
        fail_list?: job_item[]
    }
>;

export class WorkflowGetRsq {
    list: work_flow_record[];
    total: number;
    one_data?: work_flow_record;
}


export class ws_file_upload_req {
    is_dir: boolean;
    file_path: string;
    file_full_path: string;
    chunk_index: number; // 当前块数
    total_chunk_index: number; // 总索引块数
    lastModified: number;
    part_count: number; // 1 2 3
    total_part_size: number; // 并发的总数
    size: number;
    parallel_done_num: number; // 总并发数量
}

// 递归搜索的类型：按文件名匹配（fast-glob）或按文件内容匹配（ripgrep）
export type file_deep_search_type = "name" | "content";

// 递归搜索的请求参数
export class file_deep_search_req {
    // 搜索起始目录（兼容字段，有 select_files 时不使用）
    param_path: string;
    // 选中的文件路径。有值时只在这些文件所在的目录里搜索
    select_files?: string[];
    // 文件名关键词（name）或内容检索的正则/字面量（content）
    keyword: string;
    // 缺省为 name，保持旧前端不带该字段时的行为不变
    search_type?: file_deep_search_type;
    // content 模式：把 keyword 当作正则，否则按字面量匹配；name 模式下同样生效
    is_regex?: boolean;
    // 忽略大小写，两种搜索方式都生效
    ignore_case?: boolean;
    // content 模式：返回命中的行内容
    show_match_line?: boolean;
    // 排除的文件名（如 node_modules、*.log），匹配到任意一条即跳过
    exclude_names?: string[];
    // 排除的具体路径（相对系统根目录的 web 路径），用于精确排除选中的文件/目录
    exclude_paths?: string[];
}

// 内容搜索命中的一行
export class file_deep_search_line {
    // 行号，从 1 开始
    line: number;
    // 该行文本（已去掉结尾换行，过长会被截断）
    text: string;
}

// 递归搜索命中的单条结果
export class file_deep_search_item {
    name: string;
    // 完整的 web 路径（以 / 开头，相对系统根目录），前端拼到文件路由后面即可
    path: string;
    // 是否目录（由 fast-glob 的 markDirectories 判定，不做 stat）
    is_dir: boolean;
    // 文件大小。只有服务端搜索（如百度网盘）能直接拿到时才给，本地扫描不返回
    size?: number;
    // 仅 content 模式且开启 show_match_line 时有值
    lines?: file_deep_search_line[];
}

export class file_share_item {
    path:string; // 文件的绝对路径
    note:string;
    left_hour:number; // 展示剩余小时
    time_stamp:number; // 创建或者修改的时间戳
    token?:string;
    id:string;

    show_left_hour?:number; // 展示剩余几个消失

    download_num?:number;// 展示的时候用下载次数
}

/** 分享相关设置，存在 data_common_key.share_file_share_setting */
export class share_file_setting {
    show_share_info?:boolean; // 文件列表是否补分享信息
}

/** 批量任务类型 */
export enum file_task_type {
    copy = "copy",
    move = "move",
    delete = "delete",
}

/** 批量任务状态 */
export enum file_task_status {
    running = "running",
    done = "done",
    cancel = "cancel",
}

/** 单个文件的处理结果 */
export enum file_task_item_result {
    ok = "ok",
    skip = "skip",
    fail = "fail",
}

/** 批量操作里一个冲突的解决办法 */
export enum conflict_resolve {
    overwrite = "overwrite", // 覆盖目标
    rename = "rename",       // 保留两份，新文件加 (1) (2)
    skip = "skip",           // 跳过，不动目标
}

/** 批量任务里单个文件的结果，前端进度浮层用 */
export class file_task_item {
    name: string;
    result: file_task_item_result;
    /** 失败原因，仅 result=fail 时有值 */
    error?: string;
}

/** file_task_progress 推送的内容 */
export class file_task_progress_pojo {
    task_id: string;
    type: file_task_type;
    status: file_task_status;
    /** 已处理数量，含跳过和失败 */
    done: number;
    /** 总数量，目录递归展开后会在运行中变大 */
    total: number;
    /** 正在处理的文件名 */
    current: string;
    /** 处理速度，字节/秒 */
    speed: number;
    /** 有失败时才下发，避免大目录把每个成功项都推一遍 */
    failed: file_task_item[];
    /** 跳过的文件名 */
    skipped: string[];
}

/** 批量任务 ID 对应的一次冲突解决策略，前端在发起请求时一并传入 */
export class file_task_options {
    /** 冲突策略，默认 skip */
    conflict?: conflict_resolve;
}

/** 一个冲突文件的信息，冲突弹窗逐文件展示用 */
export class conflict_item {
    /** 冲突文件的绝对路径，仅用于展示和唯一定位 */
    path: string;
    /** 回传给后端的策略键：顶层文件是相对路径，目录内的文件是源绝对路径 */
    key: string;
    name: string;
    /** 源文件信息 */
    origin_size?: number;
    origin_mtime?: number;
    /** 目标已存在的那个文件的信息 */
    dest_size: number;
    dest_mtime: number;
    /** 默认给 overwrite，跟 filebrowser 的 checked: ["origin"] 一致 */
    resolve: conflict_resolve;
}


