import {ai_agent_params_type} from "../../../ai_agent.tools";
import type {Ai_agent_tool_ctx} from "../../../ai_agent.tools";
import {commandSessionManager} from "../../../utils/command_session";
import {register_session_cleaner} from "../../../session/session_cleanup";
import {remote_command_support} from "./command_common";

export const command_start_schema: ai_agent_params_type = {
    type: "function",
    function: {
        name: "command_start",
        description: [
            "在 SSH 挂载的远端主机上启动一条命令，立即返回 session_id，命令继续在后台运行。",
            "命令由远端主机的 shell 执行，&、管道、引号、多参数都正常。",
            "适合一次性命令、持续输出命令（tail -f、journalctl -f、docker logs -f）和交互式程序。",
            "启动后用 command_read 读取输出，用 command_write 写输入，用 command_stop 终止。",
        ].join("\n"),
        parameters: {
            type: "object",
            properties: {
                command: {type: "string", description: "要执行的 shell 命令"},
                cwd: {
                    type: "string",
                    description: "命令在远端主机上执行的工作目录，必须是远端主机上的绝对路径，不是本地挂载路径",
                },
            },
            required: ["command", "cwd"],
        },
    },
};

export const command_start_tool = async (
    ctx: Ai_agent_tool_ctx,
    {command, cwd}: {command: string; cwd: string},
) => {
    if (!command || !String(command).trim()) {
        throw new Error("command is required");
    }
    if (!cwd || !String(cwd).trim()) {
        throw new Error("cwd is required");
    }
    const support = remote_command_support(ctx);
    const channel = await support.driver.open_command!(String(command), String(cwd).trim(), ctx.token);
    const session = commandSessionManager.create(ctx.session_id, String(command), channel);
    return JSON.stringify({
        session_id: session.id,
        status: session.status,
        command: session.command,
        cwd: String(cwd).trim(),
    });
};

// 会话结束时把还没结束的命令全部终止，避免远端留下孤儿进程
register_session_cleaner("command_start", (session_id) => {
    commandSessionManager.cleanup(session_id, true);
});
