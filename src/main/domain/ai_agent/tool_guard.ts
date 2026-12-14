import * as path from "path";
import {userService} from "../user/user.service";
import {UserAuth, UserData} from "../../../common/req/user.req";
import {ai_agent_tools_guard} from "./tools/tool_guard";
import {wss_interface} from "../../../common/frame/type";

/**
 * 工具调用的入参归一与权限校验。
 *
 * 每个工具在 tools 下的定义里声明自己的 guard（见 Ai_agent_tool_guard），
 * 这里只负责按顺序跑一遍，不再按工具名写 switch。
 */
export type ToolGuardContext = {
    user_id: string;
    user: UserData;
    token?: string;
    cwd: string;
    args: any;
    session_id?: string;
    tool_call_id?: string;
    wss?: wss_interface;
};

/** 本机命令执行前向用户确认，需要确认时抛 AskUserPending */
export type ConfirmCmd = (cmd: string) => Promise<void>;

export type ToolGuard = (ctx: ToolGuardContext, confirm_cmd: ConfirmCmd) => void | Promise<void>;

/** 相对路径按会话 cwd 补成绝对路径，就地改 args */
export function resolve_tool_path(ctx: ToolGuardContext, key = "path"): void {
    if (ctx.cwd != null && !path.isAbsolute(ctx.args[key])) {
        ctx.args[key] = path.join(ctx.cwd, ctx.args[key]);
    }
}

/** 路径必须落在用户可访问目录内 */
export function check_tool_path(ctx: ToolGuardContext, key = "path"): void {
    resolve_tool_path(ctx, key);
    userService.check_user_path_by_user_id(ctx.user_id, ctx.args[key]);
}

/** 需要某个功能权限 */
export function check_tool_auth(ctx: ToolGuardContext, auth: UserAuth): void {
    userService.check_user_auth_by_user_id(ctx.user_id, auth, {auto_throw: true, root_check: true});
}

/**
 * 执行工具的守卫：工具自己声明了 guard 就跑，没声明代表不需要额外校验。
 * 挂载类工具的路径校验在各自的 resolve_mount_path 里做，这里不重复。
 */
export async function run_tool_guard(tool_name: string, ctx: ToolGuardContext, confirm_cmd: ConfirmCmd): Promise<void> {
    await ai_agent_tools_guard[tool_name]?.(ctx, confirm_cmd);
}
