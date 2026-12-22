import {Body, Get, JsonController, Post, Req, Res} from "routing-controllers";
import {Response} from "express";
import {ai_agentService} from "./ai_agent.service";
import {userService} from "../user/user.service";
import {UserAuth} from "../../../common/req/user.req";
import {msg} from "../../../common/frame/router";
import {CmdType, WsData} from "../../../common/frame/WsData";
import {Wss, WsUtil} from "../../../common/frame/ws.server";
import {Sucess} from "../../../common/Result";
import {ThreadsFilecat} from "../../threads/filecat/threads.filecat";
import {DataUtil} from "../data/DataUtil";
import {data_common_key, file_key} from "../data/data_type";
import {aiAgentMemoryService} from "./ai_agent.memory";
import {settingService} from "../setting/setting.service";
import {llmImagesGenerate, llmAudioSpeech, llmEmbeddings} from "./llm_request";
import {max_req_size} from "../../../common/req/common.pojo";
import {ai_agent_message_item, ai_agent_message_list, getContentAsString, ai_agent_chat_session_meta} from "../../../common/req/filecat.ai.pojo";
import {backgroundProcessManager, decode_output} from "./background_process.manager";
import {FileUtil} from "../file/FileUtil";
import {ai_agent_item_dotenv} from "../../../common/req/filecat.ai.pojo";
import {ai_agentMcpService} from "./ai_agent.mcp";
import {isAbsolutePath} from "../../../common/path_util";
import {current_mount_info} from "../file/mount_adapter";
import {SystemUtil} from "../sys/sys.utl";
import path from "path";

@JsonController("/ai_agent")
export class Ai_AgentController {


    // ===== AI 聊天 WebSocket 路由（替代 SSE /chat） =====

    /**
     * 客户端发起 AI 聊天请求（通过 WS）
     * 服务端收到后异步处理，通过 ai_chat_msg / ai_chat_end / ai_chat_error 推送结果
     */
    @msg(CmdType.ai_chat_req)
    async aiChatReq(data: WsData<any>) {
        const ctx = data.context || {};
        const wss = data.wss as Wss;
        // 权限校验
        userService.have_user_auth(wss.token, UserAuth.ai_agent_page);
        const { messages, session_id, sys_prompt_id } = ctx;
        if (!messages?.length) {
            return ''; // 没有消息，不处理
        }
        // 异步启动聊天，不阻塞 WS 消息循环
        ai_agentService.chat_ws(
            messages,
            wss.token,
            wss,
            session_id,
            sys_prompt_id,
        ).catch((err) => {
            console.error('ai_chat_ws 异常:', err);
            wss.notifyError(String(err));
        });
        return ''; // 立即返回空，实际结果通过 ai_chat_msg/ai_chat_end/ai_chat_error 推送
    }


    @Get("/sessions")
    async sessions(@Req() ctx) {
        userService.have_user_auth(ctx.headers.authorization, UserAuth.ai_agent_page);
        const user = userService.get_user_info_by_token(ctx.headers.authorization);
        const list = aiAgentMemoryService.list(user?.id);
        // 会话工作目录在挂载内时打上标记，前端在会话行显示挂载标识
        const with_mount = list.map(it => ({
            ...it,
            is_mount: it.file_cwd_path ? current_mount_info(it.file_cwd_path) !== null : false,
        }));
        // 标记正在执行中的会话（前端据此显示“执行中”旋转动画）
        return Sucess(with_mount.map(it => ({
            ...it,
            running: ai_agentService.isChatRunning(it.id),
        })));
    }

    @Post("/sessions/update/meta")
    async sessions_update_meta(@Req() ctx, @Body() data: any) {
        userService.have_user_auth(ctx.headers.authorization, UserAuth.ai_agent_page);
        const user = userService.get_user_info_by_token(ctx.headers.authorization);
        await aiAgentMemoryService.sessions_update_meta(user?.id ,data)
        return Sucess("ok")
    }

    /**
     * 保存会话列表的自定义排序（前端拖动排序后调用）
     * body: { session_ids: string[] } —— 按新顺序排列的会话 id
     * 超级管理员写 root_sort_index（全局排序），普通用户写 sort_index（各自用户排序）
     */
    @Post("/sessions/update/sort")
    async sessions_update_sort(@Req() ctx, @Body() data: any) {
        userService.have_user_auth(ctx.headers.authorization, UserAuth.ai_agent_page);
        const user = userService.get_user_info_by_token(ctx.headers.authorization);
        await aiAgentMemoryService.sessions_update_sort(user?.id, data?.session_ids ?? []);
        return Sucess("ok");
    }

    @Post("/session")
    async session_create(@Req() ctx, @Body() data: any) {
        userService.have_user_auth(ctx.headers.authorization, UserAuth.ai_agent_page);
        const user = userService.get_user_info_by_token(ctx.headers.authorization);
        // 可选工作目录：非空时需要校验是否在当前用户可访问范围内（与 session/setting 一致）
        let cwd:string;
        if (data?.file_cwd_path != null) {
            let sysPath = decodeURIComponent(data.file_cwd_path.trim())
            if(isAbsolutePath(sysPath)) {

            } else {
                const root_path = settingService.getFileRootPath(ctx.headers.authorization);
                sysPath = path.join(root_path, sysPath);
            }
            userService.check_user_path(ctx.headers.authorization, sysPath);
            cwd = sysPath
            data.title = data?.title || `Dir ${path.basename(cwd)}`
        }
        return Sucess(await aiAgentMemoryService.create_session(
            user?.id ,
            data?.title,
            undefined,
            data?.sys_prompt_id,
            undefined,
            cwd
        ))
    }

