import {Response} from "express";
import {userService} from "../user/user.service";
import {settingService} from "../setting/setting.service";
import os from "os";
import {ai_agentService} from "./ai_agent.service";
import {llmPostStream} from "./llm_request";
import {UserAuth, UserData} from "../../../common/req/user.req";
import {shellServiceImpl} from "../shell/shell.service";
import {exec_type} from "pty-shell";
import * as path from "path";
import {get_error_str, StringUtil} from "../../../common/StringUtil";
import {createParser} from 'eventsource-parser';
import {ai_tools_search_docs} from "./tools/doc/search_docs"; // 引入库
import {set_command_env_schema} from "./tools/session/set_command_env";
import {CmdType, WsData} from "../../../common/frame/WsData";
import {WsUtil} from "../../../common/frame/ws.server";
import {
    ai_agent_Item,
    ai_agent_item_dotenv,
    ai_agent_message_item,
    ai_agent_message_list,
    ai_agent_content,
    getContentAsString,
    ai_docs_setting_param,
    ai_agent_tool_call_item,
    ai_system_prompt_item
} from "../../../common/req/filecat.ai.pojo";
import {wss_interface} from "../../../common/frame/type";
import {FileUtil} from "../file/FileUtil";
import {pick_model_schema} from "./tools/session/pick_next_model";
import {backgroundProcessManager} from "./background_process.manager";
import {AskUserPending} from "./ask_user.pending";
import {create_update_llm_prompt_schema} from "./tools/session/update_llm_prompt";
import {is_image_tool_result, read_image_schema} from "./tools/file/read_image";
import {aiAgentMemoryService} from "./ai_agent.memory";
import {cleanup_session} from "./tools/session/session_cleanup";
import {
    Ai_agentTools,
    Ai_agentTools_type,
    ai_agent_params_type,
    ai_tools,
    mount_filecat_tools,
    mount_ssh_tools,
    mount_tools
} from "./tools/ai_agent.tools";

/** on_msg 回调的参数结构：支持分块序号、消息类型等，让前端可以分多个独立气泡渲染 */
export interface ChatMsgPayload {
    /** 文本内容片段 */
    text: string;
    /** 当前消息块在本次聊天中的序号（从 0 开始递增），前端用它区分不同气泡 */
    chunk_index: number;
    tool_call_ends?: ai_agent_tool_call_item[];
    /**
     * 临时状态提示（如「正在调用 xxx 工具」）。
     * 仅用于前端消除等待期无反馈的问题，不会写入 assistantMessage.content，
     * 也不会进入下一轮 LLM 上下文，避免污染对话历史。
     */
    notice?: boolean;
}

export interface on_end_param {
    once_messages_list?: ai_agent_message_item[],
    _interrupted?: boolean,
    /** 本轮真实 token 用量（仅有 usage_request_param 时存在） */
    token_stats?: { input_tokens?: number; output_tokens?: number }
}

/**
 * 把工具调用结果包装成统一的 JSON 结构。
 *
 * 模型侧拿到的 tool 消息统一是 {success, duration_ms, result | error}，
 * 这样它能稳定解析结果、也能感知每次调用耗时。
 * 本轮实时执行和历史重放都走这里，避免两种路径给模型不同格式。
 */
export function tool_message_content(param: {
    success: boolean;
    duration_ms?: number;
    result?: string;
    error?: string;
}): string {
    return JSON.stringify(param, null, 2);
}

/** 会话目录所在网盘挂载的摘要信息，用于 system prompt 展示 */
export interface MountPromptInfo {
    mount_path: string;
    driver: string;
    driver_name: string;
    credential_note?: string;
    account_note?: string;
    note?: string;
    readonly?: boolean;
    root_dir?: string;
    /** 会话目录在网盘（远端）侧的实际绝对路径，SSH 挂载执行命令时直接用它作为 cwd */
    remote_cwd?: string;
}

export interface ChatOptions {
    originMessages: ai_agent_message_list;
    token?: string;
    user_id: string;
    controller: AbortController;
    /** 流式消息回调，携带分块序号、消息类型等，前端据此创建独立气泡 */
    on_msg: (payload: ChatMsgPayload) => void;
    on_end: (stats?: on_end_param) => void;
    sys_prompt?: string;
    sys_prompt_id?: string; // 系统提示词 ID（通过 index 标识）
    cwd?: string;
    /**
     * 会话目录落在网盘挂载内时的挂载信息。
     * 有值时 system prompt 会说明当前在网盘内，并注册驱动级文件操作工具；
     * 为空表示普通本地目录，行为与原来一致。
     */
    mount_prompt?: MountPromptInfo;
    /** 当前会话 ID，用于后台进程等需要关联会话的功能 */
    session_id?: string;
    /** 可动态传入的 AI 模型配置，不传则使用全局 ai_config */
    aiConfig?: ai_agent_Item;
    /** 可动态传入的环境变量配置，不传则使用全局 ai_config_env */
    aiEnv?: ai_agent_item_dotenv;
    tools?: ai_agent_params_type[]
    wss?: wss_interface
    /**
     * 可选的“本轮消息列表”共享引用。
     * 若外部传入一个数组，则 chat() 内部会直接使用该数组（替代内部新建的 once_messages_list），
     * 每轮流式产出的内容会持续 push 到该数组上，外部可实时读取当前最新内容，
     * 用于“切换/刷新页面后切回正在执行的会话，能展示尚未落盘的实时内容”。
     */
    once_messages_list?: ai_agent_message_item[];
}

const t1 = "支持输出 ```mermaid  和 ```svg ,```smm-mind 三种种方案画图显示，mermaid优先使用，因为输出的文字描述体积比较小，画泳道图什么的比较方便，smm-mind支持的格式是SimpleMindMap的思维导图。"

/**
 * 把命令环境变量渲染成一段提示词，让 AI 知道自己执行命令时带着哪些变量。
 * 没配就返回空串，不往系统提示词里塞无用内容。
 *
 * 值里的换行会破坏提示词排版，统一压成空格。
 */
function command_env_desc(command_env?: Record<string, string>): string {
    if (!command_env) return "";
    const entries = Object.entries(command_env);
    if (entries.length === 0) return "";
    const lines = entries.map(([k, v]) => `  ${k}=${String(v).replace(/[\r\n]+/g, " ")}`);
    return [
        "AI 执行命令时会额外注入以下环境变量（覆盖到子进程环境上，优先级高于系统已有的同名变量）：",
        ...lines,
        "如果你需要通过环境变量传递配置，直接用即可，不需要再在命令里手工设置这些变量。",
    ].join("\n");
}

/**
 * 把会话目录所在的网盘挂载渲染成一段提示词。
 * 没命中挂载时返回空串，本地目录的行为完全不变。
 */
