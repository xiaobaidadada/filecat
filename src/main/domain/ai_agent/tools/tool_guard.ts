import {UserAuth} from "../../../../common/req/user.req";
import type {ToolGuard} from "../tool_guard";
import {check_tool_auth, check_tool_path, ConfirmCmd, ToolGuardContext} from "../tool_guard";

/**
 * 每个工具在调用前需要的入参归一与权限校验。
 *
 * 没登记的工具代表不需要守卫（例如纯计算类、只读挂载工具在内部 resolve_mount_path 里自己校验）。
 */
export const ai_agent_tools_guard: Record<string, ToolGuard> = {
    read_file: check_read,
    list_files: check_read,
    read_image: check_read_image,
    search_in_files: check_read,

    exec_cmd: check_exec_cmd,
    exec_cmd_background: check_exec_cmd,

    // 远端命令执行与本地 exec_cmd 同一套规则：参数校验 + 执行前向用户确认，只是执行目标是挂载对端
    command_start: check_remote_command,
    filecat_command: check_remote_command,
    filecat_command_bg: check_remote_command,
    // 向远端命令的 stdin 写内容 / 终止远端命令，都会影响远端的进程，同样要确认
    command_write: check_remote_command_io,
    command_stop: check_remote_command_io,

    edit_file: check_write,
    create_fs_entry: check_write,
    rename_file: check_rename,
};

function check_read(ctx: ToolGuardContext): void {
    check_tool_path(ctx);
}

/** read_image 支持直接传 data url，那种情况不是路径 */
function check_read_image(ctx: ToolGuardContext): void {
    if (String(ctx.args.path ?? "").startsWith("data:")) return;
    check_tool_path(ctx);
}

function check_write(ctx: ToolGuardContext): void {
    check_tool_path(ctx);
    check_tool_auth(ctx, UserAuth.filecat_file_context_update_upload_created_copy_decompression);
}

function check_rename(ctx: ToolGuardContext): void {
    check_tool_path(ctx);
    check_tool_auth(ctx, UserAuth.filecat_file_delete_cut_rename);
}

/** 命令参数必填校验 */
function require_command(cmd: unknown, cwd: unknown): void {
    if (!cmd || !String(cmd).trim()) throw new Error("command is required");
    if (!cwd || !String(cwd).trim()) throw new Error("cwd is required");
}

/** 本机命令：cwd 归一 + 执行前确认 */
async function check_exec_cmd(ctx: ToolGuardContext, confirm_cmd: ConfirmCmd): Promise<void> {
    ctx.args.cwd = ctx.args.cwd || ctx.cwd || process.cwd();
    require_command(ctx.args.cmd, ctx.args.cwd);
    await confirm_cmd(ctx.args.cmd);
}

/** 远端命令：参数必填 + 执行前确认，cwd 是远端主机路径不做本地归一 */
async function check_remote_command(ctx: ToolGuardContext, confirm_cmd: ConfirmCmd): Promise<void> {
    require_command(ctx.args.command, ctx.args.cwd);
    await confirm_cmd(ctx.args.command);
}

/** 操作已有的远端命令会话（写 stdin / 终止）：session_id 必填 + 确认 */
async function check_remote_command_io(ctx: ToolGuardContext, confirm_cmd: ConfirmCmd): Promise<void> {
    const session_id = ctx.args.session_id;
    if (!session_id || !String(session_id).trim()) throw new Error("session_id is required");
    const input = ctx.args.input;
    const desc = input === undefined ? `stop ${session_id}` : `write to ${session_id}: ${String(input)}`;
    await confirm_cmd(desc);
}