    /**
     * 保存/更新当前会话选用的“系统提示词 ID”
     * body: { session_id: string, sys_prompt_id?: string }
     */
    @Post("/session/sys_prompt")
    async session_sys_prompt(@Req() ctx, @Body() data: any) {
        userService.have_user_auth(ctx.headers.authorization, UserAuth.ai_agent_page);
        const user = userService.get_user_info_by_token(ctx.headers.authorization);
        await aiAgentMemoryService.update_sys_prompt(
            user?.id ,
            data?.session_id,
            data?.sys_prompt_id
        );
        return Sucess("ok");
    }

    /**
     * 设置会话的“命令检测”开关状态（开启后该会话执行命令不再弹确认框，自动允许）
     * body: { session_id: string, allow: boolean }
     */
    @Post("/session/cmd_auto_allow")
    async session_cmd_auto_allow(@Req() ctx, @Body() data: any) {
        userService.have_user_auth(ctx.headers.authorization, UserAuth.ai_agent_page);
        const user = userService.get_user_info_by_token(ctx.headers.authorization);
        await aiAgentMemoryService.sessions_update_cmd_auto_allow(
            user?.id ,
            data?.session_id,
            data?.allow === true
        );
        return Sucess("ok");
    }

    /**
     * 设置会话的通用参数（合并语义：只覆盖传入的字段，其余保留）。
     * body: { session_id: string, ...要更新的设置项 }
     *
     * 目前支持：
     *   - file_cwd_path: 服务器工作目录。会作为聊天时的 cwd 传给 AI，
     *     AI 由此知道自己的工作目录，相对路径也按它解析；传空字符串表示清除。
     *
     * 后续新增会话级参数直接往 body 里加字段即可，无需新增接口。
     */
    @Post("/session/setting")
    async session_setting(@Req() ctx, @Body() data: any) {
        userService.have_user_auth(ctx.headers.authorization, UserAuth.ai_agent_page);
        const user = userService.get_user_info_by_token(ctx.headers.authorization);
        const setting: { file_cwd_path?: string } = {};
        if (data?.file_cwd_path !== undefined) {
            const cwd = String(data.file_cwd_path).trim();
            // 非空时需要校验路径是否在当前用户允许访问的范围内
            if (cwd) {
                userService.check_user_path(ctx.headers.authorization, cwd);
            }
            setting.file_cwd_path = cwd;
        }
        await aiAgentMemoryService.sessions_update_setting(
            user?.id ,
            data?.session_id,
            setting
        );
        return Sucess("ok");
    }

    @Post("/session/get")
    async session_get(@Req() ctx, @Body() data: any) {
        userService.have_user_auth(ctx.headers.authorization, UserAuth.ai_agent_page);
        const user = userService.get_user_info_by_token(ctx.headers.authorization);
        const userId = user?.id ;
        const session = await aiAgentMemoryService.get_session(userId, data?.session_id);
        if (!session) return Sucess(null);
        // 若该会话正在执行中，把未落盘的实时内容并入返回结果：
        //  - 本轮 user 消息（last_user_message）并入 session.messages 末尾
        //  - 未落盘的 assistant 输出放在 live_messages
        // 这样前端把 messages 与 live_messages 直接拼接即可，无需额外去重。
        if (ai_agentService.isChatRunning(session.id)) {
            let msgs = session.messages ?? [];
            // running 期间本轮 user 由 appendTurn 在会话结束时才落盘，此刻必然尚未写入文件，
            // 所以直接追加到末尾即可，不会与已有消息重复。
            const lastUser = ai_agentService.getRunningLastUserMessage(userId, session.id);
            if (lastUser) msgs = [...msgs, lastUser];
            return Sucess({
                ...session,
                messages: msgs,
                running: true,
                live_messages: ai_agentService.getRunningChatLive(userId, session.id) ?? [],
            });
        }
        return Sucess({
            ...session,
        });
    }

    @Post("/session/delete")
    async session_delete(@Req() ctx, @Body() data: any) {
        userService.have_user_auth(ctx.headers.authorization, UserAuth.ai_agent_page);
        const user = userService.get_user_info_by_token(ctx.headers.authorization);
        await aiAgentMemoryService.delete(user?.id , data?.session_id)
        return Sucess("")
    }

    /** 清空会话内的聊天记录（会话本身保留） */
    @Post("/session/clear_messages")
    async session_clear_messages(@Req() ctx, @Body() data: any) {
        userService.have_user_auth(ctx.headers.authorization, UserAuth.ai_agent_page);
        const user = userService.get_user_info_by_token(ctx.headers.authorization);
        await aiAgentMemoryService.clear_session_messages(user?.id, data?.session_id);
        return Sucess("");
    }

    @Post("/session/messages")
    async session_messages(@Req() ctx, @Body() data: any) {
        userService.have_user_auth(ctx.headers.authorization, UserAuth.ai_agent_page);
        const user = userService.get_user_info_by_token(ctx.headers.authorization);
        await aiAgentMemoryService.update_messages_to_session(user?.id , data?.session_id, data?.messages)
        return Sucess("")
    }