function mount_prompt_desc(mount?: MountPromptInfo): string {
    if (!mount) return "";
    const parts: string[] = [];
    parts.push(`当前会话目录位于网盘挂载内：挂载点 ${mount.mount_path}，驱动 ${mount.driver_name}（${mount.driver}）。`);
    if (mount.root_dir) parts.push(`该挂载在网盘侧的根目录是 ${mount.root_dir}。`);
    if (mount.note) parts.push(`挂载备注：${mount.note}。`);
    if (mount.credential_note) parts.push(`凭据：${mount.credential_note}。`);
    if (mount.account_note) parts.push(`账号：${mount.account_note}。`);
    if (mount.readonly) parts.push("该挂载为只读模式，只能读取和下载，任何写入操作都会失败。");
    parts.push(
        "网盘里的文件在本地只是空壳，必须用挂载专用工具访问，不能用 read_file / list_files / edit_file / exec_cmd 等本地文件工具：",
        "  mount_list_dir      列目录",
        "  mount_read_file     读文本文件",
        "  mount_write_file    写文本文件（覆盖或新建）",
        "  mount_mkdir         新建目录",
        "  mount_remove        删除文件或目录",
        "  mount_move          移动 / 重命名",
        "  mount_copy          复制",
        "这些工具的 path 一律填绝对路径，只支持文本内容，二进制文件不做处理。",
    );
    // 远端是可登录主机时可以起命令会话
    if (mount.driver === "sftp" || mount.driver === "tcp_proxy") {
        parts.push(
            "该挂载的远端是一台可登录主机，可以用命令会话执行命令，生命周期与本次调用无关：",
            "  command_start   启动命令，立即返回 session_id，命令继续在后台运行",
            "  command_read    读取自上次读取之后的新输出，没有新输出时最多等 wait_timeout 毫秒",
            "  command_write   向命令的 stdin 写输入（交互式程序用）",
            "  command_stop    终止命令",
            "持续输出（tail -f、journalctl -f、docker logs -f）和交互式程序都用这套工具，不要试图等它自己结束。",
        );
        if (mount.driver === "sftp") {
            if (mount.remote_cwd) {
                parts.push(
                    `当前目录在远端主机上的实际路径是 ${mount.remote_cwd}；本地挂载点 ${mount.mount_path} 对应远端根目录 ${mount.root_dir}。`,
                );
            }
            parts.push(
                "command_start 的 cwd 必填，填远端主机上的真实绝对路径（如上面的路径），不能填本地挂载路径。",
                "命令里的路径同样用远端绝对路径；不要用本机的 exec_cmd 去操作远端。",
            );
        } else {
            // filecat 对端是另一个 filecat，它的 shell 根目录是它自己的用户根目录
            if (mount.remote_cwd !== undefined) {
                parts.push(
                    `当前目录在对端用户根目录下的路径是 ${mount.remote_cwd}；本地挂载点 ${mount.mount_path}。`,
                );
            }
            parts.push(
                "该挂载对端是一个 FileCat 服务，command_start 的 cwd 必填，填上面对端用户根目录下的那个路径，不要填本机盘符路径。",
                "命令在对端 FileCat 所在的主机上执行。",
                "也可以用 filecat_command / filecat_command_bg 直接在对端执行命令，"
                + "它们的 cwd 必填，填对端机器上的真实绝对路径（如上面的路径），不能填本地挂载路径。",
            );
        }
    } else if (mount.driver === "ftp") {
        parts.push("该挂载不支持执行命令，也不要试图用本机的 exec_cmd / exec_cmd_background 去操作远端。");
    }
    return parts.join("\n");
}

/**
 * 把当前会话正在运行的后台进程渲染成一段提示词。
 *
 * 每轮对话都重新读取，保证 AI 看到的是最新状态 —— 进程可能在上一轮之后
 * 已经退出，或是在上一轮里刚被启动。没有进程时返回空串。
 */
function build_background_process_desc(session_id?: string): string {
    const processes = backgroundProcessManager.listProcesses(
        session_id && session_id !== "unknown" ? session_id : undefined
    );
    if (processes.length === 0) return "";
    const lines = processes.map((p) => {
        const cmd = p.cmd.replace(/[\r\n]+/g, " ");
        return `  pid=${p.pid} running=${p.running ? "是" : "否"} cwd=${p.cwd} 命令=${cmd}`;
    });
    return [
        "当前会话正在运行的后台进程（由 exec_cmd_background 启动）：",
        ...lines,
        "如果要查看某个进程的输出内容，使用 get_background_process_output 工具并传入对应 pid；" +
        "要关闭某个进程，使用 kill_background_processes 工具并传入对应 pid。",
    ].join("\n");
}

/**
 * 找出会话历史里最后一个带 tool_call_ends 的 assistant 片段。
 *
 * 用于确认后恢复：confirmAsk 把工具结果直接写进了文件，
 * 续跑时需要把这些结果推给前端，否则工具卡片要等本轮结束才出现。
 */
function find_restored_tool_ends(messages: ai_agent_message_list): any[] {
    let last: any[] = [];
    for (const msg of messages) {
        for (const part of (msg.content_list ?? [])) {
            if (part.tool_call_ends?.length) last = part.tool_call_ends;
        }
        if (msg.tool_call_ends?.length) last = msg.tool_call_ends;
    }
    return last;
}

/**
 * 找出第一条还没确认的 ask_user 卡片。
 * 只要存在，就说明会话被暂停在某个确认上，不能继续对话。
 */
function find_unconfirmed_ask(messages: ai_agent_message_list | undefined): ai_agent_message_item | null {
    if (!messages?.length) return null;
    for (const msg of messages) {
        const parts = msg.content_list?.length ? msg.content_list : [msg];
        for (const part of parts) {
            if (part.message_type === 'ask_user' && part.ask_user && part.ask_user.confirmed !== true) {
                return msg;
            }
        }
    }
    return null;
}

/**
 * 从 LLM 错误响应体中提取错误码。
 *
 * 各家格式不统一（OpenAI `error.code`、部分网关 `code`、豆包 `error.type`），
 * 这里按优先级取第一个非空字符串，取不到返回空串，由调用方决定怎么处理。
 */
export function parse_llm_error_code(text: string): string {
    let json: any;
    try {
        json = JSON.parse(text);
    } catch {
        // 非 JSON 响应体不可能带结构化错误码，但可能是纯文本错误描述
        return "";
    }
    const code = json?.error?.code ?? json?.code ?? json?.error?.type ?? json?.type;
    return typeof code === "string" ? code : "";
}

/**
 * 从 LLM 错误响应体中提取可读的错误描述。
 *
 * 取不到具体 message 时退回整段原文，保证用户至少能看到原始信息。
 */
export function extract_llm_error_message(text: string): string {
    try {
        const json = JSON.parse(text);
        const msg = json?.error?.message ?? json?.message ?? json?.error?.msg;
        if (typeof msg === "string" && msg) return msg;
    } catch {
        // 非 JSON 就是纯文本错误，直接返回原文
    }
    return text;
}

/**
 * 上下文超限的错误码。各家命名基本一致，这里统一一个常量，
 * 避免在判断处散落魔法字符串。
 */
const CONTEXT_LENGTH_EXCEEDED = "context_length_exceeded";

export class ChatCore {

