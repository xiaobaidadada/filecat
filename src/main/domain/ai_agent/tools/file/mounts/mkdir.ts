import {ai_agent_params_type} from "../../ai_agent.tools";
import type {Ai_agent_tool_ctx} from "../../ai_agent.tools";
import {driver_of, resolve_mount_path} from "./common";

export const mount_mkdir_schema: ai_agent_params_type = {
    type: "function",
    function: {
        name: "mount_mkdir",
        description: "在网盘挂载内新建目录。",
        parameters: {
            type: "object",
            properties: {
                path: {type: "string", description: "要新建的目录绝对路径"},
            },
            required: ["path"],
        },
    },
};

export const mount_mkdir_tool = async (ctx: Ai_agent_tool_ctx, {path: target}: {path: string}) => {
    const {resolved} = resolve_mount_path(ctx, target, true);
    const driver = driver_of(ctx, resolved, true);
    await driver.mkdir(resolved.inner_path);
    return JSON.stringify({path: target, created: true});
};