    /**
     * 增量删除会话中的指定消息（按索引删除，请求体仅传索引数组，避免整体覆盖 messages 导致请求体过大）
     * body: { session_id: string, indices: number[] }
     */
    @Post("/session/message/delete")
    async session_message_delete(@Req() ctx, @Body() data: { session_id: string; indices: number[] }) {
        userService.have_user_auth(ctx.headers.authorization, UserAuth.ai_agent_page);
        const user = userService.get_user_info_by_token(ctx.headers.authorization);
        await aiAgentMemoryService.delete_messages_from_session(
            user?.id,
            data?.session_id,
            data?.indices ?? []
        );
        return Sucess("");
    }

    @Post("/session/usage_stats")
    async session_usage_stats(@Req() ctx, @Body() data: any) {
        userService.have_user_auth(ctx.headers.authorization, UserAuth.ai_agent_page);
        const user = userService.get_user_info_by_token(ctx.headers.authorization);
        const stats = await aiAgentMemoryService.get_usage_stats(
            user?.id ,
            data?.session_id
        );
        return Sucess(stats);
    }

    @Post("/sessions/clear")
    async sessions_clear(@Req() ctx) {
        userService.have_user_auth(ctx.headers.authorization, UserAuth.ai_agent_page);
        const user = userService.get_user_info_by_token(ctx.headers.authorization);
        await aiAgentMemoryService.clear(user?.id)
        return Sucess("")
    }

    // ===== 超级管理：跨用户操作会话（仅 root）=====

    /**
     * 超级管理员的会话管理接口（统一入口，仅 root 可用）。
     * 通过 action 分发对任意用户会话的读取与操作，不复用/不污染用户自助接口。
     *
     * body: {
     *   action: 'list_all_sessions' | 'get' | 'rename' | 'delete' | 'batch_delete'
     *         | 'cmd_auto' | 'setting' | 'sys_prompt' | 'usage_stats' | 'message_delete',
     *   user_id?: string,     // 会话属主；不传时会按 session_id 自动定位
     *   session_id?: string,
     *   title?: string,
     *   allow?: boolean,
     *   sys_prompt_id?: string,
     *   file_cwd_path?: string,
     *   session_ids?: string[],
     *   indices?: number[],
     * }
     */
    @Post("/admin/session")
    async admin_session_action(@Req() ctx, @Body() data: any) {
        const user = userService.get_user_info_by_token(ctx.headers.authorization);
        // 仅超级管理员可用
        if (!user?.is_root && !user?.is_admin) throw "no permission";
        const action = `${data?.action ?? ""}`;
        const mem = aiAgentMemoryService;
        // 定位会话属主：显式传了 user_id 就用它，否则按 session_id 反查
        const owner_of = (sessionId?: string) => {
            if (data?.user_id) return `${data.user_id}`;
            if (!sessionId) throw "session_id is required";
            const owner = mem.find_owner_by_session_id(sessionId);
            if (!owner) throw "session not found";
            return owner;
        };

        switch (action) {
            case 'list_all_sessions': {
                // 所有用户的会话（含属主信息）
                return Sucess(mem.admin_list().map(it => ({...it, running: ai_agentService.isChatRunning(it.id)})));
            }
            case 'get': {
                const sessionId = `${data?.session_id ?? ""}`;
                const ownerId = owner_of(sessionId);
                const session = await mem.get_session(ownerId, sessionId);
                if (!session) return Sucess(null);
                if (ai_agentService.isChatRunning(session.id)) {
                    let msgs = session.messages ?? [];
                    const lastUser = ai_agentService.getRunningLastUserMessage(ownerId, session.id);
                    if (lastUser) msgs = [...msgs, lastUser];
                    return Sucess({
                        ...session,
                        messages: msgs,
                        running: true,
                        live_messages: ai_agentService.getRunningChatLive(ownerId, session.id) ?? [],
                    });
                }
                return Sucess(session);
            }
            case 'rename': {
                const sessionId = `${data?.session_id ?? ""}`;
                const ownerId = owner_of(sessionId);
                mem.sessions_update_meta(ownerId, {id: sessionId, title: data?.title} as ai_agent_chat_session_meta);
                return Sucess("ok");
            }
            case 'delete': {
                const sessionId = `${data?.session_id ?? ""}`;
                const ownerId = owner_of(sessionId);
                mem.delete(ownerId, sessionId);
                return Sucess("ok");
            }
            case 'batch_delete': {
                for (const sid of (data?.session_ids ?? [])) {
                    const ownerId = mem.find_owner_by_session_id(sid);
                    if (ownerId) mem.delete(ownerId, sid);
                }
                return Sucess("ok");
            }
            case 'cmd_auto': {
                const sessionId = `${data?.session_id ?? ""}`;
                const ownerId = owner_of(sessionId);
                mem.sessions_update_cmd_auto_allow(ownerId, sessionId, data?.allow === true);
                return Sucess("ok");
            }
            case 'setting': {
                const sessionId = `${data?.session_id ?? ""}`;
                const ownerId = owner_of(sessionId);
                mem.sessions_update_setting(ownerId, sessionId, {
                    file_cwd_path: data?.file_cwd_path ?? "",
                });
                return Sucess("ok");
            }
            case 'sys_prompt': {
                const sessionId = `${data?.session_id ?? ""}`;
                const ownerId = owner_of(sessionId);
                mem.update_sys_prompt(ownerId, sessionId, data?.sys_prompt_id);
                return Sucess("ok");
            }
            case 'usage_stats': {
                const sessionId = `${data?.session_id ?? ""}`;
                const ownerId = owner_of(sessionId);
                return Sucess(mem.get_usage_stats(ownerId, sessionId));
            }
            case 'clear_messages': {
                const sessionId = `${data?.session_id ?? ""}`;
                const ownerId = owner_of(sessionId);
                await mem.clear_session_messages(ownerId, sessionId);
                return Sucess("ok");
            }
            case 'message_delete': {
                const sessionId = `${data?.session_id ?? ""}`;
                const ownerId = owner_of(sessionId);
                mem.delete_messages_from_session(ownerId, sessionId, data?.indices ?? []);
                return Sucess("ok");
            }
            default:
                throw "unknown action";
        }
    }

