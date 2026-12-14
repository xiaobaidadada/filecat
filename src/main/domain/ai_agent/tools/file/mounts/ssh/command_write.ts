import {define_tool} from "../../../ai_agent.tools";


import {commandSessionManager} from "../../../utils/command_session";
import type {Ai_agent_tool_ctx} from "../../../ai_agent.tools";


const fn = async (
    ctx: Ai_agent_tool_ctx,
    {session_id, input}: {session_id: string; input: string},
) => {
    const session = commandSessionManager.get(ctx.session_id, session_id);
    if (!session) {
        throw new Error(`session not found: ${session_id}`);
    }
    if (session.status !== "running") {
        throw new Error(`session is not running: ${session_id}`);
    }
    session.write(String(input ?? ""));
    return JSON.stringify({session_id: session.id, written: String(input ?? "").length});
};

export const command_write_tool = define_tool({
schema: {
    type: "function",
    function: {
        name: "command_write",
        description: "向 SSH 挂载远端主机上命令会话的 stdin 写入内容，用于交互式程序输入。不自动追加换行，需要回车时自己带上 \\n。",
        parameters: {
            type: "object",
            properties: {
                session_id: {type: "string", description: "command_start 返回的 session_id"},
                input: {type: "string", description: "要写入的内容，需要回车时在末尾加 \\n"},
            },
            required: ["session_id", "input"],
        },
    },
},
    fn,
    des: {
        get_name: () => "write to command",
        get_params: args => ` ${args.session_id}`,
    },
});