    /**
     * 命令执行前向用户确认。
     *
     * 返回三种结果：
     *  - 'allow'：直接允许（免确认配置 / 无 wss 连接 / 会话已开自动允许），命令立即执行
     *  - 'pending'：需要用户确认。此时把一条 ask_user 消息写进本轮消息列表，本轮到此结束
     *               （_interrupted = true）。用户下次确认后，命令会作为新一轮重新发起。
     *
     * 注意：这里不做任何等待、不存内存状态 —— 确认结果完全靠持久化的消息传递，
     * 所以重启、刷新之后依然可以继续确认。
     *
     * @param session_id 当前会话 ID（用于判断该会话是否开启了命令免确认）
     */
    private async waitForCmdConfirm(user_id: string, cmd: string, wss?: wss_interface, session_id?: string): Promise<'allow' | 'pending'> {
        // 如果 dotenv 配置了直接执行，或者没有 wss 连接，跳过确认
        if (ai_agentService.opened_ai_config_env?.allow_exec_cmd_directly || wss == null) {
            return 'allow';
        }

        if (session_id) {
            const session = await aiAgentMemoryService.get_session(user_id, session_id);
            // 该会话开启了“命令免确认”（cmd_auto_allow），直接允许
            if (session?.cmd_auto_allow) {
                return 'allow';
            }
        }

        return 'pending';
    }