    // ============================================================
    //  非 chat/completions 的模型请求接口
    // ============================================================

    /**
     * 保存多模态请求到会话记录
     * 注意：此处不传 turnStats，由 appendTurn 内部自动计算 token
     */
    private async saveNonCompletionTurn(
        userId: string,
        sessionId: string | undefined,
        prompt: string,
        assistantMessage: ai_agent_message_item,
        env?: ai_agent_item_dotenv,
    ) {
        const session = await aiAgentMemoryService.ensure_session(userId, sessionId, prompt.slice(0, 28) );
        const userMsg: ai_agent_message_item = {
            role: "user",
            content: prompt,
        };
        // 不传 turnStats，让 appendTurn 内部自动计算 token（异步，不阻塞前端）
        await aiAgentMemoryService.appendTurn(userId, session.id, userMsg, assistantMessage, undefined, env ?? ai_agentService.opened_ai_config_env);
        return session.id;
    }

    /**
     * 图片生成接口 (POST /ai_agent/images/generations)
     * 自动保存会话记录
     */
    @Post("/images/generations")
    async imagesGenerate(@Body() data: {
        prompt: string;
        n?: number;
        size?: string;
        quality?: string;
        style?: string;
        session_id?: string;
    }, @Res() res: Response, @Req() ctx) {
        userService.have_user_auth(ctx.headers.authorization, UserAuth.ai_agent_page);
        const user = userService.get_user_info_by_token(ctx.headers.authorization);
        const userId = user?.id;
        try {
            const response = await llmImagesGenerate(data);
            const result = await response.json();
            if( result?.data == null) {
                throw result;
            }
            // 构造带多模态属性的 assistant 消息
            const images = (result?.data ?? []).map((img: any) => ({
                url: img.url,
                b64_json: img.b64_json,
                revised_prompt: img.revised_prompt,
            }));
            // const imageTexts = images
            //     .map((img: any, i: number) => `![生成图片${i + 1}](${img.url || `data:image/png;base64,${img.b64_json}`})${img.revised_prompt ? `\n> ${img.revised_prompt}` : ''}`)
            //     .join('\n\n');
            const assistantMsg: ai_agent_message_item = {
                role: "assistant",
                // content: imageTexts || `生成了 ${images.length} 张图片`,
                // content: `生成了 ${images?.length??0} 张图片`,
                images,
            };
            const finalSessionId = await this.saveNonCompletionTurn(userId, data?.session_id, data.prompt, assistantMsg);
            return Sucess({...result, session_id: finalSessionId});
        } catch (err) {
            const errorMessage = err?.message || "图片生成失败";
            let hint = "";
            if (errorMessage.toLowerCase().includes("size") || errorMessage.toLowerCase().includes("resolution")) {
                hint = "。提示：不同模型支持的 size 不同，常见的有 1024x1024、1792x1024、1024x1792（DALL-E 3）。您可以在聊天页面顶部的请求类型菜单中点击「图片参数设置」修改 size 参数。";
            }
            // 错误也保存到会话
            const errMsg: ai_agent_message_item = {
                role: "assistant",
                content: `❌ 图片生成失败: ${errorMessage}${hint}`,
            };
            await this.saveNonCompletionTurn(userId, data?.session_id, data.prompt, errMsg);
            return {code: 500, message: errorMessage + hint};
        }
    }

    /**
     * 文本转语音接口 (POST /ai_agent/audio/speech)
     * 自动保存会话记录
     */
    @Post("/audio/speech")
    async audioSpeech(@Body() data: {
        input: string;
        voice?: string;
        speed?: number;
        response_format?: string;
        session_id?: string;
    }, @Res() res: Response, @Req() ctx) {
        userService.have_user_auth(ctx.headers.authorization, UserAuth.ai_agent_page);
        const user = userService.get_user_info_by_token(ctx.headers.authorization);
        const userId = user?.id;
        try {
            const response = await llmAudioSpeech(data);
            // 音频直接返回二进制流
            const arrayBuffer = await response.arrayBuffer();
            const audioBuffer = Buffer.from(arrayBuffer);
            const mimeType = response.headers.get("content-type") || "audio/mpeg";
            const base64Audio = audioBuffer.toString('base64');

            // 保存到会话
            const assistantMsg: ai_agent_message_item = {
                role: "assistant",
                content: `[音频文件: ${(data.input || '').slice(0, 50)}...]`,
                audio: { data: base64Audio, mime_type: mimeType },
            };
            const finalSessionId = await this.saveNonCompletionTurn(userId, data?.session_id, data.input, assistantMsg);

            // 仍然返回二进制
            res.setHeader("Content-Type", mimeType);
            res.setHeader("X-Session-Id", finalSessionId);
            res.send(audioBuffer);
        } catch (err) {
            const errMsg: ai_agent_message_item = {
                role: "assistant",
                content: `❌ 语音合成失败: ${err?.message || "未知错误"}`,
            };
            await this.saveNonCompletionTurn(userId, data?.session_id, data.input, errMsg);
            res.status(500).send(err?.message || "语音合成失败");
        }
    }

