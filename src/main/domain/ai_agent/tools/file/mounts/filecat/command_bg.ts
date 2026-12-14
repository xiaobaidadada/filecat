import {define_tool} from "../../../ai_agent.tools";


import {remote_filecat_mount} from "./common";
import type {Ai_agent_tool_ctx} from "../../../ai_agent.tools";


const fn = async (
    ctx: Ai_agent_tool_ctx,
    {command, cwd}: {command: string; cwd: string},
) => {
    const {driver} = remote_filecat_mount(ctx);
    const info = await driver.exec_command_background(cwd, String(command), ctx.token, {
        session_id: ctx.session_id,
        extra_env: ctx.command_env,
    });
    return JSON.stringify(info, null, 2);
};

export const filecat_command_bg_tool = define_tool({
schema: {
    type: "function",
    function: {
        name: "filecat_command_bg",
        description: [
            "在 filecat 挂载的对端主机上后台启动一条命令，立即返回 pid，命令继续运行。",
            "用 filecat_command_output 读输出，用 filecat_command_kill 终止。",
        ].join("\n"),
        parameters: {
            type: "object",
            properties: {
                command: {type: "string", description: "要执行的命令"},
                cwd: {
                    type: "string",
                    description: "命令在挂载机器上执行的绝对路径",
                },
            },
            required: ["command", "cwd"],
        },
    },
},
    fn,
    des: {
        get_name: () => "run bg command on filecat mount",
        get_params: args => ` ${args.command}`,
    },
});