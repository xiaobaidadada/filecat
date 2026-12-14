import {define_tool} from "../../../ai_agent.tools";


import {remote_filecat_mount} from "./common";
import type {Ai_agent_tool_ctx} from "../../../ai_agent.tools";


const fn = async (ctx: Ai_agent_tool_ctx) => {
    const {driver} = remote_filecat_mount(ctx);
    const list = await driver.list_background_processes(ctx.token, ctx.session_id);
    return JSON.stringify(list, null, 2);
};

export const filecat_command_list_tool = define_tool({
schema: {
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
},
    fn,
    des: {
        get_name: () => "list commands on filecat mount",
        get_params: () => "",
    },
});