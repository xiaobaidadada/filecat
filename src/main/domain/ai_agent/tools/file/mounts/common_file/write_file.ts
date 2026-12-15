import {define_tool} from "../../../ai_agent.tools";
import {Readable} from "stream";


import {driver_of, resolve_mount_path} from "./common";
import type {Ai_agent_tool_ctx} from "../../../ai_agent.tools";


const fn = async (
    ctx: Ai_agent_tool_ctx,
    {path: target, content}: {path: string; content: string},
) => {
    const {resolved} = resolve_mount_path(ctx, target, true);
    const driver = driver_of(ctx, resolved, true);
    const buf = Buffer.from(content ?? "", "utf-8");
    await driver.write(resolved.inner_path, Readable.from(buf), buf.length);
    return JSON.stringify({file_path: target, bytes: buf.length});
};

export const mount_write_file_tool = define_tool({
schema: {
    type: "function",
    function: {
        name: "mount_write_file",
        description: "把文本写入网盘挂载内的文件，已存在则覆盖，不存在则创建。只支持文本内容。",
        parameters: {
            type: "object",
            properties: {
                path: {type: "string", description: "挂载点内的绝对路径"},
                content: {type: "string", description: "要写入的文本内容"},
            },
            required: ["path", "content"],
        },
    },
},
    fn,
    des: {
        get_name: () => "write mount file",
        get_params: args => ` ${args.path}`,
    },
});
