import {edit_file_tool, edit_schema} from "./file/edit_file";
import {list_files_schema, list_files_tool, read_file_schema, read_file_tool} from "./file/read";
import {exec_cmd_schema, exec_cmd_tool} from "./command/exec_cmd";
import {http_request_schema, http_request_tool} from "./http/http_request";
import {ai_tools_search_docs, search_docs_tool} from "./doc/search_docs";
import {search_in_files_schema, search_in_files_tool} from "./file/search_in_files";
import {create_fs_entry_schema, create_fs_entry_tool} from "./file/create_fs_entry";
import {exec_cmd_background_schema, exec_cmd_background_tool} from "./command/exec_cmd_background";
import {list_background_processes_schema, list_background_processes_tool} from "./command/list_background_processes";
import {ask_user_schema, ask_user_tool} from "./command/ask_user";
import {
    get_background_process_output_schema,
    get_background_process_output_tool
} from "./command/get_background_process_output";
import {sleep_schema, sleep_tool} from "./session/sleep.tools";
import {rename_file_schema, rename_file_tool} from "./file/rename_file";
import {pick_model_schema, pick_model_tool} from "./session/pick_next_model";
import {read_image_schema, read_image_tool} from "./file/read_image";
import {kill_background_processes_schema, kill_background_processes_tool} from "./command/kill_background_processes";
import {set_command_env_schema, set_command_env_tool} from "./session/set_command_env";
import {
    mount_list_dir_schema,
    mount_list_dir_tool
} from "./file/mounts/list_dir";
import {mount_read_file_schema, mount_read_file_tool} from "./file/mounts/read_file";
import {mount_write_file_schema, mount_write_file_tool} from "./file/mounts/write_file";
import {mount_mkdir_schema, mount_mkdir_tool} from "./file/mounts/mkdir";
import {mount_remove_schema, mount_remove_tool} from "./file/mounts/remove";
import {mount_move_schema, mount_move_tool} from "./file/mounts/move";
import {mount_copy_schema, mount_copy_tool} from "./file/mounts/copy";
import {command_start_schema, command_start_tool} from "./file/mounts/ssh/command_start";
import {command_read_schema, command_read_tool} from "./file/mounts/ssh/command_read";
import {command_write_schema, command_write_tool} from "./file/mounts/ssh/command_write";
import {command_stop_schema, command_stop_tool} from "./file/mounts/ssh/command_stop";
import {filecat_command_schema, filecat_command_tool} from "./file/mounts/filecat/command";
import {filecat_command_bg_schema, filecat_command_bg_tool} from "./file/mounts/filecat/command_bg";
import {filecat_command_list_schema, filecat_command_list_tool} from "./file/mounts/filecat/command_list";
import {filecat_command_output_schema, filecat_command_output_tool} from "./file/mounts/filecat/command_output";
import {filecat_command_kill_schema, filecat_command_kill_tool} from "./file/mounts/filecat/command_kill";


/**
 * 工具执行时能拿到的运行环境。
 *
 * 所有工具都接收同一个上下文对象，避免给个别工具单独塞参数：
 *  - session_id：会话 id，用于命令 / 后台进程按会话隔离
 *  - command_env：当前生效的命令环境变量，启动子进程时覆盖进去
 */
export type Ai_agent_tool_ctx = {
    session_id: string;
    /** 由当前供应商配置的 command_env，只有需要启动进程的工具才会用到 */
    command_env?: Record<string, string>;
    /** 当前用户的 id，需要按用户推送消息的工具（如 ask_user）使用 */
    user_id?: string;
    /** 当前聊天所属的 WebSocket 连接，需要主动推送到前端时使用 */
    wss?: any;
    /** 本轮聊天的中断控制器，工具内部需要感知中断时使用 */
    controller?: AbortController;
    /** 会话工作目录，网盘工具判断路径是否落在挂载内时使用 */
    cwd?: string;
    /** 当前用户 token，复用 controller 层 service 方法时用来做权限校验 */
    token?: string;
};

