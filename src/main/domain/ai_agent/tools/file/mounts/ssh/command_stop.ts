import {ai_agent_params_type} from "../../../ai_agent.tools";
import type {Ai_agent_tool_ctx} from "../../../ai_agent.tools";
import {commandSessionManager} from "../../../utils/command_session";

export const command_stop_schema: ai_agent_params_type = {
    type: "function",
    function: {
        name: "command_stop",
        description: "终止 SSH 挂载远端主机上的命令会话并把它从会话列表移除。已经跑完的命令调用它也能正常返回。",
        parameters: {
            type: "object",
            properties: {
                session_id: {type: "string", description: "command_start 返回的 session_id"},
            },
            required: ["session_id"],
        },
    },
};

export const command_stop_tool = async (
    ctx: Ai_agent_tool_ctx,
    {session_id}: {session_id: string},
) => {
    const session = commandSessionManager.get(ctx.session_id, session_id);
    if (!session) {
        throw new Error(`session not found: ${session_id}`);
    }
    const running = session.status === "running";
    session.stop();
    commandSessionManager.remove(ctx.session_id, session_id);
    return JSON.stringify({
        session_id: session.id,
        status: session.status,
        was_running: running,
        exit_code: session.exit_code,
    });
};
