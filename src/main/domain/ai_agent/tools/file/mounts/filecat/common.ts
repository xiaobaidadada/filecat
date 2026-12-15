import type {Ai_agent_tool_ctx} from "../../../ai_agent.tools";
import {require_driver, resolve_local_path} from "../../../../../file/mount_adapter";
import {register_session_cleaner} from "../../../session/session_cleanup";
import type {TcpProxyDriver} from "../../../../../mount/driver/tcp_proxy_driver";

type FilecatMount = { driver: TcpProxyDriver; inner_path: string; };

/** session_id -> 这个会话用过的对端挂载，会话结束时通知对端清理 */
const session_mounts = new Map<string, Map<TcpProxyDriver, string>>();

/** 解析当前会话目录所在的 filecat 挂载，非 filecat 挂载直接报错 */
export function remote_filecat_mount(ctx: Ai_agent_tool_ctx): FilecatMount {
    // 只按会话配置的 cwd 找挂载，不使用 AI 传入的 cwd
    const resolved = resolve_local_path(ctx.cwd);
    if (!resolved.match || resolved.match.mount.driver !== "tcp_proxy") {
        throw new Error("current directory is not in a filecat mount");
    }
    const {driver} = require_driver(resolved.real_path);
    const mount: FilecatMount = {driver: driver as TcpProxyDriver, inner_path: resolved.inner_path};
    let used = session_mounts.get(ctx.session_id);
    if (!used) {
        used = new Map();
        session_mounts.set(ctx.session_id, used);
    }
    used.set(mount.driver, ctx.token);
    return mount;
}

// 会话结束时让对端清掉这个会话起的命令和后台进程
register_session_cleaner("filecat_command", async (session_id) => {
    const used = session_mounts.get(session_id);
    if (!used) return;
    session_mounts.delete(session_id);
    for (const [driver, token] of used) {
        await driver.kill_remote_session(token, session_id).catch(() => {});
    }
});
