import {define_tool} from "../../../ai_agent.tools";


import {driver_of, resolve_mount_path} from "./common";
import type {Ai_agent_tool_ctx} from "../../../ai_agent.tools";


const fn = async (ctx: Ai_agent_tool_ctx, {path: target}: {path: string}) => {
    const {resolved} = resolve_mount_path(ctx, target, true);
    const driver = driver_of(ctx, resolved, true);
    // inner_path 为 / 说明就是挂载点本身，对应网盘根目录，删它会清空整个网盘
    if (!String(resolved.inner_path ?? "").replace(/^\/+|\/+$/g, "")) {
        throw new Error("cannot remove the mount point itself");
    }
    await driver.remove(resolved.inner_path);
    return JSON.stringify({path: target, removed: true});
};

export const mount_remove_tool = define_tool({
schema: {
    type: "function",
    function: {
        name: "mount_remove",
        description: "删除网盘挂载内的文件或目录（目录递归删除）。不能删除挂载点本身。",
        parameters: {
            type: "object",
            properties: {
                path: {type: "string", description: "要删除的文件或目录绝对路径"},
            },
            required: ["path"],
        },
    },
},
    fn,
    des: {
        get_name: () => "remove in mount",
        get_params: args => ` ${args.path}`,
    },
});