/**
 * 所有工具的统一签名。
 *
 * 第一个参数是运行上下文（含 session_id 等），所有工具都要接收；
 * 第二个参数是各工具自己的参数，形状由各工具自行定义，因此这里不约束。
 */
export type Ai_agent_tool_fn = (ctx: Ai_agent_tool_ctx, args: any) => any;


export type ai_agent_params_type = {
    type: string,
    function: {
        name: string,
        description: string,
        parameters: {
            type: string,
            properties: any,
            required: string[]
        }
    }
}

/**
 * 所有工具名。
 *
 * 显式声明而不是用 keyof typeof Ai_agentTools 推导：
 * 注册表若带索引签名，keyof 会变成 string | number，污染这个类型。
 */
export type Ai_agentTools_type =
    | "read_file"
    | "list_files"
    | "edit_file"
    | "exec_cmd"
    | "exec_cmd_background"
    | "list_background_processes"
    | "ask_user"
    | "get_background_process_output"
    | "search_docs"
    | "http_request"
    | "search_in_files"
    | "create_fs_entry"
    | "sleep"
    | "rename_file"
    | "pick_model"
    | "read_image"
    | "kill_background_processes"
    | "set_command_env"
    | "mount_list_dir"
    | "mount_read_file"
    | "mount_write_file"
    | "mount_mkdir"
    | "mount_remove"
    | "mount_move"
    | "mount_copy"
    | "command_start"
    | "command_read"
    | "command_write"
    | "command_stop"
    | "filecat_command"
    | "filecat_command_bg"
    | "filecat_command_list"
    | "filecat_command_output"
    | "filecat_command_kill"
    ;

/**
 * 一个工具的完整登记项：执行函数 + 暴露给模型的 schema。
 *
 * 两者放在一起，保证每个工具一定同时具备「能执行」和「能声明」，
 * 不会出现注册了函数却忘记写 schema（或反过来）的情况。
 */
export type Ai_agent_tool_item = {
    fn: Ai_agent_tool_fn;
    schema: ai_agent_params_type;
};

// 现有llm如果请求的tools没有对应的schema无法调用
export const Ai_agentTools: Record<Ai_agentTools_type, Ai_agent_tool_item> = {
    // 读取文件
    read_file: {fn: read_file_tool, schema: read_file_schema},
    // 读取目录
    list_files: {fn: list_files_tool, schema: list_files_schema},
    // 修改文件
    edit_file: {fn: edit_file_tool, schema: edit_schema},
    // 执行命令
    exec_cmd: {fn: exec_cmd_tool, schema: exec_cmd_schema},
    // 后台执行命令
    exec_cmd_background: {fn: exec_cmd_background_tool, schema: exec_cmd_background_schema},
    // 获取后台进程列表
    list_background_processes: {fn: list_background_processes_tool, schema: list_background_processes_schema},
    // 向用户提问并等待回答
    ask_user: {fn: ask_user_tool, schema: ask_user_schema},
    // 获取后台进程输出
    get_background_process_output: {fn: get_background_process_output_tool, schema: get_background_process_output_schema},
    // 搜索本地知识库
    search_docs: {fn: search_docs_tool, schema: ai_tools_search_docs},
    // 访问某个网页
    http_request: {fn: http_request_tool, schema: http_request_schema},
    search_in_files: {fn: search_in_files_tool, schema: search_in_files_schema},
    create_fs_entry: {fn: create_fs_entry_tool, schema: create_fs_entry_schema},
    sleep: {fn: sleep_tool, schema: sleep_schema},
    rename_file: {fn: rename_file_tool, schema: rename_file_schema},
    pick_model: {fn: pick_model_tool, schema: pick_model_schema},
    // 读取本地图片（转成 base64 交给模型看图片）
    read_image: {fn: read_image_tool, schema: read_image_schema},
    kill_background_processes: {fn: kill_background_processes_tool, schema: kill_background_processes_schema},
    // 修改命令环境变量
    set_command_env: {fn: set_command_env_tool, schema: set_command_env_schema},
    // 网盘挂载文件操作
    mount_list_dir: {fn: mount_list_dir_tool, schema: mount_list_dir_schema},
    mount_read_file: {fn: mount_read_file_tool, schema: mount_read_file_schema},
    mount_write_file: {fn: mount_write_file_tool, schema: mount_write_file_schema},
    mount_mkdir: {fn: mount_mkdir_tool, schema: mount_mkdir_schema},
    mount_remove: {fn: mount_remove_tool, schema: mount_remove_schema},
    mount_move: {fn: mount_move_tool, schema: mount_move_schema},
    mount_copy: {fn: mount_copy_tool, schema: mount_copy_schema},
    command_start: {fn: command_start_tool, schema: command_start_schema},
    command_read: {fn: command_read_tool, schema: command_read_schema},
    command_write: {fn: command_write_tool, schema: command_write_schema},
    command_stop: {fn: command_stop_tool, schema: command_stop_schema},
    filecat_command: {fn: filecat_command_tool, schema: filecat_command_schema},
    filecat_command_bg: {fn: filecat_command_bg_tool, schema: filecat_command_bg_schema},
    filecat_command_list: {fn: filecat_command_list_tool, schema: filecat_command_list_schema},
    filecat_command_output: {fn: filecat_command_output_tool, schema: filecat_command_output_schema},
    filecat_command_kill: {fn: filecat_command_kill_tool, schema: filecat_command_kill_schema},
};

