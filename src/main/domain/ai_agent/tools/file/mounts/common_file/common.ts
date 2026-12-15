import * as path from "path";
import type {Ai_agent_tool_ctx} from "../../../ai_agent.tools";
import {userService} from "../../../../../user/user.service";
import {require_driver, resolve_local_path} from "../../../../../file/mount_adapter";

/**
 * 网盘挂载工具共用的路径处理。
 *
 * 所有工具都必须先过 resolve_mount_path：先做用户权限校验，再确认路径落在挂载内，
 * 任一不满足就直接抛错，调用方不需要再判断。
 */

/** 相对路径才按会话 cwd 补成绝对路径 */
export function abs_of(ctx: Ai_agent_tool_ctx, p: string): string {
    if (!p) return p;
    if (path.isAbsolute(p)) return p;
    return ctx.cwd ? path.join(ctx.cwd, p) : p;
}

/**
 * 解析工具参数里的路径。
 * 无权限抛 "path is invalid"，只读目录的写操作抛 "path is only read"，
 * 不是挂载路径抛 not in a mount。
 *
 * @param ctx
 * @param p
 * @param write 是否写操作，写操作会额外校验用户只读目录
 */
export function resolve_mount_path(
    ctx: Ai_agent_tool_ctx,
    p: string,
    write = false,
) {
    const abs = abs_of(ctx, p);
    if (!abs || !path.isAbsolute(abs)) throw new Error("mount access path is invalid");
    // 用户权限校验：路径必须在用户可访问目录内
    userService.check_user_path(ctx.token, abs, true);
    if (write) {
        // 用户只读目录不允许写
        userService.check_user_only_path(ctx.token, abs, true);
    }
    // 挂载解析：不挂载的路径不能用这些工具
    const resolved = resolve_local_path(abs);
    if (!resolved.match) {
        throw new Error(`"${p}" is not in a mount, use local file tools instead`);
    }
    return {abs, resolved};
}

/** 取驱动实例，写操作时再拦一次只读挂载 */
export function driver_of(
    ctx: Ai_agent_tool_ctx,
    resolved: ReturnType<typeof resolve_local_path>,
    write = false,
) {
    const {driver, match} = require_driver(resolved.real_path);
    if (write && match.mount.readonly) {
        throw new Error("this mount is read only");
    }
    return driver;
}
