import {define_tool} from "../../../ai_agent.tools";


import {remote_filecat_mount} from "./common";
import type {Ai_agent_tool_ctx} from "../../../ai_agent.tools";


const fn = async (
    ctx: Ai_agent_tool_ctx,
    {pid}: {pid: number},
) => {
    const {driver} = remote_filecat_mount(ctx);
    const res = await driver.kill_background_process(ctx.token, pid);
    return res?.message || `已关闭进程 pid=${pid}`;
};

export const filecat_command_kill_tool = define_tool({
schema: {
    type: "function",
    function: {
        name: "filecat_command_kill",
        description: "终止 filecat 挂载的对端主机上某个后台命令（含其子进程）。",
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
        get_name: () => "kill command on filecat mount",
        get_params: args => ` ${args.pid}`,
    },
});