export const tools_des_map: Record<Ai_agentTools_type, {
    get_name: () => string,
    get_params: (args: any) => string,
}> = {
    edit_file: {
        get_name: () => "edit file",
        get_params: (args) => {
            return ` ${args.path} `
        }
    },
    exec_cmd: {
        get_name: () => "exe cmd",
        get_params: (args) => {
            return ` ${args.cmd} at ${args.cwd}`
        }
    },
    exec_cmd_background: {
        get_name: () => "exe cmd bg",
        get_params: (args) => {
            return ` ${args.cmd} at ${args.cwd}`
        }
    },
    list_background_processes: {
        get_name: () => "list bg proc",
        get_params: () => ""
    },
    ask_user: {
        get_name: () => "ask user",
        get_params: (args) => {
            return ` ${args.title ?? ""}`
        }
    },
    get_background_process_output: {
        get_name: () => "get bg output",
        get_params: (args) => {
            return ` pid=${args.pid}`
        }
    },
    http_request: {
        get_name: () => "request http",
        get_params: (args) => {
            return `url is ${args.url}`
        }
    },
    list_files: {
        get_name: () => "query file dir",
        get_params: (args) => {
            return ` ${args.path}`
        }
    },
    read_file: {
        get_name: () => "read file",
        get_params: (args) => {
            return ` ${args.path}`
        }
    },
    search_docs: {
        get_name: () => "search docs",
        get_params: (args) => {
            return `keys： ${args.keywords?.join(" ")}`
        }
    },
    search_in_files: {
        get_name: () => "search in file",
        get_params: (args) => {
            return `path： ${args.path} pattern ${args.pattern}`
        }
    },
    create_fs_entry: {
        get_name: () => "create file",
        get_params: (args) => {
            return `path： ${args.path}`
        }
    },
    sleep: {
        get_name: () => "sleep",
        get_params: (args) => {
            return `sleep length： ${args.sleep_length}`
        }
    },
    rename_file: {
        get_name: () => "rename file",
        get_params: (args) => {
            return ` ${args.path} → ${args.newPath}`
        }
    },
    pick_model:{
        get_name: () => "pick model",
        get_params: (args) => {
            return `pick model： ${args.model}`
        }
    },
    read_image: {
        get_name: () => "read image",
        get_params: (args) => {
            return ` ${String(args.path ?? "").slice(0, 60)}`
        }
    },
    kill_background_processes:{
        get_name: () => "kill background processes",
        get_params: (args) => {
            return args?.pid
        }
    },
    set_command_env: {
        get_name: () => "set command env",
        get_params: (args) => {
            return Object.keys(args?.env ?? {}).join(", ")
        }
    },
    mount_list_dir: {
        get_name: () => "list mount dir",
        get_params: (args) => ` ${args.path}`
    },
    mount_read_file: {
        get_name: () => "read mount file",
        get_params: (args) => ` ${args.path}`
    },
    mount_write_file: {
        get_name: () => "write mount file",
        get_params: (args) => ` ${args.path}`
    },
    mount_mkdir: {
        get_name: () => "mkdir in mount",
        get_params: (args) => ` ${args.path}`
    },
    mount_remove: {
        get_name: () => "remove in mount",
        get_params: (args) => ` ${args.path}`
    },
    mount_move: {
        get_name: () => "move in mount",
        get_params: (args) => ` ${args.from} -> ${args.to}`
    },
    mount_copy: {
        get_name: () => "copy in mount",
        get_params: (args) => ` ${args.from} -> ${args.to}`
    },
    command_start: {
        get_name: () => "start command",
        get_params: (args) => ` ${args.command}`
    },
    command_read: {
        get_name: () => "read command output",
        get_params: (args) => ` ${args.session_id}`
    },
    command_write: {
        get_name: () => "write to command",
        get_params: (args) => ` ${args.session_id}`
    },
    command_stop: {
        get_name: () => "stop command",
        get_params: (args) => ` ${args.session_id}`
    },
    filecat_command: {
        get_name: () => "run command on filecat mount",
        get_params: (args) => ` ${args.command}`
    },
    filecat_command_bg: {
        get_name: () => "run bg command on filecat mount",
        get_params: (args) => ` ${args.command}`
    },
    filecat_command_list: {
        get_name: () => "list commands on filecat mount",
        get_params: () => ""
    },
    filecat_command_output: {
        get_name: () => "read command output on filecat mount",
        get_params: (args) => ` ${args.pid}`
    },
    filecat_command_kill: {
        get_name: () => "kill command on filecat mount",
        get_params: (args) => ` ${args.pid}`
    },
};

