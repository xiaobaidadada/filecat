/**
 * 工具系统的统一模型。
 *
 * 所有工具（内置 / MCP / 插件 / 动态生成）都表现为 AgentTool：
 *   name        工具名，同时是注册表 key 和 LLM tools 里的 function.name
 *   schema      暴露给模型的 JSON Schema
 *   fn          执行函数，第一个参数是运行上下文
 *   des         前端展示用的名称与参数摘要
 *
 * 工具默认全局可用（global）。按场景（挂载类型等）裁剪见 tool_env.ts。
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
    /** update_llm_prompt 工具要写回的系统提示词下标 */
    llm_prompt_index?: number;
};

export type ai_agent_params_type = {
    type: string;
    function: {
        name: string;
        description: string;
        parameters: {
            type: string;
            properties: any;
            required: string[];
        };
    };
};

export type Ai_agent_tool_fn = (ctx: Ai_agent_tool_ctx, args: any) => any;

/** 前端展示用的工具描述，get_params 返回拼在名称后面的参数摘要 */
export type Ai_agent_tool_des = {
    get_name: () => string;
    get_params: (args: any) => string;
};

export type AgentTool = {
    name: string;
    schema: ai_agent_params_type;
    fn: Ai_agent_tool_fn;
    des: Ai_agent_tool_des;
};

/** 定义一个工具：保证 name 与 schema.function.name 一致，避免两处写错 */
export function define_tool(tool: Omit<AgentTool, "name">): AgentTool {
    return {name: tool.schema.function.name, ...tool};
}

/** 把注册表里的工具收集成数组，按给定名称顺序 */
export function collect_tools(registry: Record<string, AgentTool>, names: string[]): AgentTool[] {
    return names.map(name => {
        const tool = registry[name];
        if (!tool) throw new Error(`未知的工具: ${name}`);
        return tool;
    });
}

export function schema_of(tools: AgentTool[]): ai_agent_params_type[] {
    return tools.map(tool => tool.schema);
}