    /**
     * Embeddings 接口 (POST /ai_agent/embeddings)
     * 自动保存会话记录
     */
    @Post("/embeddings")
    async embeddings(@Body() data: {
        input: string | string[];
        encoding_format?: string;
        dimensions?: number;
        session_id?: string;
    }, @Res() res: Response, @Req() ctx) {
        userService.have_user_auth(ctx.headers.authorization, UserAuth.ai_agent_page);
        const user = userService.get_user_info_by_token(ctx.headers.authorization);
        const userId = user?.id;
        try {
            const response = await llmEmbeddings(data);
            const result = await response.json();
            const embeddingsData = result?.data ?? [];
            const firstDim = embeddingsData[0]?.embedding?.length ?? 0;
            const summary = `向量维度: ${firstDim}, 数量: ${embeddingsData.length}`;
            const assistantMsg: ai_agent_message_item = {
                role: "assistant",
                content: `✅ Embeddings 结果 - ${summary}\n\`\`\`json\n${JSON.stringify(result, null, 2).slice(0, 2000)}\n\`\`\``,
                embeddings: result,
            };
            const finalSessionId = await this.saveNonCompletionTurn(userId, data?.session_id, typeof data.input === 'string' ? data.input : data.input.join(', '), assistantMsg);
            return Sucess({...result, session_id: finalSessionId});
        } catch (err) {
            const errMsg: ai_agent_message_item = {
                role: "assistant",
                content: `❌ Embeddings 请求失败: ${err?.message || "未知错误"}`,
            };
            await this.saveNonCompletionTurn(userId, data?.session_id, typeof data.input === 'string' ? data.input : data.input.join(', '), errMsg);
            return {code: 500, message: err?.message || "Embeddings 请求失败"};
        }
    }

    // ============================================================


    /**
     * 客户端主动取消正在进行的 AI 聊天
     */
    @msg(CmdType.ai_chat_abort)
    async aiChatAbort(data: WsData<any>) {
        const ctx = data.context || {};
        const wss = data.wss as Wss;
        userService.have_user_auth(wss.token, UserAuth.ai_agent_page);
        const { session_id } = ctx;
        if (session_id) {
            // 统一走 abortChat：它除了 abort controller，还会立刻销掉 running 登记，
            // 避免 chat_core 吞掉 AbortError 时列表一直转圈。
            ai_agentService.abortChat(session_id);
        }
        return '';
    }

    /**
     * 前端用当前 ws 连接订阅 / 退订某个正在运行的会话（切换/刷新会话时调用）。
     * body(context): { session_id: string, subscribe: boolean }
     * 订阅后，该会话的实时输出(ai_chat_msg/end/error)只推给这些“绑定”了该会话的连接，
     * 而非向该用户所有连接广播。
     */
    @msg(CmdType.ai_chat_subscribe)
    async aiChatSubscribe(data: WsData<any>) {
        const ctx = data.context || {};
        const wss = data.wss as Wss;
        userService.have_user_auth(wss.token, UserAuth.ai_agent_page);
        const { session_id, subscribe } = ctx;
        if (!session_id) return '';
        const user = userService.get_user_info_by_token(wss.token);
        const userId = user?.id;
        if (subscribe) {
            ai_agentService.subscribeSession(userId, session_id, wss);
        } else {
            ai_agentService.unsubscribeSession(userId, session_id, wss);
        }
        // 连接关闭时，自动移除它在所有正在运行会话里的订阅，避免僵尸订阅
        wss.setClose(() => {
            ai_agentService.unsubscribeAllByWss(userId, wss.id);
        });
        return '';
    }

    /**
     * 客户端确认某个 ask_user 交互卡片。
     * body(context): { session_id: string, ask_id: string, answer: any }
     *
     * 处理流程：
     *  1. 把对应 ask_user 的 confirmed 置为 true，记录 answer
     *  2. 找到该 ask_user 之后、assistant 消息里悬空的 tool_call（没有 tool_call_ends 的）
     *  3. 命令确认 → 真正执行并补 tool_call_ends；tool 确认 → 直接把用户答案作为结果补上
     *  4. 落盘后继续跑这一轮
     */
    @msg(CmdType.ai_chat_confirm)
    async aiChatConfirm(data: WsData<any>) {
        const ctx = data.context || {};
        const wss = data.wss as Wss;
        userService.have_user_auth(wss.token, UserAuth.ai_agent_page);
        const user = userService.get_user_info_by_token(wss.token);
        if (!user) throw new Error("user not found");
        const { session_id, ask_id, answer } = ctx;
        if (!session_id || !ask_id) return '';
        await ai_agentService.confirmAsk(user.id, session_id, ask_id, answer, wss);
        return '';
    }

    @msg(CmdType.ai_load_info)
    async get_info(data: WsData<any>) {
        const wss = (data.wss as Wss)
        userService.have_user_auth(wss.token, UserAuth.ai_agent_setting);
        ai_agentService.all_wss_set.add(wss)
        wss.setClose(()=>{
            ai_agentService.all_wss_set.delete(wss)
        })
        return ai_agentService.docs_info
    }