// 为ai提供有限的系统信息。
// 从注册表派生，因此不可能漏写或写错工具名。
// 这几个受运行时开关控制，由 chat.core 按条件追加：
//   pick_model       模型切换开关
//   read_image       模型是否支持图片
//   search_docs      知识库开关
//   set_command_env  command_env_tool 开关
//   mount_*          当前会话目录落在网盘挂载内时才注册
const dynamic_tools: Ai_agentTools_type[] = [
    "pick_model", "read_image", "search_docs", "set_command_env",
    "mount_list_dir", "mount_read_file", "mount_write_file", "mount_mkdir", "mount_remove",
    "mount_move", "mount_copy",
    "command_start", "command_read", "command_write", "command_stop",
    "filecat_command", "filecat_command_bg", "filecat_command_list", "filecat_command_output", "filecat_command_kill",
];

/** 网盘挂载相关工具，会话目录不在挂载内时不应暴露给模型 */
export const mount_tools: Ai_agentTools_type[] = [
    "mount_list_dir", "mount_read_file", "mount_write_file", "mount_mkdir", "mount_remove",
    "mount_move", "mount_copy",
];

/** 只有远端是可登录主机的挂载（SSH）才额外提供远程命令会话 */
export const mount_ssh_tools: Ai_agentTools_type[] = [
    "command_start", "command_read", "command_write", "command_stop",
];

/** filecat（内网穿透）挂载专用命令工具：对端是真 shell，走独立的通道 */
export const mount_filecat_tools: Ai_agentTools_type[] = [
    "filecat_command", "filecat_command_bg", "filecat_command_list", "filecat_command_output", "filecat_command_kill",
];

export const ai_tools: ai_agent_params_type[] = Object.entries(Ai_agentTools)
    .filter(([name]) => !dynamic_tools.includes(name as Ai_agentTools_type))
    .map(([, item]) => item.schema);
