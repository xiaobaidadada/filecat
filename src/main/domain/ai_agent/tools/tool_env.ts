import {ai_agent_params_type} from "./ai_agent.tools";
import {Ai_agentTools} from "./tool_registry";
import {create_update_llm_prompt_schema} from "./session/update_llm_prompt";

export type ToolEnvFlag = {
    /** 是否暴露 pick_model */
    open_pick_model?: boolean;
    /** 模型是否支持图片，false 时不暴露 read_image */
    image_understanding?: boolean;
    /** 知识库开关 */
    docs_enabled?: boolean;
    /** 是否允许 AI 改命令环境变量 */
    command_env_tool?: boolean;
    /** 会话目录所在挂载的驱动，非挂载目录为空 */
    mount_driver?: string;
    /** 所选系统提示词是否开启 LLM 编辑开关，开启才暴露 update_llm_prompt */
    llm_edit_prompt?: boolean;
    /** 所选系统提示词填写的编辑规则，注入 update_llm_prompt 的描述 */
    llm_prompt_tip?: string;
};

/** 网盘挂载通用文件工具，只有会话目录在挂载内才暴露 */
const MOUNT_FILE_TOOLS = [
    "mount_list_dir", "mount_read_file", "mount_write_file",
    "mount_mkdir", "mount_remove", "mount_move", "mount_copy",
];
/** SSH 挂载的远程命令会话工具 */
const SSH_COMMAND_TOOLS = ["command_start", "command_read", "command_write", "command_stop"];
/** filecat 挂载的远程命令工具 */
const FILECAT_COMMAND_TOOLS = [
    "filecat_command", "filecat_command_bg", "filecat_command_list",
    "filecat_command_output", "filecat_command_kill",
];
/** 只能在挂载内使用的工具 */
const MOUNT_ONLY_TOOLS = new Set([
    ...MOUNT_FILE_TOOLS, ...SSH_COMMAND_TOOLS, ...FILECAT_COMMAND_TOOLS,
]);

/**
 * 本地命令工具。挂载目录下命令要在远端执行，
 * 这些工具打到的是本机，直接不给模型看见。
 */
const LOCAL_COMMAND_TOOLS = ["exec_cmd", "exec_cmd_background"];

/** 挂载驱动对应的远端命令工具组 */
const REMOTE_COMMAND_TOOLS: Record<string, string[]> = {
    sftp: SSH_COMMAND_TOOLS,
    tcp_proxy: FILECAT_COMMAND_TOOLS,
};

/**
 * 计算本次对话可用的工具。
 *
 * @param env 本次对话的运行环境
 * @param extra_schemas 额外追加的 schema（执行逻辑由调用方自己处理的工具，如 update_llm_prompt）
 */
export function build_tools(env: ToolEnvFlag): ai_agent_params_type[] {
    const mount_tools = env.mount_driver ? MOUNT_FILE_TOOLS : [];
    const remote_tools = env.mount_driver ? (REMOTE_COMMAND_TOOLS[env.mount_driver] ?? []) : [];
    const usable = new Set<string>([
        ...Object.keys(Ai_agentTools).filter(name => !MOUNT_ONLY_TOOLS.has(name)),
        ...mount_tools, ...remote_tools,
    ]);

    if (env.mount_driver) {
        // 挂载目录下禁用本机命令工具 就算对方不能执行命令（百度网盘）也要禁止
        for (const name of LOCAL_COMMAND_TOOLS) usable.delete(name);
    }
    if (!env.open_pick_model) usable.delete("pick_model");
    if (env.image_understanding === false) usable.delete("read_image");
    if (!env.docs_enabled) usable.delete("search_docs");
    if (!env.command_env_tool) usable.delete("set_command_env");
    if (!env.llm_edit_prompt) usable.delete("update_llm_prompt");

    return Object.keys(Ai_agentTools)
        .filter(name => usable.has(name))
        .map(name => {
            // 该工具的 schema 需要注入用户配置的编辑规则，按上下文生成
            if (name === "update_llm_prompt") return create_update_llm_prompt_schema(env.llm_prompt_tip);
            return Ai_agentTools[name].schema;
        });
}
