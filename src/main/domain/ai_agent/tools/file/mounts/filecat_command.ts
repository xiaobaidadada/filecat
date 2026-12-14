/**
 * filecat 挂载（内网穿透）专用的远程命令工具。
 *
 * 对端 FileCat 的 pty-shell 不是真 shell，跑不了 &、管道、引号这些语法，
 * 所以不复用 exec_cmd / command_start 那一套，单独提供这一组：
 * 请求发到对端的 WS 接口（走 forward_mount 转发），
 * 由对端用自己真实 shell 的 SystemUtil.command 执行。
 *
 * 对端连接断开时，对端会把这条连接起的命令和后台进程全部清掉。
 */
import {ai_agent_params_type} from "../../ai_agent.tools";
import type {Ai_agent_tool_ctx} from "../../ai_agent.tools";
import {require_driver} from "../../../../file/mount_adapter";
import {register_session_cleaner} from "../../session/session_cleanup";
import {resolve_mount_path} from "./common";
import type {TcpProxyDriver} from "../../../../mount/driver/tcp_proxy_driver";

type FilecatMount = { driver: TcpProxyDriver; inner_path: string; };

/** session_id -> 这个会话用过的对端挂载，会话结束时通知对端清理 */
const session_mounts = new Map<string, Map<TcpProxyDriver, string>>();

/** 解析当前会话目录所在的 filecat 挂载，非 filecat 挂载直接报错 */
export function remote_filecat_mount(ctx: Ai_agent_tool_ctx): FilecatMount {
    const {resolved} = resolve_mount_path(ctx, ctx.cwd || "");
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

export const filecat_command_schema: ai_agent_params_type = {
    type: "function",
    function: {
        name: "filecat_command",
        description: [
            "在 filecat 挂载的对端主机上执行一条命令，命令执行完才返回。",
            "命令由对端的真实 shell 执行，&、管道、引号、多参数都正常。",
            "适合一次性命令；长跑或持续输出的命令用 filecat_command_bg。",
        ].join("\n"),
        parameters: {
            type: "object",
            properties: {
                command: {type: "string", description: "要执行的命令"},
                timeout: {
                    type: "number",
                    description: "超时毫秒数，超时会终止命令；不传则不限制耗时",
                },
            },
            required: ["command"],
        },
    },
};

export const filecat_command_tool = async (
    ctx: Ai_agent_tool_ctx,
    {command, timeout}: {command: string; timeout?: number},
) => {
    if (!command || !String(command).trim()) {
        throw new Error("command is required");
    }
    const {driver, inner_path} = remote_filecat_mount(ctx);
    const res = await driver.exec_command(inner_path, String(command), ctx.token, {
        session_id: ctx.session_id,
        timeout,
        extra_env: ctx.command_env,
    });
    if (res.error) {
        throw new Error(res.error);
    }
    return res.output;
};

export const filecat_command_bg_schema: ai_agent_params_type = {
    type: "function",
    function: {
        name: "filecat_command_bg",
        description: [
            "在 filecat 挂载的对端主机上后台启动一条命令，立即返回 pid，命令继续运行。",
            "用 filecat_command_output 读输出，用 filecat_command_kill 终止。",
        ].join("\n"),
        parameters: {
            type: "object",
            properties: {
                command: {type: "string", description: "要执行的命令"},
            },
            required: ["command"],
        },
    },
};

export const filecat_command_bg_tool = async (
    ctx: Ai_agent_tool_ctx,
    {command}: {command: string},
) => {
    if (!command || !String(command).trim()) {
        throw new Error("command is required");
    }
    const {driver, inner_path} = remote_filecat_mount(ctx);
    const info = await driver.exec_command_background(inner_path, String(command), ctx.token, {
        session_id: ctx.session_id,
        extra_env: ctx.command_env,
    });
    return JSON.stringify(info, null, 2);
};

export const filecat_command_list_schema: ai_agent_params_type = {
    type: "function",
    function: {
        name: "filecat_command_list",
        description: "列出 filecat 挂载的对端主机上由本会话启动的后台命令。",
        parameters: {
            type: "object",
            properties: {},
            required: [],
        },
    },
};

export const filecat_command_list_tool = async (ctx: Ai_agent_tool_ctx) => {
    const {driver} = remote_filecat_mount(ctx);
    const list = await driver.list_background_processes(ctx.token, ctx.session_id);
    return JSON.stringify(list, null, 2);
};

export const filecat_command_output_schema: ai_agent_params_type = {
    type: "function",
    function: {
        name: "filecat_command_output",
        description: "读取 filecat 挂载的对端主机上某个后台命令的输出。",
        parameters: {
            type: "object",
            properties: {
                pid: {type: "number", description: "filecat_command_bg 返回的 pid"},
            },
            required: ["pid"],
        },
    },
};

export const filecat_command_output_tool = async (
    ctx: Ai_agent_tool_ctx,
    {pid}: {pid: number},
) => {
    const {driver} = remote_filecat_mount(ctx);
    const res = await driver.get_background_process_output(ctx.token, pid);
    return JSON.stringify(res, null, 2);
};

export const filecat_command_kill_schema: ai_agent_params_type = {
    type: "function",
    function: {
        name: "filecat_command_kill",
        description: "终止 filecat 挂载的对端主机上某个后台命令（含其子进程）。",
        parameters: {
            type: "object",
            properties: {
                pid: {type: "number", description: "filecat_command_bg 返回的 pid"},
            },
            required: ["pid"],
        },
    },
};

export const filecat_command_kill_tool = async (
    ctx: Ai_agent_tool_ctx,
    {pid}: {pid: number},
) => {
    const {driver} = remote_filecat_mount(ctx);
    const res = await driver.kill_background_process(ctx.token, pid);
    return res?.message || `已关闭进程 pid=${pid}`;
};

// 会话结束时让对端清掉这个会话起的命令和后台进程
register_session_cleaner("filecat_command", async (session_id) => {
    const used = session_mounts.get(session_id);
    if (!used) return;
    session_mounts.delete(session_id);
    for (const [driver, token] of used) {
        await driver.kill_remote_session(token, session_id).catch(() => {});
    }
});
