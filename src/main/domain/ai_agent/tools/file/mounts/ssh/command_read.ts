import {define_tool} from "../../../ai_agent.tools";


import {commandSessionManager} from "../../../utils/command_session";
import type {Ai_agent_tool_ctx} from "../../../ai_agent.tools";


const fn = async (
    ctx: Ai_agent_tool_ctx,
    {session_id, wait_timeout, max_bytes}: {session_id: string; wait_timeout?: number; max_bytes?: number},
) => {
    const session = commandSessionManager.get(ctx.session_id, session_id);
    if (!session) {
        throw new Error(`session not found: ${session_id}`);
    }
    const wait = Math.min(Math.max(Number(wait_timeout) || 3000, 0), 30000);
    const limit = Math.min(Math.max(Number(max_bytes) || 16384, 1024), 1024 * 1024);
    const out = await session.read(wait, limit);
    return JSON.stringify({
        session_id: session.id,
        status: session.status,
        exit_code: session.exit_code,
        stdout: out.stdout,
        stderr: out.stderr,
        dropped_bytes: out.dropped,
    });
};

export const command_read_tool = define_tool({
schema: {
    type: "function",
    function: {
        name: "command_read",
        description: [
            "读取 SSH 挂载远端主机上命令会话自上次读取之后新产生的输出。",
            "没有新输出时最多阻塞 wait_timeout 毫秒，等到有输出或命令结束立即返回。",
            "返回的 next_cursor 可忽略，输出按调用顺序增量返回，不会重复。",
        ].join("\n"),
        parameters: {
            type: "object",
            properties: {
                session_id: {type: "string", description: "command_start 返回的 session_id"},
                wait_timeout: {
                    type: "number",
                    description: "等待新输出的毫秒数，默认 3000，最大 30000",
                },
                max_bytes: {
                    type: "number",
                    description: "本次最多返回的字节数，默认 16384",
                },
            },
            required: ["session_id"],
        },
    },
},
    fn,
    des: {
        get_name: () => "read command output",
        get_params: args => ` ${args.session_id}`,
    },
});