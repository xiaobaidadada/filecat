import type {ai_agent_params_type} from "../../../ai_agent.tools";
import type {Ai_agent_tool_ctx} from "../../../ai_agent.tools";
import {remote_filecat_mount} from "./common";

export const filecat_command_list_schema: ai_agent_params_type = {
    type: "function",
    function: {
        name: "filecat_command_list",
        description: "列出 filecat 挂载的对端主机上由本会话启动的后台命令。",
        parameters: {
            type: "object",
            properties: {},
            required: [],
        },
    },
};

export const filecat_command_list_tool = async (ctx: Ai_agent_tool_ctx) => {
    const {driver} = remote_filecat_mount(ctx);
    const list = await driver.list_background_processes(ctx.token, ctx.session_id);
    return JSON.stringify(list, null, 2);
};
