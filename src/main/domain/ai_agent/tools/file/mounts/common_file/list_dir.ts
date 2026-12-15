import {define_tool} from "../../../ai_agent.tools";


import {driver_of, resolve_mount_path} from "./common";
import type {Ai_agent_tool_ctx} from "../../../ai_agent.tools";


const fn = async (ctx: Ai_agent_tool_ctx, {path: target}: {path: string}) => {
    const {resolved} = resolve_mount_path(ctx, target);
    const driver = driver_of(ctx, resolved);
    const items = await driver.list(resolved.inner_path);
    return JSON.stringify(items.map(it => ({
        name: it.name,
        type: it.type,
        size: it.size,
        mtime: it.mtime,
    })));
};

export const mount_list_dir_tool = define_tool({
schema: {
    type: "function",
    function: {
        name: "mount_list_dir",
        description: "列出网盘挂载目录下的文件和文件夹。路径必须在挂载点内，本地目录请用 list_files。",
        parameters: {
            type: "object",
            properties: {
                path: {type: "string", description: "挂载点内的绝对路径"},
            },
            required: ["path"],
        },
    },
},
    fn,
    des: {
        get_name: () => "list mount dir",
        get_params: args => ` ${args.path}`,
    },
});