    // 知识库：把单个文件/目录加入 AI 知识库索引
    @Post("/docs_load_file")
    async docs_load_file(@Req() ctx, @Body() data: any) {
        userService.have_user_auth(ctx.headers.authorization, UserAuth.ai_agent_setting);
        // 路径校验：只能加载当前用户可访问范围内的文件，避免越权读取服务器任意文件
        userService.check_user_path(ctx.headers.authorization, data?.param_path);
        await ai_agentService.load_one_file(ctx.headers.authorization, data.param_path)
        return  Sucess("")
    }

    // @Post("/docs_load_restart")
    // async docs_load_restart(@Req() ctx, @Body() data: any) {
    //     userService.check_user_auth(ctx.headers.authorization, UserAuth.ai_agent_setting);
    //     await ai_agentService.close_index()
    //     await ThreadsFilecat.restart()
    //     Wss.sendToAllClient(CmdType.ai_load_info, ai_agentService.docs_info,ai_agentService.all_wss_set)
    //     ai_agentService.init_search_docs().catch(console.error);
    //     return  Sucess("")
    // }

    // @Post("/docs_load_close")
    // async docs_load_close(@Req() ctx, @Body() data: any) {
    //     userService.check_user_auth(ctx.headers.authorization, UserAuth.ai_agent_setting);
    //     await ai_agentService.close_index()
    //     Wss.sendToAllClient(CmdType.ai_load_info, ai_agentService.docs_info,ai_agentService.all_wss_set)
    //     return  Sucess("")
    // }

    // 知识库是否开启
    @Get("/docs_on_get")
    async docs_on_get(@Req() ctx) {
        userService.have_user_auth(ctx.headers.authorization, UserAuth.ai_agent_setting);
        return Sucess(ai_agentService.docs_switch_get())
    }
    @Post("/docs_on_set")
    async docs_on_set(@Req() ctx, @Body() data: any) {
        userService.have_user_auth(ctx.headers.authorization, UserAuth.ai_agent_setting);
        DataUtil.set(data_common_key.ai_agent_status,data.status, file_key.ai_setting_data)
        if(ai_agentService.docs_switch_get()) {
            await ai_agentService.init()
            Wss.sendToAllClient(CmdType.ai_load_info, ai_agentService.docs_info,ai_agentService.all_wss_set)
        } else {
            await ai_agentService.close_index()
        }
        return Sucess("")
    }

    // 知识库：把单个文件/目录从索引中删除（只删索引，不删磁盘文件）
    @Post("/docs_del")
    async docs_del(@Req() ctx, @Body() data: any) {
        userService.have_user_auth(ctx.headers.authorization, UserAuth.ai_agent_setting);
        // 路径校验：只能操作当前用户可访问范围内的文件索引
        userService.check_user_path(ctx.headers.authorization, data?.param_path);
        ai_agentService.delete_index_with_progress(data.param_path).catch(console.error);
        return  Sucess("")
    }

    /**
     * 校验用户是否有「AI 模型管理」能力：
     * 拥有「允许切换 AI 模型」(ai_model_switch) 或「AI 配置」(ai_agent_setting) 任一权限即可。
     */
    private check_ai_model_manage(token: string) {
        if (userService.have_user_auth(token, UserAuth.ai_model_switch, false)) return;
        // 没有切换权限时，再要求 AI 配置权限（不通过则抛错）
        userService.have_user_auth(token, UserAuth.ai_agent_setting, true);
    }

    /**
     * 获取所有供应商及其可选模型（聊天主页模型选择器使用）。
     * 仅返回已开启且配置了模型列表的供应商，且**不含 token/key 等敏感字段**。
     *
     * 权限：只需要「AI 聊天页」权限即可读取。
     * 这是只读的展示数据（供应商备注/地址/模型名），任何能进聊天页的用户都要能拿到，
     * 否则模型选择器会空白；能否**切换**由 set_active_model 单独校验 ai_model_switch。
     */
    @Get("/public_models")
    async publicModels(@Req() ctx) {
        userService.have_user_auth(ctx.headers.authorization, UserAuth.ai_agent_page);
        return Sucess(ai_agentService.get_public_models());
    }

    /**
     * 切换当前激活的供应商与模型（前端模型选择器调用） 所有用户公用一个模型
     * 权限：拥有「允许切换 AI 模型」或「AI 配置」任一即可。
     */
    @Post("/set_active_model")
    async setActiveModel(@Req() ctx, @Body() data: { index: number; model_name: string }) {
        this.check_ai_model_manage(ctx.headers.authorization);
        ai_agentService.set_active_model(Number(data.index), data.model_name);
        return Sucess("ok");
    }

    // 获取系统会话提示词列表（聊天页面使用，不需要setting权限）
    @Get("/system_prompts")
    async system_prompts(@Req() ctx) {
        userService.have_user_auth(ctx.headers.authorization, UserAuth.ai_agent_page);
        return Sucess(settingService.ai_system_prompts_get());
    }

    // ===== AI 后台进程管理 WS 路由 =====

