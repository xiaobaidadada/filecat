import type {Ai_agent_tool_ctx} from "../../../ai_agent.tools";
import {require_driver, resolve_local_path} from "../../../../../file/mount_adapter";
import {FileDriver} from "../../../../../mount/driver/file_driver";

/** 支持远程命令的驱动：SFTP 走 exec 通道 */
export interface RemoteCommandSupport {
    driver: FileDriver;
    inner_path: string;
    remote_root: string;
}

/**
 * 判断当前会话目录所在的挂载是否支持远程执行命令。
 *
 * 只认 SFTP 驱动（走 open_command 的 exec 通道）；
 * filecat 挂载走 filecat/ 下那套 filecat_command_*，其他网盘没有「远端主机」的概念，直接拒绝。
 */
export function remote_command_support(ctx: Ai_agent_tool_ctx): RemoteCommandSupport {
    // 只按会话配置的 cwd 找挂载，不使用 AI 传入的 cwd
    const resolved = resolve_local_path(ctx.cwd);
    if (!resolved.match) {
        throw new Error("current directory is not in a mount");
    }
    const {driver, match} = require_driver(resolved.real_path);
    // filecat 挂载走 filecat_command_* 那套，不走这里
    if (match.mount.driver !== "sftp" || typeof driver.open_command !== "function") {
        throw new Error(`this mount (${match.mount.driver}) does not support remote command execution`);
    }
    return {
        driver,
        inner_path: resolved.inner_path,
        remote_root: match.mount.root_dir || "/",
    };
}


