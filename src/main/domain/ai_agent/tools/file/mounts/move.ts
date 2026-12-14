import {ai_agent_params_type} from "../../ai_agent.tools";
import type {Ai_agent_tool_ctx} from "../../ai_agent.tools";
import {driver_of, resolve_mount_path} from "./common";

export const mount_move_schema: ai_agent_params_type = {
    type: "function",
    function: {
        name: "mount_move",
        description: "移动或重命名网盘挂载内的文件/目录，源和目标必须在同一挂载点内。",
        parameters: {
            type: "object",
            properties: {
                from: {type: "string", description: "源路径（含文件名）"},
                to: {type: "string", description: "目标路径（含文件名）"},
            },
            required: ["from", "to"],
        },
    },
};

export const mount_move_tool = async (ctx: Ai_agent_tool_ctx, {from, to}: {from: string; to: string}) => {
    const src = resolve_mount_path(ctx, from, true);
    const dst = resolve_mount_path(ctx, to, true);
    if (src.resolved.match.mount.id !== dst.resolved.match.mount.id) {
        throw new Error("from and to must be in the same mount");
    }
    const driver = driver_of(ctx, src.resolved, true);
    if (!driver.caps.move) throw new Error("this mount does not support move");
    await driver.move(src.resolved.inner_path, dst.resolved.inner_path);
    return JSON.stringify({from, to, moved: true});
};