    /**
     * 校验某个后台进程是否属于当前登录用户，是则返回进程记录，否则返回 null。
     * 进程记录只带 session_id，而 session 是按用户隔离的，因此用会话归属者反查。
     */
    private check_bg_process_owner(token: string, pid: number) {
        const record = backgroundProcessManager.getProcessOutput(pid);
        if (!record) return null;
        const user = userService.get_user_info_by_token(token);
        // root 可以管理所有进程；普通用户只能碰自己会话下的进程
        if (user?.is_root || user?.is_admin) return record;
        const owner = aiAgentMemoryService.find_owner_by_session_id(record.session_id);
        if (!owner || `${owner}` !== `${user?.id}`) return null;
        return record;
    }

    /** 客户端请求后台进程列表 */
    @msg(CmdType.ai_bg_process_list_req)
    async aiBgProcessList(data: WsData<any>) {
        const wss = data.wss as Wss;
        userService.have_user_auth(wss.token, UserAuth.ai_agent_page);
        const user = userService.get_user_info_by_token(wss.token);
        const ctx = data.context || {};
        // 普通用户只能看到自己会话下的进程，避免跨用户窥探他人命令
        let processes = backgroundProcessManager.listProcesses(ctx.session_id || undefined);
        if (!user?.is_root && !user?.is_admin) {
            processes = processes.filter((it) => {
                const owner = aiAgentMemoryService.find_owner_by_session_id(it.session_id);
                return owner && `${owner}` === `${user?.id}`;
            });
        }
        return { processes };
    }

    /** 客户端请求某个进程的输出 */
    @msg(CmdType.ai_bg_process_output_req)
    async aiBgProcessOutput(data: WsData<any>) {
        const wss = data.wss as Wss;
        userService.have_user_auth(wss.token, UserAuth.ai_agent_page);
        const ctx = data.context || {};
        const { pid } = ctx;
        // 归属校验：非 root 用户不能读取他人会话进程的输出
        const result = this.check_bg_process_owner(wss.token, pid);
        if (!result) {
            return { success: false, message: `进程 PID=${pid} 不存在或无权访问。` };
        }
        let output = "";
        try {
            if (await FileUtil.access(result.output_file)) {
                // 按进程实际输出编码解码，cmd 在中文 Windows 上是 GBK
                output = decode_output(await FileUtil.readFileSync(result.output_file), result.output_encoding);
            }
        } catch (e: any) {
            return { success: false, message: `读取输出失败: ${e.message}` };
        }
        return {
            success: true,
            pid,
            running: result.running,
            output_file: result.output_file,
            output,
        };
    }

    /** 客户端请求终止某个进程 */
    @msg(CmdType.ai_bg_process_kill_req)
    async aiBgProcessKill(data: WsData<any>) {
        const wss = data.wss as Wss;
        userService.have_user_auth(wss.token, UserAuth.ai_agent_page);
        const ctx = data.context || {};
        const { pid } = ctx;
        // 归属校验：非 root 用户不能终止他人会话的进程
        if (!this.check_bg_process_owner(wss.token, pid)) {
            return { success: false, pid, message: "进程不存在或无权操作" };
        }
        const killed = backgroundProcessManager.killProcess(pid);
        return { success: killed, pid, message: killed ? "进程已终止" : "进程不存在或已退出" };
    }

    // ===== AI 远程命令执行（filecat 挂载：本机的 AI 命令工具发到对端执行） =====

    /**
     * 对端 FileCat 的 AI 命令工具把命令发到这里执行。
     *
     * 用本机的 SystemUtil.command（真实 shell），不用 pty-shell——它不是真 shell，
     * 跑不了 &、管道和引号。session_id 由对端传进来，作为本机的 command_id，
     * 连接断开时据此终止它起的命令。
     */
    @msg(CmdType.ai_remote_cmd_exec)
    async aiRemoteCmdExec(data: WsData<any>) {
        const wss = data.wss as Wss;
        userService.have_user_auth(wss.token, UserAuth.ai_agent_page);
        const ctx = data.context || {};
        const session_id = String(ctx.session_id ?? "");
        this.trackRemoteSession(wss, session_id);
        try {
            // cwd 必须是绝对路径，spawn 收到相对路径会直接启动失败。
            // 绝对路径原样使用，相对路径才补到对端文件根目录上
            const root_path = settingService.getFileRootPath(wss.token);
            const cwd = ctx.cwd && path.isAbsolute(ctx.cwd) ? ctx.cwd : path.join(root_path, ctx.cwd ?? "");
            const output = await SystemUtil.command(session_id, {cmd: ctx.cmd, cwd}, {
                timeout: ctx.timeout,
                shell: ctx.shell,
                use_shell: ctx.use_shell,
                extra_env: ctx.extra_env,
            });
            return {code: 0, output};
        } catch (e: any) {
            return {code: 1, output: "", error: e?.message ?? String(e)};
        }
    }

    /** 对端 AI 工具的后台执行命令 */
    @msg(CmdType.ai_remote_cmd_exec_bg)
    async aiRemoteCmdExecBg(data: WsData<any>) {
        const wss = data.wss as Wss;
        userService.have_user_auth(wss.token, UserAuth.ai_agent_page);
        const ctx = data.context || {};
        const session_id = String(ctx.session_id ?? "");
        this.trackRemoteSession(wss, session_id);
        const root_path = settingService.getFileRootPath(wss.token);
        const cwd = ctx.cwd && path.isAbsolute(ctx.cwd) ? ctx.cwd : path.join(root_path, ctx.cwd ?? "");
        const info = backgroundProcessManager.execBackground(
            ctx.cmd, cwd, session_id,
            {shell: ctx.shell, use_shell: ctx.use_shell, extra_env: ctx.extra_env},
        );
        return info;
    }

