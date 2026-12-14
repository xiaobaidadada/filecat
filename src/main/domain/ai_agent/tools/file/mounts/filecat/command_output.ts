import type {ai_agent_params_type} from "../../../ai_agent.tools";
import type {Ai_agent_tool_ctx} from "../../../ai_agent.tools";
import {remote_filecat_mount} from "./common";

export const filecat_command_output_schema: ai_agent_params_type = {
    type: "function",
    function: {
        name: "filecat_command_output",
        description: "读取 filecat 挂载的对端主机上某个后台命令的输出。",
        parameters: {
            type: "object",
            properties: {
                pid: {type: "number", description: "filecat_command_bg 返回的 pid"},
            },
            required: ["pid"],
        },
    },
};

export const filecat_command_output_tool = async (
    ctx: Ai_agent_tool_ctx,
    {pid}: {pid: number},
) => {
    const {driver} = remote_filecat_mount(ctx);
    const res = await driver.get_background_process_output(ctx.token, pid);
    return JSON.stringify(res, null, 2);
};
