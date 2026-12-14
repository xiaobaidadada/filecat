import {ai_agent_params_type} from "../../ai_agent.tools";
import type {Ai_agent_tool_ctx} from "../../ai_agent.tools";
import {resolve_mount_path} from "./common";
import {require_driver} from "../../../../file/mount_adapter";

export const mount_exec_schema: ai_agent_params_type = {
    type: "function",
    function: {
        name: "mount_exec",
        description: "在 SSH 挂载的远端主机上执行一条 shell 命令并返回输出。只有 SSH 类挂载可用。",
        parameters: {
            type: "object",
            properties: {
                command: {type: "string", description: "要执行的 shell 命令"},
                cwd: {
                    type: "string",
                    description: "远端主机上的绝对路径，即命令的工作目录。必须是远端真实路径，不是本地挂载路径",
                },
                timeout: {type: "number", description: "超时毫秒数，默认 120000"},
            },
            required: ["command", "cwd"],
        },
    },
};

export const mount_exec_tool = async (
    ctx: Ai_agent_tool_ctx,
    {command, cwd, timeout}: {command: string; cwd: string; timeout?: number},
) => {
    if (!command || !String(command).trim()) {
        throw new Error("command is required");
    }
    if (!cwd || !String(cwd).trim()) {
        throw new Error("cwd is required");
    }
    // 只用会话目录做权限和挂载校验，cwd 是远端路径，不参与本地路径解析
    const dir = resolve_mount_path(ctx, ctx.cwd || "");
    const {driver, match} = require_driver(dir.resolved.real_path);
    // 只有远端本身是一台可登录主机的驱动才能执行命令
    if (match.mount.driver !== "sftp" || typeof driver.exec !== "function") {
        throw new Error(`this mount (${match.mount.driver}) does not support remote command execution`);
    }
    const remote_dir = String(cwd).trim();
    const result = await driver.exec(String(command), remote_dir, timeout);
    return JSON.stringify({
        command,
        cwd: remote_dir,
        code: result.code,
        stdout: result.stdout,
        stderr: result.stderr,
        timed_out: result.timed_out,
    });
};
