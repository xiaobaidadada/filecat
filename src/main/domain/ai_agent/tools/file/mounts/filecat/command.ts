import type {ai_agent_params_type} from "../../../ai_agent.tools";
import type {Ai_agent_tool_ctx} from "../../../ai_agent.tools";
import {remote_filecat_mount} from "./common";

export const filecat_command_schema: ai_agent_params_type = {
    type: "function",
    function: {
        name: "filecat_command",
        description: [
            "在 filecat 挂载的对端主机上执行一条命令，命令执行完才返回。",
            "命令由对端的真实 shell 执行，&、管道、引号、多参数都正常。",
            "适合一次性命令；长跑或持续输出的命令用 filecat_command_bg。",
        ].join("\n"),
        parameters: {
            type: "object",
            properties: {
                command: {type: "string", description: "要执行的命令"},
                cwd: {
                    type: "string",
                    description: "命令在挂载机器上执行的绝对路径",
                },
                timeout: {
                    type: "number",
                    description: "超时毫秒数，超时会终止命令；不传则不限制耗时",
                },
            },
            required: ["command", "cwd"],
        },
    },
};

export const filecat_command_tool = async (
    ctx: Ai_agent_tool_ctx,
    {command, cwd, timeout}: {command: string; cwd: string; timeout?: number},
) => {
    if (!command || !String(command).trim()) {
        throw new Error("command is required");
    }
    if (!cwd || !String(cwd).trim()) {
        throw new Error("cwd is required");
    }
    const {driver} = remote_filecat_mount(ctx);
    const res = await driver.exec_command(cwd, String(command), ctx.token, {
        session_id: ctx.session_id,
        timeout,
        extra_env: ctx.command_env,
    });
    if (res.error) {
        throw new Error(res.error);
    }
    return res.output;
};