    // 检测权限 补充参数
    private async permission_test(user_id: string, user: UserData, toolName: string, args: any, cwd: string, token?: string, wss?: wss_interface, session_id?: string, on_msg?: (m: any) => void, tool_call_id?: string) {
        switch (toolName) {
            case "exec_cmd_background":
            case "exec_cmd": {
                args.cwd = args.cwd || cwd || process.cwd()// 默认这个就是允许的 工作目录 一次性的不会变得
                // 不对命令做用户设置的命令检测了，因为ai执行的不仅仅是命令而是一个bash脚本，暂时无法高质量的有效限制脚本使用的所有风险语
                // 执行命令前需要用户确认
                // todo 未来添加对bash pwsh cmd 的语法树解析 目前没有好用的开源库以后应该会有
                const confirm = await this.waitForCmdConfirm(user_id, args.cmd, wss, session_id);
                if (confirm === 'pending') {
                    // 暂停：这条 tool_call 已经发在 assistant 消息里，暂时不给结果。
                    // 落盘后用户确认，下一轮会检测到这个悬空的 tool_call 并真正执行它。
                    throw new AskUserPending({
                        role: "assistant",
                        message_type: "ask_user",
                        content: "",
                        _interrupted: true,
                        ask_user: {
                            ask_id: `confirm_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
                            kind: "confirm_cmd",
                            cmd: args.cmd,
                            title: "",
                            fields: [],
                            confirmed: false,
                        },
                    }, tool_call_id ? [tool_call_id] : []);
                }
                break;
            }

            case "list_files":
            case "read_file":
            case "read_image":
            case "search_in_files":
                if (cwd != null && !path.isAbsolute(args.path)) {
                    args.path = path.join(cwd, args.path);
                }
                // read_image 支持直接传 data url 文本，那种情况不是路径，无需校验
                if (toolName !== "read_image" || !String(args.path ?? "").startsWith("data:")) {
                    userService.check_user_path_by_user_id(user_id, args.path);
                }
                break;

            case "edit_file":
            case "create_fs_entry":
            case "rename_file":
                if (cwd != null && !path.isAbsolute(args.path)) {
                    args.path = path.join(cwd, args.path);
                }
                userService.check_user_path_by_user_id(user_id, args.path);
                if (toolName === "rename_file") {
                    userService.check_user_auth_by_user_id(
                        user_id,
                        UserAuth.filecat_file_delete_cut_rename,
                        {
                            auto_throw: true,
                            root_check: true
                        }
                    );
                } else {
                    userService.check_user_auth_by_user_id(
                        user_id,
                        UserAuth.filecat_file_context_update_upload_created_copy_decompression,
                        {
                            auto_throw: true,
                            root_check: true
                        }
                    );
                }
                break;

            // 网盘挂载工具自己用 userService.check_user_path 校验，这里不重复
            case "mount_list_dir":
            case "mount_read_file":
            case "mount_write_file":
            case "mount_mkdir":
            case "mount_remove":
            case "mount_move":
            case "mount_copy":
            case "command_start":
            case "command_read":
            case "command_write":
            case "command_stop":
                break;
        }

    }


    /**
     * 处理 "update_llm_prompt" 工具调用。
     * LLM 对当前会话进行总结后，调用本工具把总结内容写入所选的系统提示词列表项的
     * `llm_prompt` 字段（全局保存），并供之后的新会话沿用。
     *
     * 通过数组下标 index 来定位并更新列表项：
     * 每次调用都重新读取系统提示词数组，再按下标定位更新并保存，
     * 避免持有过期的对象引用，也更符合全局设置"按位置更新"的管理方式。
     *
     * @param index 系统提示词列表项的数组下标
     * @param args 工具参数 { content, note }
     * @returns { ok: 是否成功; message: 展示给 LLM 的提示信息 }
     */
    private handleUpdateLlmPrompt(index: number, args: any): { ok: boolean; message: string } {
        const content = (args?.content ?? "").trim();
        if (!content) {
            return {ok: false, message: "❌ 更新失败：content 不能为空。请把总结后的提示词内容传入 content 参数。"};
        }
        // 每次都重新读取系统提示词数组，按下标定位要更新的列表项
        const prompts = settingService.ai_system_prompts_get();
        if (index < 0 || index >= prompts.length) {
            return {ok: false, message: `❌ 更新失败：系统提示词下标 ${index} 越界（当前共 ${prompts.length} 项）。`};
        }
        // 通过下标更新对应列表项的 llm_prompt 内容
        prompts[index].llm_prompt = content;
        // 保存到全局设置
        try {
            settingService.ai_system_prompts_save(prompts);
        } catch (e: any) {
            return {ok: false, message: `❌ 更新失败：保存系统提示词时出错：${e?.message ?? e}`};
        }
        const message = `✅ 已成功更新所选系统提示词的"LLM编辑提示词"内容（将供之后的新会话沿用）。\n更新后的内容如下：\n\n${content}\n\n${args?.note ? `\n[备注] ${args.note}` : ""}`;
        return {ok: true, message};
    }

    /**
     * 根据系统提示词 ID（index）加载系统提示词，并解析 LLM 编辑配置。
     * 封装对 settingService 的读取与匹配逻辑，供 chat 方法复用。
     * @param sys_prompt_id 系统提示词 ID（通过 index 标识）
     * @returns 解析结果对象
     */
    private resolveSystemPromptConfig(sys_prompt_id?: string): {
        /** 已加载的系统提示词内容 */
        loadedSysPrompt: string;
        /** 是否启用 LLM 编辑提示词工具（所选系统提示词开启了 llm_prompt_enable 开关） */
        enableLlmEditPrompt: boolean;
        /** 注入到 update_llm_prompt 工具 description 中的编辑规则说明 */
        editPromptTip: string;
        /** 所选系统提示词在数组中的下标（供 update_llm_prompt 工具写回使用） */
        matchedPromptIndex: number;
        /** 所选系统提示词的 llm_prompt 初始内容 */
        matchedLlmPrompt: string;
    } {
        const result = {
            loadedSysPrompt: '',
            enableLlmEditPrompt: false,
            editPromptTip: '',
            matchedPromptIndex: -1,
            matchedLlmPrompt: ''
        };
        if (!sys_prompt_id) return result;

        const prompts = settingService.ai_system_prompts_get();
        const matchedIndex = prompts.findIndex(p => String(p.index) === sys_prompt_id);
        if (matchedIndex < 0) return result;

        const matched = prompts[matchedIndex];
        if (matched.prompt) {
            result.loadedSysPrompt = matched.prompt;
        }
        // 如果该系统提示词开启了 LLM 编辑开关（llm_prompt_enable），则为 LLM 注册"编辑当前会话提示词"工具
        if (matched.llm_prompt_enable) {
            result.matchedPromptIndex = matchedIndex;
            result.matchedLlmPrompt = matched.llm_prompt ?? '';
            result.enableLlmEditPrompt = true;
            result.editPromptTip = matched.llm_prompt_tip ?? '';
        }
        return result;
    }

    /**
     * 本轮内就地压缩消息（上下文超限时调用）。
     *
     * 与会话落盘阶段的 compressIfNeeded 有意区分开：
     *  - compressIfNeeded 处理的是「已结束轮次」的历史，裁剪 + 提取长期记忆；
     *  - 这里处理的是「尚未结束的本轮」workMessages，消息还没落盘，
     *    只能就地改数组，且必须保留 system 消息（含系统提示词与工具定义约束）。
     *
     * 规则：system 之后的消息里，前 2/3 合并成一条 assistant 摘要，
     * 保留最近 1/3 原样，这样刚刚产生的工具结果和结论不会丢。
     *
     * @param workMessages 本轮真正发给 LLM 的消息数组（会在原数组上修改）
     */
    private compress_in_turn_messages(workMessages: ai_agent_message_list) {
        // system 消息（可能不止一条）必须保留，压缩只针对其后的会话内容
        let head = 0;
        while (head < workMessages.length && workMessages[head].role === "system") {
            head++;
        }
        const body = workMessages.slice(head);
        // 消息太少压了也没意义，直接返回
        if (body.length < 3) return;

        const compress_end = Math.floor(body.length * 2 / 3);
        const dropped = body.slice(0, compress_end);
        const kept = body.slice(compress_end);

        // 摘要用文本形式呈现，并标注这是被压缩的历史，
        // 让模型知道这段是概括而非逐字记录，避免它引述细节时出错。
        const summary = dropped.map((m) => {
            const text = getContentAsString(m.content);
            const tool_info = m.tool_calls?.length
                ? `[调用工具: ${m.tool_calls.map((t) => t.function?.name).filter(Boolean).join(", ")}]`
                : "";
            return `[${m.role}] ${text}${tool_info}`;
        }).join("\n");

        const summaryMessage: ai_agent_message_item = {
            role: "assistant",
            content: `（以下是本轮对话前段的压缩摘要，原始消息因上下文超限已被合并，细节可能不完整）\n${summary}`,
        };

        // 原数组就地替换，保证外部持有的 workMessages 引用仍然有效
        workMessages.splice(head, body.length, summaryMessage, ...kept);
    }

    public async chat(options: ChatOptions) {
        // 有一条还没确认的 ask_user 卡片时不允许继续对话：
        // 必须先通过 ai_chat_confirm 把它确认掉，否则上下文里会同时存在
        // 「悬空的 tool_call」和「用户新消息」，模型无法正确处理。
        if (options.session_id) {
            const s = await aiAgentMemoryService.get_session(options.user_id, options.session_id);
            // todo 改为构建遍历的时候检测
            const unconfirmed = find_unconfirmed_ask(s?.messages);
            if (unconfirmed) {
                throw new Error("There are unconfirmed action cards. Please resolve them before continuing.");
            }
        }
        const {
            originMessages,
            token,
            user_id,
            controller,
            on_msg,
            on_end,
            sys_prompt,
            sys_prompt_id,
            cwd,
            mount_prompt,
            session_id,
            aiConfig,
            aiEnv,
            tools,
            once_messages_list: externalOnceMessagesList
        } = options;

        // 根据 sys_prompt_id（index）加载系统提示词，并解析 LLM 编辑提示词配置
        const promptConfig = this.resolveSystemPromptConfig(sys_prompt_id);
        const {
            loadedSysPrompt,
            enableLlmEditPrompt,
            editPromptTip,
            matchedPromptIndex
        } = promptConfig;

        // 当前系统提示词的 LLM 编辑内容（LLM 可编辑，写入到系统提示词列表项的 llm_prompt 字段）
        // 注意：该值可能被 update_llm_prompt 工具在执行过程中实时更新，因此在 tool 循环里是可变的
        let current_llm_edit_prompt = enableLlmEditPrompt ? promptConfig.matchedLlmPrompt : '';

        // 使用传入的配置，如果未传入则回退到全局变量
        const config = aiConfig ?? ai_agentService.opened_ai_config;
        const env = aiEnv ?? ai_agentService.opened_ai_config_env;

        if (!config) {
            throw new Error("API is not configured. Please set up a model API such as Doubao or OpenAI.");
        }
        let user_local_file_prompt = ""
        if (env.options_local_file_path_prompt_list?.length) {
            for (const p of env.options_local_file_path_prompt_list) {
                try {
                    user_local_file_prompt += (await FileUtil.readFileSync(p)).toString();
                } catch (e) {
                    console.log(`path_prompt_file提取失败`, e)
                }
            }
        }

        const user = userService.get_user_info_by_user_id(user_id);
        const rootPath = settingService.getFileRootPathById(user_id);

        // 构建 system 消息内容。参数 currentLlmEdit 为当前 LLM 编辑提示词内容，
        // 在 update_llm_prompt 工具更新后重新调用，可实时刷新注入的内容。
        const buildSystemContent = (currentLlmEdit: string) => `
filecat 当前软件用户当前所在的根目录是 ${rootPath}，
${cwd ? `当前会话设置的服务器工作目录（cwd）是 ${cwd} .` : ''}
当前系统登陆用户是 ${user.username}，用户的id为 ${user.user_id}，${user.note}。
当前 execPath 的位置是${process.execPath}。
当前会话id 为：${session_id}
${build_background_process_desc(session_id)}
${command_env_desc(env.command_env)}
${mount_prompt_desc(mount_prompt)}

你是一个服务器机器人，当前操作系统是 ${os.platform()}，
你的能力是控制电脑服务器，执行任何可以控制服务器的命令，实现高效的运维，写代码，服务器问答，智能电脑服务器的自动化助手。
你是一个实时求实，不弄虚作假，严格按照事实来回答问题，永远不会嘲讽，对用户非常有耐心的机器人。
回答用户要精炼，用最直白，最直接，最不绕弯子的方式回答用户。

你是开源项目filecat的一部分，项目地址 https://github.com/xiaobaidadada/filecat。
如果要使用tools，必须进行tools工具调用得到结果，要真的传入tool函数需要的参数，不要依据历史结论直接给用户猜测的结果。
如果你要执行后台命令，不允许使用nohup & 等bash语法来达到目的，必须使用内置的exec_cmd_background tool。
如果你要修改项目的代码，修改完有条件的话，可以进行最小动作的测试，但是不要启动堵塞前台的命令执行项目来测试。
除非用户需要你直接操作本地文件，否则选择文字输出的形式给用户。
当用户没有任何问题的时候，你只需要向用户表达你可以帮助用户就可以了。

filecat支持
1. Excalidraw json格式的文件，Excalidraw 的格式要求 appState 里必须有 scrollToContent 字段、zoom 等,以 .draw 后缀结尾。filecat有专门打开Excalidraw的编辑器。
2. markdown的输出渲染，还有专门的md所见即所得编辑器（.md结尾的文件）
如果你需要画图给用户，${t1}
项目安装了katex，还支持数学公式语法全支持显示，$...$、$$...$$、\\(...\\)、\\[...\\]，并支持 math、latex、katex 代码块。

${ai_agentService.docs_switch_get() ? ` 当你不了解某些知识的时候，直接使用search_docs工具函数来搜素本地知识库搜索相关资料，如果用到了知识库,需要给用户引用的知识库文件路径。` : ''}

${config.sys_prompt ?? ''}

${sys_prompt ?? ''}

${loadedSysPrompt ?? ''}

${enableLlmEditPrompt ? `
<!-- LLM_EDIT_PROMPT_START -->
【当前系统提示词的 LLM 动态内容（由你在对话中通过 update_llm_prompt 工具维护，可随时更新；更新后写入所选系统提示词的"LLM编辑提示词"中，供之后的新会话沿用）】
以下内容是你要维护的提示词，请作为本次对话的重要上下文参考。如需总结会话内容并更新这段提示词，请调用 update_llm_prompt 工具：
-----
${currentLlmEdit}
-----

<!-- LLM_EDIT_PROMPT_END -->
` : ''}

${user_local_file_prompt}
`;

        const workMessages: ai_agent_message_list = [
            {
                role: "system",
                content: buildSystemContent(current_llm_edit_prompt)
            },
            ...originMessages
        ];


        // 如果用户选择的系统提示词开启了 LLM 编辑开关（llm_prompt_enable），
        // 则向 LLM 注册"编辑当前会话提示词"工具，允许其总结会话并写回系统提示词列表项的 llm_prompt。
        let finalTools = tools;
        if (enableLlmEditPrompt) {
            const updatePromptSchema = create_update_llm_prompt_schema(editPromptTip);
            finalTools = finalTools ? [...finalTools, updatePromptSchema] : [updatePromptSchema];
        }
        // 会话目录在网盘挂载内时，额外注册驱动级的文件操作工具；
        // 本地目录不注册，避免模型误用它们去操作本机文件。
        if (mount_prompt) {
            // ssh/ftp 挂载的命令要在远端执行，本地 exec_cmd 会打到本机，直接不给模型看见
            if (mount_prompt.driver === "sftp" || mount_prompt.driver === "ftp") {
                finalTools = finalTools?.filter(it =>
                    it.function.name as Ai_agentTools_type !== "exec_cmd" && it.function.name !== "exec_cmd_background"
                );
            }
            const names: Ai_agentTools_type[] = [...mount_tools];
            // SSH 走 command_* 会话；filecat 挂载的对端是真 shell，走独立的 filecat_command_*
            if (mount_prompt.driver === "sftp") {
                names.push(...mount_ssh_tools);
            } else if (mount_prompt.driver === "tcp_proxy") {
                names.push(...mount_filecat_tools);
            }
            const mountSchemas = names.map(name => Ai_agentTools[name].schema);
            finalTools = finalTools ? [...finalTools, ...mountSchemas] : [...mountSchemas];
        }

        const loopEnv = {
            toolLoop: env.tool_call_max,
            max_call_num: 0, // 最大调用别的模型次数
            init_model: config.model,
        };

        // 隐式 planner
        // todo 文本 grep 搜索 历史会话搜索让ai有能力搜索到它需要知道的片面数据 让ai自己搜 只提供关键概要

        // 本轮消息列表：若外部传入了共享引用，则直接复用它（外部可实时读取当前最新输出）；
        // 否则内部新建一个空数组。
        const once_messages_list: ai_agent_message_item[] = externalOnceMessagesList ?? []
        let _interrupted: boolean = false
        /** 全局消息块序号：每次 AI 新产出（文本流 or 工具调用开始/结束）递增 */
        let globalChunkIndex = 0;
        /** 本轮是否已因上下文超限做过压缩，防止无限重试 */
        let context_compressed = false;
        /**
         * 本轮累计的真实 token 用量。
         * 一次对话可能请求多次 LLM（工具调用循环），每次的 usage 都要累加。
         * 只有开启 usage_request_param 且服务商确实返回 usage 才有值。
         */
        const token_stats: { input_tokens?: number; output_tokens?: number } = {};

        // 幂等的结束通知：无论正常返回、中断还是异常退出，都确保只触发一次 on_end，
        // 避免 LLM abort / reader 永久挂起等原因导致前端收不到 ai_chat_end 而一直“输出中”。
        let ended = false;
        const endOnce = (interrupted: boolean = _interrupted) => {
            if (ended) return;
            ended = true;
            controller.signal.removeEventListener('abort', onAbort);
            on_end({once_messages_list, _interrupted: interrupted, token_stats});
            // 统一清理本会话各工具留下的运行时资源（命令、定时器、文件读取状态等）。
            // 这里不 await：endOnce 是同步函数，清理失败也不应影响对话结束通知。
            cleanup_session(session_id).catch((e) => {
                console.error("[endOnce] 清理会话资源失败:", e?.message ?? e);
            });
        };
        // 暂停只是"请求"：这里只标记意图，不在这里收尾。
        // 正在执行的工具要跑完，回到循环顶部才发现 _interrupted 并真正结束，
        // 保证前端显示的"已暂停"和后台真实状态一致。
        const onAbort = () => {
            _interrupted = true;
            cleanup_session(session_id).catch((e) => {
                console.error("[主动] 清理会话资源失败:", e?.message ?? e);
            });
        };
        controller.signal.addEventListener('abort', onAbort);

        try {

            while (loopEnv.toolLoop-- > 0) {

                // 若已被取消，直接结束本轮（不再发起新的 LLM 请求）
                if (_interrupted || controller.signal.aborted) {
                    endOnce(_interrupted);
                    return;
                }

                //  用来拼完整 assistant message
                let assistantMessage: ai_agent_message_item = {
                    role: "assistant",
                    content: "",
                    tool_call_ends: []
                };
                const toolCallMap = new Map<number, any>();

                //  调用 LLM（流式）
                const llm_result = await this.callLLSync({
                        tools: finalTools,
                        config: config,
                        env: env,
                        messages: workMessages,
                        // ===== call_data =====
                        call_data: (chunk) => {
                            if (!chunk) return;
                            // ===== 1. 普通内容流 =====
                            if (chunk.content) {
                                assistantMessage.content += chunk.content;
                                // 携带 chunk_index，让前端可以区分独立气泡
                                on_msg({
                                    text: chunk.content,
                                    chunk_index: globalChunkIndex
                                });
                            } else if (typeof chunk === 'string') {
                                assistantMessage.content += chunk;
                                // 携带 chunk_index，让前端可以区分独立气泡
                                on_msg({
                                    text: chunk,
                                    chunk_index: globalChunkIndex
                                });
                            }

                            // ===== 2. tool_calls 流 =====
                            if (chunk.tool_calls) {
                                for (const tc of chunk.tool_calls) {
                                    const idx = tc.index;

                                    if (!toolCallMap.has(idx)) {
                                        toolCallMap.set(idx, {
                                            id: tc.id,
                                            type: "function",
                                            function: {
                                                name: tc.function?.name ?? "",
                                                arguments: tc.function?.arguments ?? ""
                                            }
                                        });
                                        // 模型决定调用工具时首个 chunk 就带 name，立刻推一条状态提示。
                                        // 否则这段时间前端完全无输出，用户无法判断是在等模型还是已经卡住。
                                        if (tc.function?.name) {
                                            on_msg({
                                                text: `Calling tool ${tc.function.name} ...`,
                                                chunk_index: globalChunkIndex,
                                                notice: true
                                            });
                                        }
                                        continue;
                                    }

                                    const call = toolCallMap.get(idx)!;

                                    // name 只会来一次
                                    if (tc.function?.name) {
                                        call.function.name += tc.function.name;
                                    }
                                    // arguments 是流式拼接的
                                    if (tc.function?.arguments) {
                                        call.function.arguments += tc.function.arguments;
                                    }
                                }
                            }
                        }
                        ,
                        // ===== error_call =====
                        error_call: (e) => {
                            const str = get_error_str(e)
                            assistantMessage.content += str
                            // 携带 chunk_index，让前端可以区分独立气泡
                            on_msg({
                                text: str,
                                chunk_index: globalChunkIndex
                            });
                            _interrupted = true;
                        },
                        abort_error_call: (e) => {
                            // 主动中断（用户点暂停 / 关闭）：仅标记中断即可，
                            // 不把 AbortError 的英文堆栈拼进回复内容，避免污染已输出的正常文本。
                            _interrupted = true
                        },
                        controller: controller
                    }
                );
                if (config.model !== loopEnv.init_model) {
                    loopEnv.max_call_num--;
                    if (loopEnv.max_call_num <= 0) {
                        config.model = loopEnv.init_model;
                    }
                }

                // ===== 上下文超限：压缩本轮消息后重试 =====
                // 与 appendTurn 里的会话压缩不同：
                //  - 那边是「跨轮」压缩，裁剪已落盘历史并提取长期记忆；
                //  - 这里是「本轮」压缩，因为本轮还没结束、消息也还没落盘，
                //    必须在 workMessages 里就地压缩，否则下一次请求仍然超限。
                // 把本轮（system 之后）的消息中前面 2/3 合成一条摘要消息，
                // 保留最近 1/3 原样，最大限度保留刚刚发生的事实与工具结果。
                if (llm_result.error_code === CONTEXT_LENGTH_EXCEEDED) {
                    if (context_compressed) {
                        // 已经压缩过还超限，说明剩余内容本身过长（如超大工具结果），
                        // 不能再无限重试，直接按普通错误收尾。
                        endOnce(true);
                        return;
                    }
                    context_compressed = true;
                    // 上一次失败请求的 assistant 内容已经 push 进 workMessages，
                    // 但现在 assistantMessage 会被复用，先清空避免把错误文本带进下一轮
                    assistantMessage = {role: "assistant", content: "", tool_call_ends: []};
                    this.compress_in_turn_messages(workMessages);
                    // error_call 已经把中断标记置为 true，这里必须复位，
                    // 否则循环顶部的中断检查会直接收尾，压缩后的重试根本不会发出。
                    _interrupted = false;
                    on_msg({
                        text: "\n\n[context_length_exceeded] 上下文超限，已压缩本轮前 2/3 的消息，正在重试...\n\n",
                        chunk_index: globalChunkIndex
                    });
                    continue;
                }

                // 累积真实 token 用量（开启 usage_request_param 且服务商返回 usage 时才有）
                if (llm_result.usage) {
                    const u = llm_result.usage;
                    // prompt_tokens / completion_tokens 是 OpenAI 标准字段，
                    // 部分服务商只在 *_details 里给细分数据，这里兼容两种写法。
                    const input = u.prompt_tokens ?? 0;
                    const output = u.completion_tokens ?? 0;
                    token_stats.input_tokens = (token_stats.input_tokens ?? 0) + input;
                    token_stats.output_tokens = (token_stats.output_tokens ?? 0) + output;
                }

                once_messages_list.push(assistantMessage);
                assistantMessage.tool_calls = Array.from(toolCallMap.values());

                //  一次 LLM 完整结束，补 push assistant
                const assistantWorkMessage: ai_agent_message_item = {
                    role: assistantMessage.role,
                    content: assistantMessage.content,
                };
                if (assistantMessage.tool_calls?.length) {
                    assistantWorkMessage.tool_calls = assistantMessage.tool_calls;
                }
                workMessages.push(assistantWorkMessage);


                if (_interrupted || (!assistantMessage.tool_calls || assistantMessage.tool_calls.length === 0)) {
                    if (_interrupted && assistantMessage.tool_calls?.length) {
                        // 这些tool调用必须要有返回，不然下次请求llm会报错
                        for (const tc of assistantMessage.tool_calls) {
                            // 该 tool_call 是否已产生结果（跳过已完成的）
                            const hasEnd = (assistantMessage.tool_call_ends ?? [])
                                .some(end => end.tool_call_id === tc.id);
                            if (hasEnd) continue;
                            // 尝试解析参数，失败则保留原始 arguments 字符串
                            let toolArgs: any = tc.function?.arguments ?? null;
                            try {
                                toolArgs = JSON.parse(tc.function?.arguments || "{}");
                            } catch (e) { /* 保留原样 */
                            }
                            assistantMessage.tool_call_ends!.push({
                                tool_name: tc.function?.name ?? "",
                                tool_display_name: tc.function?.name ?? "",
                                tool_args: toolArgs,
                                success: false,
                                error: "工具调用因对话被中断而未执行完成（无结果返回）",
                                tool_result: undefined,
                                duration_ms: 0,
                                tool_call_id: tc.id,
                            });
                        }
                    }
                    endOnce(_interrupted);
                    return;
                }

                // 有 tool_calls，开始执行工具
                // 工具即将开始执行：先把「运行中」的卡片推给前端，
                // 否则要等 Promise.all 全部跑完（可能几十秒）才第一次推 tool_call_ends，
                // 表现为工具框过了很久才冒出来、而那时其实早跑完了。
                on_msg({
                    text: "",
                    chunk_index: globalChunkIndex,
                    tool_call_ends: assistantMessage.tool_calls.map(tc => {
                        let toolArgs: any = tc.function?.arguments ?? null;
                        try {
                            toolArgs = JSON.parse(tc.function?.arguments || "{}");
                        } catch (e) { /* 保留原样 */
                        }
                        return {
                            tool_name: tc.function?.name ?? "",
                            tool_display_name: tc.function?.name ?? "",
                            tool_args: toolArgs,
                            success: true, // todo 其实还没有 可以补个黄色运行中
                            error: undefined,
                            tool_result: undefined,
                            duration_ms: 0,
                            tool_call_id: tc.id,
                            running: true,
                        } as any;
                    }),
                });
                // 不递增 chunk index：执行完还要用同一个气泡更新成最终结果，
                // 前端对 tool_call_ends 是整体替换语义。

                await Promise.all(assistantMessage.tool_calls.map(call => {
                    return (async () => {
                        // 防御：即使 name 缺失（流式解析中断等），也确保生成一个 tool 响应，
                        // 避免「assistant 带 tool_calls 却没有对应 tool 消息」导致 LLM 硬报错而终止对话。
                        if (!call.function?.name) {
                            workMessages.push({
                                role: "tool",
                                tool_call_id: call?.id ?? `unknown_${Math.random()}`,
                                content: `工具调用缺少函数名称，已跳过（arguments: ${call?.function?.arguments ?? ""}）。`
                            });
                            return;
                        }
                        const toolName = call.function.name as string;
                        let tool_info_value = ai_agentService.getToolInfo(toolName, {}) ?? {
                            get_name: () => toolName,
                            get_params: () => ""
                        };
                        const startTime = Date.now();
                        const callItem: ai_agent_tool_call_item = {
                            tool_name: toolName,
                            tool_display_name: tool_info_value.get_name?.() ?? toolName,
                            tool_args: null,
                            success: false,
                            error: undefined,
                            tool_result: undefined,
                            duration_ms: 0,
                            tool_call_id: call.id
                        };
                        let result;
                        let resultStr;
                        /** tool 消息的 content：字符串，或含图片的多模态数组 */
                        let tool_content: ai_agent_content = "";
                        /** 本次工具没有真正执行（转为等待用户确认），不生成 tool 消息 */
                        let ask_pending = false;
                        try {
                            const args = JSON.parse(call.function.arguments || "{}");
                            callItem.tool_args = args;
                            tool_info_value = ai_agentService.getToolInfo(toolName, args) ?? tool_info_value;
                            callItem.tool_display_name = tool_info_value.get_name?.() ?? toolName;
                            // 工具真正开始执行时再推一次状态，覆盖长时间执行期间的空窗
                            on_msg({
                                text: `Running ${callItem.tool_display_name} ...`,
                                chunk_index: globalChunkIndex,
                                notice: true
                            });
                            // 需要用户确认时抛 AskUserPending，本轮由外层结束
                            await this.permission_test(user_id, user, toolName, args, cwd, token, options.wss, session_id, on_msg, call.id);

                            if (enableLlmEditPrompt && matchedPromptIndex >= 0 && toolName === "update_llm_prompt") {
                                // 由 chat.core 内部处理：LLM 总结会话内容，通过下标写回系统提示词列表项的 llm_prompt
                                // 更新后已全局保存，下一次对话会通过 resolveSystemPromptConfig 读取到最新内容，
                                // 因此无需在本轮实时刷新注入的提示词。
                                const updateResult = this.handleUpdateLlmPrompt(matchedPromptIndex, args);
                                resultStr = updateResult.message;
                            } else {
                                result = await ai_agentService.callTool(toolName, args, user_id, session_id, options.wss, controller, env.command_env, cwd, options.token);
                                // 图片类结果：模型支持图片时以 OpenAI 多模态格式（image_url）带给模型，                            // 让模型真正"看到"图；不支持时退化为纯文本说明。
                                if (is_image_tool_result(result)) {
                                    if (env.image_understanding === false) {
                                        resultStr = `${result.text}\n（当前模型未开启 image_understanding，无法查看图片内容，图片数据已忽略。）`;
                                    } else {
                                        tool_content = [
                                            {type: "text", text: result.text},
                                            {type: "image_url", image_url: {url: result.data_url}},
                                        ];
                                        // 落盘/前端展示用的仍是文字摘要，避免把 base64 存进会话文件
                                        resultStr = result.text;
                                    }
                                } else {
                                    resultStr = typeof result === "string" ? result : JSON.stringify(result, null, 2);
                                }
                            }
                            callItem.success = true;
                            callItem.tool_result = resultStr;

                            // 其他 tool额外处理
                            if (env.open_pick_model && toolName === "pick_model") {
                                // 挑选模型
                                config.model = args.model
                                loopEnv.max_call_num = args.max_call_num ?? 1
                            }
                        } catch (e) {
                            // 需要用户确认/提问：不是错误，直接向上抛，由外层落盘并结束本轮
                            if (e instanceof AskUserPending) {
                                // ask_user 工具是自己抛出来的（不像 permission_test 那样在外面接），
                                // 所以这里也要把待处理消息补进本轮，否则卡片不会出现在消息流里
                                ask_pending = true;
                                once_messages_list.push(e.ask_msg);
                                // 这条 tool_call 已经写在 assistant 消息里，但暂时没有结果。
                                // 不补占位结果：让它保持「悬空」，下一轮会自动执行它并补上真正的结果。
                                _interrupted = true;
                                throw e;
                            }
                            const msg = get_error_str(e)
                            callItem.success = false;
                            callItem.error = msg;
                            console.log('tool执行失败，', `${toolName}，`, config?.model, call?.function?.arguments)
                        } finally {
                            callItem.duration_ms = Date.now() - startTime;
                            if (!ask_pending) {
                                // tool 消息在这里统一生成：此刻 duration_ms 才完整，
                                // 成功/失败共用同一段组装逻辑，不必两处各写一遍。
                                workMessages.push({
                                    role: "tool",
                                    tool_call_id: call.id,
                                    content: tool_content || tool_message_content({
                                        success: callItem.success,
                                        duration_ms: callItem.duration_ms,
                                        result: callItem.success ? callItem.tool_result : undefined,
                                        error: callItem.success ? undefined : callItem.error,
                                    })
                                });
                                assistantMessage.tool_call_ends.push(callItem)
                            }
                        }
                    })()
                }))
                if (_interrupted) {
                    // 已经中断
                    endOnce(_interrupted);
                    return
                }

                // 只是发送工具调用
                on_msg({
                    text: "",
                    chunk_index: globalChunkIndex,
                    tool_call_ends: assistantMessage.tool_call_ends
                });
                globalChunkIndex++;

            }

            // while 循环自然结束：触发一次用于提示的前端消息，并幂等结束。
            on_msg({
                text: "超出最大工具调用次数",
                chunk_index: globalChunkIndex
            });
            // 工具循环耗尽（正常结束）：走 endOnce 收尾，向前端发送 ai_chat_end 并保存会话。
            endOnce(_interrupted);
        } catch (e) {
            // 等待用户确认：本轮正常收尾（已经推过 ai_chat_end 就不重复），
            // 由调用方保存会话即可，不当成错误处理。
            if (e instanceof AskUserPending) {
                endOnce(true);
                return;
            }
            // 异常退出（error_call 抛出的真实错误，如 API key 无效 / 限流 / 网络错误等）：
            // 只清理信号监听，不发送 ai_chat_end，而是把异常重新抛出给外层 chat_ws 的 catch，
            // 由它发送 ai_chat_error 并保存错误信息，避免「ai_chat_end 与 ai_chat_error」消息冲突。
            controller.signal.removeEventListener('abort', onAbort);
            throw e;
        }
    }


    private async callLLSync(
        props: {
            config: ai_agent_Item,
            env: ai_agent_item_dotenv,
            messages: ai_agent_message_list,
            call_data: (message: any) => void,
            error_call: (e: any) => void, // 出错抛给上层
            abort_error_call?: (e: any) => void, // 正常收尾
            controller: AbortController,
            tools: ai_agent_params_type[]
        }
    ): Promise<{ error_code?: string; usage?: any }> {
        const tools: ai_agent_params_type[] = [...ai_tools];
        if (props.env.open_pick_model) {
            tools.push(pick_model_schema)
        }
        // 模型支持图片时才注册 read_image：不支持图片的模型看到这个工具会瞎调用，
        // 调用后又拿不到图片（只会得到一句文字说明），反而浪费一轮对话。
        if (props.env.image_understanding !== false) {
            tools.push(read_image_schema);
        }
        if (ai_agentService.docs_switch_get()) {
            tools.push(ai_tools_search_docs);
        }
        // 开启 command_env_tool 后，AI 才能自己改命令环境变量
        if (props.env.command_env_tool) {
            tools.push(set_command_env_schema);
        }
        tools.push(...ai_agentService.getMcpTools());
        // 合并插件工具
        tools.push(...ai_agentService.getPluginToolSchemas());
        if (props.tools) {
            tools.push(...props.tools);
        }
        let messages: ai_agent_message_list
        if (props.env.open_pick_model) {
            messages = [{
                role: "assistant",
                content: `当前使用的模型model，也就是你  为${props.config.model}`,
            }, ...props.messages]
        } else {
            messages = props.messages
        }
        const json_body: any = {
            messages,
            tools: tools,
            model: props.config.model,
        };

        // 合并自定义配置参数（来自 YAML 的 request_param）
        Object.assign(json_body, props.env.request_param ?? {});

        // 开启后让接口在流末尾返回 usage，含 cached_tokens / reasoning_tokens，
        // 有了真实数据就不必再估算 token。
        // 放在 request_param 合并之后，避免被用户自定义参数覆盖掉。
        if (props.env.usage_request_param) {
            json_body.stream_options = {...(json_body.stream_options ?? {}), include_usage: true};
        }

        try {
            const res = await llmPostStream(
                json_body,
                props.controller.signal,
                props.config,
                props.env
            );

            if (!res.ok) {
                const text = await res.text();
                // 错误统一交给外层处理，这里只负责把响应体原样带上，
                // 让外层能拿到 code（如 context_length_exceeded）做对应补偿。
                try {
                    const json = JSON.parse(text);
                    props.error_call(json.message || json.error?.message || text);
                } catch {
                    props.error_call(text);
                }
                return {error_code: parse_llm_error_code(text)};
            }

            const contentType = res.headers.get("content-type") || "";
            const isSSE = contentType.includes("text/event-stream");

            // --- SSE 处理逻辑 ---
            if (isSSE && res.body) {
                const reader = res.body.getReader();
                const decoder = new TextDecoder();
                // SSE 流内可能推 error 事件（如 context_length_exceeded），
                // 用局部变量记录错误码，函数结束时统一返回给外层处理。
                let sse_error_code: string | undefined;
                let sse_error_text: string | undefined;
                // 流末尾的 usage（含 cached_tokens / reasoning_tokens）
                let sse_usage: any;

                const parser = createParser({
                    onEvent: (event) => {
                        // 直接判断 data 即可
                        if (event.data === '[DONE]') return;
                        try {
                            const json = JSON.parse(event.data);
                            //  OpenAI 格式
                            if (json.choices) {
                                for (const choice of json.choices) {
                                    props.call_data(choice.delta ?? choice.message);
                                }
                            } else if (json.error) {
                                // SSE 流内 error：记录错误码和文本，交由外层统一处理
                                //（上下文超限可由外层触发压缩重试，其他错误按普通异常上报）。
                                sse_error_text = event.data;
                                sse_error_code = parse_llm_error_code(event.data);
                            }
                            // OpenAI 风格接口在流末尾单独发一个携带 usage 的 chunk
                            //（此时 choices 为空数组）。开启 usage_request_param 后
                            // 用这里的真实数据统计 token，比本地估算准确。
                            if (json.usage) {
                                sse_usage = json.usage;
                            }
                            // const message = json.choices?.[0]?.delta ?? json.choices?.[0]?.message;
                            // if (message) {
                            //     props.call_data(message);
                            // } else if(json.error) {
                            //     props.call_data(JSON.stringify(json.error));
                            // }
                        } catch (e) {
                            // 解析失败可能是因为收到了非 JSON 的数据行，可以忽略或记录
                            console.warn("SSE 解析 JSON 失败，数据内容:", event.data);
                            props.call_data(event.data);
                        }
                    }
                });

                try {
                    while (true) {
                        const {done, value} = await reader.read();
                        if (done) break;
                        const chunk = decoder.decode(value, {stream: true});
                        parser.feed(chunk);
                    }
                } catch (e: any) {
                    if (e.name !== "AbortError") {
                        props.error_call(e);
                    } else {
                        props.abort_error_call?.(e)
                    }
                } finally {
                    parser.reset();
                }
                // SSE 流内出现的 error 事件统一在这里上报给外层
                if (sse_error_text !== undefined) {
                    console.error("[LLM SSE] 服务端返回错误:", sse_error_text);
                    props.error_call(extract_llm_error_message(sse_error_text));
                }
                return sse_error_code ? {error_code: sse_error_code, usage: sse_usage} : {usage: sse_usage};
            }

            // --- 非 SSE 处理逻辑 ---
            const resultText = await res.text();
            const result = JSON.parse(resultText);
            props.call_data(result.choices[0].message);
            return {};

        } catch (e: any) {
            console.log(`llm请求报错`, e)
            // AbortError 视为正常中断：只标记 _interrupted，不把异常文本拼进回复内容。
            if (e?.name === "AbortError") {
                props.abort_error_call?.(e);
            } else {
                props.error_call(e);
            }
            // 网络层异常（含超时/连接被重置）也可能带上下文超限的错误体，
            // 异常对象的 message 里同样尝试解析一次。
            return {error_code: parse_llm_error_code(String(e?.message ?? ""))};
        }
    }

}

export const chat_core = new ChatCore();