    /** 对端 AI 工具要后台进程列表 */
    @msg(CmdType.ai_remote_cmd_bg_list)
    async aiRemoteCmdBgList(data: WsData<any>) {
        const wss = data.wss as Wss;
        userService.have_user_auth(wss.token, UserAuth.ai_agent_page);
        const ctx = data.context || {};
        this.trackRemoteSession(wss, ctx.session_id);
        return backgroundProcessManager.listProcesses(ctx.session_id || undefined);
    }

    /** 对端 AI 工具读某个后台进程的输出 */
    @msg(CmdType.ai_remote_cmd_bg_output)
    async aiRemoteCmdBgOutput(data: WsData<any>) {
        const wss = data.wss as Wss;
        userService.have_user_auth(wss.token, UserAuth.ai_agent_page);
        const {pid} = data.context || {};
        const record = backgroundProcessManager.getProcessOutput(pid);
        this.trackRemoteSession(wss, record?.session_id);
        if (!record) {
            return {success: false, message: `进程 PID=${pid} 不存在或已被清理。`};
        }
        let output = "";
        try {
            if (await FileUtil.access(record.output_file)) {
                output = decode_output(await FileUtil.readFileSync(record.output_file), record.output_encoding);
            }
        } catch (e: any) {
            return {success: false, message: `读取输出失败: ${e.message}`, output_file: record.output_file};
        }
        const MAX_OUTPUT = 50000;
        if (output.length > MAX_OUTPUT) {
            output = output.slice(output.length - MAX_OUTPUT) +
                `\n\n[输出过长，已截断，完整内容见文件: ${record.output_file}]`;
        }
        return {
            success: true,
            pid,
            running: record.running,
            output_file: record.output_file,
            output: output || (record.running ? "(进程正在运行，暂无输出)" : "(无输出)"),
        };
    }

    /** 对端 AI 工具终止某个后台进程 */
    @msg(CmdType.ai_remote_cmd_bg_kill)
    async aiRemoteCmdBgKill(data: WsData<any>) {
        const wss = data.wss as Wss;
        userService.have_user_auth(wss.token, UserAuth.ai_agent_page);
        const {pid} = data.context || {};
        this.trackRemoteSession(wss, backgroundProcessManager.getProcessOutput(pid)?.session_id);
        const killed = backgroundProcessManager.killProcess(pid);
        return {
            success: killed,
            pid,
            message: killed ? `已成功关闭进程 pid=${pid}，包括其所有子进程。` : `进程 PID=${pid} 不存在或已退出。`,
        };
    }

    /** 记录这条连接用过的 session_id，并在首次使用时挂上断连清理 */
    private trackRemoteSession(wss: Wss, session_id?: string) {
        let ids = this.remote_sessions.get(wss.id);
        if (!ids) {
            ids = new Set<string>();
            this.remote_sessions.set(wss.id, ids);
            // 一个连接只挂一次，断连后按它用过的所有 session 清掉命令和后台进程
            wss.setClose(() => {
                const closing = this.remote_sessions.get(wss.id);
                this.remote_sessions.delete(wss.id);
                if (!closing) return;
                for (const id of closing) {
                    SystemUtil.kill_command(id);
                    for (const proc of backgroundProcessManager.listProcesses(id)) {
                        backgroundProcessManager.killProcess(proc.pid);
                    }
                }
            });
        }
        if (session_id) {
            ids.add(session_id);
        }
    }

    /** ws.id -> 这条连接用过的 session_id，用于断连时清理 */
    private remote_sessions = new Map<string, Set<string>>();

    // ===== MCP 服务加载 WS 路由 =====

    /**
     * 客户端请求重新加载 MCP 服务（保存配置后调用）。
     *
     * 用 WebSocket 而不是 HTTP 的原因：
     *   MCP server 启动可能很慢（npx/uvx 冷启动、网络超时），
     *   走 HTTP 会把保存接口阻塞几十秒甚至超时；
     *   走 WS 可以立即返回，然后通过 mcp_status 持续推送每台的加载状态。
     *
     * 注意：这里不 await 整个加载过程，立即返回，加载进度由 mcp_status 推送。
     */
    @msg(CmdType.mcp_reload)
    async mcpReload(data: WsData<any>) {
        const wss = data.wss as Wss;
        userService.have_user_auth(wss.token, UserAuth.ai_agent_setting);

        // 把当前连接登记为「MCP 状态订阅者」，加载状态变化时推给它（可能是多个标签页）。
        ai_agentMcpService.add_status_subscriber(wss);
        wss.setClose(() => {
            ai_agentMcpService.remove_status_subscriber(wss);
        });

        // 先把当前已有状态回推一次，避免前端在加载很快时错过首批推送
        wss.send(CmdType.mcp_status, {
            status: ai_agentMcpService.get_load_status(),
            done: false
        });

        // 后台异步执行，立即返回，不阻塞 WS 消息循环。
        // reload() 内部自带「新一轮取代上一轮」的抢占逻辑，重复保存会自动中止上一次加载。
        ai_agentMcpService.reload().catch((err) => {
            console.error("MCP reload 异常:", err);
        });

        return "";
    }

}

// 注入进程数变化回调：通过 WS 广播给所有在线客户端
backgroundProcessManager.onCountChange = (count: number) => {
    Wss.sendToAllClient(CmdType.ai_bg_process_count_notify, { count });
};
