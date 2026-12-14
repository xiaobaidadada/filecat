import type {Ai_agent_tool_ctx} from "../../ai_agent.tools";
import {resolve_mount_path} from "./common";
import {require_driver} from "../../../../file/mount_adapter";
import {FileDriver} from "../../../../mount/driver/file_driver";

/** 支持远程命令的驱动：SFTP 走 exec 通道，filecat 挂载走对端 shell */
export interface RemoteCommandSupport {
    driver: FileDriver;
    inner_path: string;
    remote_root: string;
}

/**
 * 判断当前会话目录所在的挂载是否支持远程执行命令。
 *
 * 只认实现了 open_command 的驱动，目前是 SFTP 和 filecat(tcp_proxy) 挂载；
 * 其他网盘没有「远端主机」的概念，直接拒绝。
 */
export function remote_command_support(ctx: Ai_agent_tool_ctx): RemoteCommandSupport {
    const dir = resolve_mount_path(ctx, ctx.cwd || "");
    const {driver, match} = require_driver(dir.resolved.real_path);
    if (typeof driver.open_command !== "function") {
        throw new Error(`this mount (${match.mount.driver}) does not support remote command execution`);
    }
    return {
        driver,
        inner_path: dir.resolved.inner_path,
        remote_root: match.mount.root_dir || "/",
    };
}

/** 挂载点内相对路径 → 远端绝对路径，与 SFTP 驱动内部的 abs() 一致 */
export function to_remote_path(inner_path: string, root_dir: string): string {
    const inner = String(inner_path ?? "").replace(/^\/+/, "");
    const root = root_dir || "/";
    if (!inner) return root;
    return root.endsWith("/") ? root + inner : `${root}/${inner}`;
}
