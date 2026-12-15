import {define_tool} from "../../../ai_agent.tools";


import {driver_of, resolve_mount_path} from "./common";
import type {Ai_agent_tool_ctx} from "../../../ai_agent.tools";

const DEFAULT_MAX_CHARS = 4000000;


const fn = async (
    ctx: Ai_agent_tool_ctx,
    {path: target, max_chars}: {path: string; max_chars?: number},
) => {
    const {resolved} = resolve_mount_path(ctx, target);
    const driver = driver_of(ctx, resolved);
    const stream = await driver.read(resolved.inner_path);

    const limit = max_chars ?? DEFAULT_MAX_CHARS;
    const chunks: Buffer[] = [];
    let bytes = 0;
    for await (const chunk of stream) {
        const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        chunks.push(buf);
        bytes += buf.length;
        // UTF-8 单字符最多 4 字节，按 4 倍字节数封顶即可保证字符数够用
        if (bytes > limit * 4) break;
    }
    let text = Buffer.concat(chunks).toString("utf-8");
    const truncated = text.length > limit;
    if (truncated) text = text.slice(0, limit);
    return JSON.stringify({file_path: target, truncated, file_content: text});
};

export const mount_read_file_tool = define_tool({
schema: {
    type: "function",
    function: {
        name: "mount_read_file",
        description: "读取网盘挂载内的文本文件。路径必须在挂载点内，本地文件请用 read_file。",
        parameters: {
            type: "object",
            properties: {
                path: {type: "string", description: "挂载点内的绝对路径"},
                max_chars: {type: "number", description: `最多返回的字符数，不传默认 ${DEFAULT_MAX_CHARS}`},
            },
            required: ["path"],
        },
    },
},
    fn,
    des: {
        get_name: () => "read mount file",
        get_params: args => ` ${args.path}`,
    },
});
