import {define_tool} from "../../../ai_agent.tools";


import {remote_filecat_mount} from "./common";
import type {Ai_agent_tool_ctx} from "../../../ai_agent.tools";


const fn = async (
    ctx: Ai_agent_tool_ctx,
    {pid}: {pid: number},
) => {
    const {driver} = remote_filecat_mount(ctx);
    const res = await driver.get_background_process_output(ctx.token, pid);
    return JSON.stringify(res, null, 2);
};

export const filecat_command_output_tool = define_tool({
schema: {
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
},
    fn,
    des: {
        get_name: () => "read command output on filecat mount",
        get_params: args => ` ${args.pid}`,
    },
});