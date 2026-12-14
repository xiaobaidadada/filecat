import {AiToolItem} from "../../../plugin";
import {Response} from "express";
import {Readable} from "stream";
import os from "os";
import {ai_agent_params_type, Ai_agentTools, Ai_agentTools_type, tools_des_map} from "./tools/ai_agent.tools";
import {settingService} from "../setting/setting.service";
import {ai_agentMcpService} from "./ai_agent.mcp";
import path from "path";
import {userService} from "../user/user.service";
import {exec_type} from "pty-shell";
import {shellServiceImpl} from "../shell/shell.service";
import {UserAuth, UserData} from "../../../common/req/user.req";
import {Env} from "../../../common/node/Env";
import {parse_yaml, stringify_yaml} from "../../../common/node/yaml.util";
import {FileUtil} from "../file/FileUtil";
import {FileServiceImpl} from "../file/file.service";
import {matchGitignore} from "../../../common/StringUtil";
import {formatDuration, formatFileSize} from "../../../common/ValueUtil";
import {AsyncPool} from "../../../common/ListUtil";
import {Wss, WsUtil} from "../../../common/frame/ws.server";
import {CmdType, WsData} from "../../../common/frame/WsData";
import {isAbsolutePath} from "../../../common/path_util";
import {CommonUtil} from "../../../common/common.util";
import {start_worker_threads, ThreadsFilecat} from "../../threads/filecat/threads.filecat";
import {threads_msg_type} from "../../threads/threads.type";
import {DataUtil} from "../data/DataUtil";
import {data_common_key, data_dir_tem_name, file_key} from "../data/data_type";
import {pinyin} from "pinyin-pro";
import {hash_str_to_number} from "../../../common/node/value.util";
import {ServerEvent} from "../../other/config";
import {chat_core, MountPromptInfo} from "./chat.core";
import {require_driver} from "../file/mount_adapter";
import type {TcpProxyDriver} from "../mount/driver/tcp_proxy_driver";
import {aiAgentMemoryService} from "./ai_agent.memory";
import {
    ai_agent_content,
    apply_global_config,
    ai_agent_Item,
    ai_agent_item_dotenv, ai_agent_message_attachment_item, ai_agent_message_item, ai_agent_message_list,
    ai_agent_option_item_extra,
    ai_docs_item,
    ai_docs_load_info,
    ai_docs_setting_param,
    getContentAsString, ai_chat_send_message,
    merge_request_param,
} from "../../../common/req/filecat.ai.pojo";
import {llmAudioSpeech, llmEmbeddings, llmImagesGenerate, llmPost, readLlmResponse} from "./llm_request";
import {robotService} from "./api_robot/robotService";
import {wss_interface} from "../../../common/frame/type";

const {
    cut,
    cut_all,
    cut_for_search,
    tokenize,
    add_word,
} = require("jieba-wasm");


// export let API_KEY = process.env.AI_API_KEY;
// export let BASE_URL = "https://ark.cn-beijing.volces.com/api/v3/chat/completions";
// export let MODEL = "doubao-seed-1-6";
// export let ai_config: ai_agent_Item
// export let ai_config_env = new ai_agent_item_dotenv()
export let ai_config_search_doc = new ai_docs_setting_param()

/** 注册为 tool 的 model 配置列表 */
export let ai_tool_models: ai_agent_Item[] = [];

/** 拼接远端（网盘侧）绝对路径：根目录 + 挂载内相对路径 */
function join_remote_path(root_dir: string | undefined, inner_path: string | undefined): string {
    const root = root_dir || "/";
    const inner = String(inner_path ?? "").replace(/^\/+|\/+$/g, "");
    if (!inner) return root;
    return root.endsWith("/") ? root + inner : `${root}/${inner}`;
}

// 判断是否中文
function isChinese(str: string) {
    return /[\u4e00-\u9fa5]/.test(str);
}

function formatAttachmentTitle(attachments?: ai_agent_message_attachment_item[]) {
    if (!attachments?.length) return "";
    return attachments.map(it => it.name).filter(Boolean).slice(0, 3).join(", ");
}

type   runningChat_type  = {
    controller: AbortController;
    /**
     * 本会话正在执行的这轮中，已经流式输出的完整消息列表（未落盘，供 session/get 拉取实时预览）。
     * 由 chat_core.chat 在内部直接 push 到该共享引用上，外部可实时读取。
     * 注意：该列表只包含 assistant 消息（chat() 内部只 push assistant），不含本轮 user 消息。
     */
    once_messages_list: ai_agent_message_list;
    /** 本轮用户消息（在 chat_ws 开头由 appendUserMessage 落盘，这里额外保存一份，
        用于 session/get 的 live_messages 预览：让前端切回正在执行的会话时也能看到“我刚发的那条”，
        避免因尚未落盘/切回瞬间读不到而看不到自己的消息。 */
    last_user_message: ai_agent_message_item | null;
    /**
     * 订阅了本会话的连接 id 集合（wss.id）。
     * 订阅机制：切换会话时前端用当前 ws 调 ai_chat_subscribe 把连接绑定到该会话，
     * 后端只向这些订阅连接推送本会话的实时输出，而非向该用户所有连接广播。
     * 发起方连接也会自动成为订阅者。
     */
    subscribers: Set<string>;
    /** 会话对应的用户 id（用于 session/get 校验） */
    user_id: string;
    started_at: number;
};

/**
 * 边输出部分结果，边进行工具调用，这是怎么做到的
 */
export class Ai_agentService {

    docs_data_map: Map<number, {
        // path?: string,
        // path_hash:number;
        // content:string,
        // file_name?: string
        time_stamp: number
    }> = new Map()
    docs_info = new ai_docs_load_info()
    public all_wss_set = new Set<Wss>;

    public opened_ai_config: ai_agent_Item
    public opened_ai_config_env = new ai_agent_item_dotenv()


    public async search_docs({keywords}: { keywords: string[] }) {
        const scoreMap = new Map<string, number>();
        const new_keywords:any = {}
        for (const k of keywords) {
            if (!k) continue;
            // 原文关键词
            new_keywords[k] = 1;
            if (isChinese(k)) {
                // 分词后的关键词
                for (const k2 of cut_for_search(k, true)) {
                    if (k2) new_keywords[k2] = 1;
                }
                // 中文转拼音全拼（无声调）
                const pyFull = pinyin(k, {toneType: "none"});
                if (pyFull) {
                    // new_keywords[pyFull] = 1;
                    new_keywords[pyFull.replace(/\s+/g, "")] = 1;
                }
            } else {
                // 拼音转汉字不行
            }
        }
        let keys = [...new Set(
            Object.keys(new_keywords)
                .map(k => k.toLowerCase().trim())
                .filter(Boolean)
        )];
        // 合并成一个查询
        keys = [keys.join(" ")]
        // if(keys.length > 1) {
        //     keys.push(keywords.join(" "))
        // }
        const r_list = await Promise.all(
            keys.map(k =>
                ThreadsFilecat.post(threads_msg_type.docs_search, {key: k}, 60000)
            )
        );
        for (let i = 0; i < r_list.length; i++) {
            const {ids, names_ids} = r_list[i];
            let extra_weight = 0
            // if (r_list.length > 1 && r_list.length -1 === i) {
            //     extra_weight += 2
            // }
            for (let i = 0; i < ids.length; i++) {
                const id = ids[i];
                const weight = 1 / (i + 1) + extra_weight;
                scoreMap.set(id, (scoreMap.get(id) || 0) + weight);
            }
            for (let i = 0; i < names_ids.length; i++) {
                const id = names_ids[i];
                const weight = 1 / (i + 1) + extra_weight + 0.5; // 名字比内容的匹配度更重要一点
                scoreMap.set(id, (scoreMap.get(id) || 0) + weight);
            }
        }
        const sorted = [...scoreMap.entries()]
            .sort((a, b) => b[1] - a[1]) // 从大到小排序 按得分排序
            .map(([id]) => id); // 只保留 key也就是id
        const results: {
            file_name: string,
            content: string
        }[] = []
        let total_char_num = 0
        for (const id of sorted) {
            if (total_char_num >= ai_config_search_doc.docs_max_char_num) {
                break;
            }
            // const hash_id = hash_str_to_number(id)
            // const file = this.docs_data_map.get(hash_id)
            const content = (await FileUtil.readFileSync(id)).toString()
            results.push({
                file_name: id,
                content
            })
            total_char_num += content.length
        }
        return `知识库搜索结果 ${JSON.stringify({
            results
        })}`;
    }

    private init_search_docs_param() {
        // if (!this.docs_switch_get()) return;
        const setting = settingService.ai_docs_setting()
        Env.load(setting.param, ai_config_search_doc);
        // console.log(`ai知识库参数`, JSON.stringify(config_search_doc))
    }

    async load_one_file(token: string, param_path: string) {
        if (!this.docs_switch_get()) return;
        const root_path = settingService.getFileRootPath(token);
        let sysPath = decodeURIComponent(param_path)
        if (isAbsolutePath(sysPath)) {

        } else {
            sysPath = path.join(root_path, sysPath);
        }
        userService.check_user_path(token, sysPath)
        await this.load_search_docs([{
            auto_load: true,
            dir: sysPath
        }])
    }

    private async add_content(file_path: string) {
        return  ThreadsFilecat.post(threads_msg_type.docs_add, {
            use_zh_segmentation:
            ai_config_search_doc.use_zh_segmentation
            , file_path,
            mtime: this.docs_data_map.get(hash_str_to_number(file_path))?.time_stamp
        }, 60 * 1000)
    }

    private async remove_content(file_path: string) {
        await ThreadsFilecat.post(threads_msg_type.docs_del, {
            file_path
        }, 60 * 1000)
        this.docs_data_map.delete(hash_str_to_number(file_path));
    }

    public async close_index() {
        this.running_num++;
        if(ThreadsFilecat.is_running)
            await ThreadsFilecat.post(threads_msg_type.docs_close, {}, 60 * 1000)
        ai_agentService.docs_data_map.clear()
        await ThreadsFilecat.close()
        this.docs_info.init_statics(0)
    }

    running_num = 1 // 用于终止 正在 加载文件的函数

    private push_wss(now: number) {
        this.docs_info.consume_time_ms_len = Date.now() - now
        this.docs_info.total_num = this.docs_data_map.size
        Wss.sendToAllClient(CmdType.ai_load_info, this.docs_info, this.all_wss_set)
    }

    async init() {
        this.load_key()
        await ThreadsFilecat.close()
        this.init_search_docs_param()
        await ai_agentMcpService.reload().catch(console.error);
        // 启动机器人服务
        await this.reloadRobots().catch(console.error);
        if (!this.docs_switch_get()) return;
        start_worker_threads()
        const body:any = {index_storage_type: ai_config_search_doc.index_storage_type}
        if (ai_config_search_doc.index_storage_type === 'sqlite') {
            body['db_path'] = DataUtil.get_file_path(data_dir_tem_name.sys_database_dir, file_key.fts5_rag_db)
        }
        await ThreadsFilecat.post(threads_msg_type.docs_init, body, 60 * 1000)
        this.load_search_docs().catch(console.error);
    }

    // 加载文件 进入索引
    private async load_search_docs(target_list?: ai_docs_item[]) {
        if (!this.docs_switch_get()) return;
        const now = Date.now();

        // const is_one_load = target_list != null;
        this.docs_info.init_statics(0)

        this.push_wss(now)

        const dir_recursion_depth = ai_config_search_doc.dir_recursion_depth
        const list = target_list || settingService.ai_docs_setting().list;
        if (!list?.length) {
            // if(ThreadsFilecat.is_running) {
            //     await ThreadsFilecat.forceTerminateAll()
            // }
            return;
        }

        // 可以正式开始了
        let running_num = this.running_num


        // 特殊路径判断
        let ignore_list: string[] = []
        let allow_list: string[] = []
        // let ignore_list_str = []
        if (ai_config_search_doc.ignore_dir) {
            if (typeof ai_config_search_doc.ignore_dir === 'string') {
                ignore_list.push(ai_config_search_doc.ignore_dir);
            } else {
                if (Array.isArray(ai_config_search_doc.ignore_dir)) {
                    ignore_list = ai_config_search_doc.ignore_dir
                }
            }
        }
        if (ai_config_search_doc.allow_file_path) {
            if (typeof ai_config_search_doc.allow_file_path === 'string') {
                allow_list.push(ai_config_search_doc.allow_file_path);
            } else {
                if (Array.isArray(ai_config_search_doc.allow_file_path)) {
                    allow_list = ai_config_search_doc.allow_file_path
                }
            }
        }


        const files_set = new Set<number>();
        let update_file_num = 0
        let await_file_total = ai_config_search_doc.await_file_num ?? 0;
        // let file_char_num = 0
        const add_file_path_list: string[] = []
        const update_file_path_list: string[] = []
        // const delete_file_path_list: string[] = []
        // 处理单个文件
        const handleFile = async (file_path: string, file_name: string) => {
            if (files_set.size >= ai_config_search_doc.max_file_num) {
                return;
            }
            if (running_num != this.running_num) return;
            if (ai_config_search_doc.allow_file_path) {
                let ok = false
                for (const allow of allow_list) {
                    if (matchGitignore(file_path, allow)) {
                        ok = true
                        break
                    }
                }
                if (!ok) return
            }
            if (await_file_total <= 0) {
                await_file_total = ai_config_search_doc.await_file_num ?? 0;
                if (ai_config_search_doc.await_time_ms_len) {
                    await CommonUtil.sleep(ai_config_search_doc.await_time_ms_len);
                }
            } else {
                await_file_total--
            }
            const file_stats = await FileUtil.statSync(file_path);
            if (!file_stats.isFile()) return;
            if (file_stats.size > ai_config_search_doc.max_file_byte_size) {
                return;
            }
            this.docs_info.size += file_stats.size;
            const hash_id = hash_str_to_number(file_path);
            if (this.docs_data_map.has(hash_id)) {
                const it = this.docs_data_map.get(hash_id)!;
                const mtime = file_stats.mtime.getTime();

                if (it.time_stamp === mtime) {
                    // 文件没变，跳过
                } else {
                    it.time_stamp = mtime;
                    update_file_path_list.push(file_path);
                    update_file_num++
                }
            } else {
                add_file_path_list.push(file_path);
                this.docs_data_map.set(hash_id, {
                    // file_name,
                    time_stamp: file_stats.mtime.getTime(),
                    // path: file_path,
                });
                update_file_num++
            }
            this.docs_info.num++
            files_set.add(hash_id);
        };
        const async_poll = new AsyncPool(ai_config_search_doc.max_file_concurrency)


        // 递归遍历目录
        // 递归遍历目录（带深度控制）
        const walkDir = async (dir: string, depth: number) => {
            // 超过最大递归深度，直接返回
            if (depth > dir_recursion_depth) {
                return;
            }
            if (running_num != this.running_num) return;
            const stat = await FileUtil.statSync(dir);
            if (stat.isFile()) {
                await async_poll.run(() => handleFile(dir, path.basename(dir)));
                return;
            }
            const entries = await FileUtil.readdirSync(dir);

            for (const entry of entries) {
                if (files_set.size >= ai_config_search_doc.max_file_num) {
                    return;
                }
                const fullPath = path.join(dir, entry);
                let ok = false;
                for (const ignore of ignore_list) {
                    if (matchGitignore(entry, ignore)) {
                        ok = true;
                        // ignore_list_str.push(entry);
                        break;
                    }
                }
                if (ok) continue;
                const stat = await FileUtil.statSync(fullPath);

                if (stat.isDirectory()) {
                    // 只有在没超过深度时才递归
                    if (depth < dir_recursion_depth) {
                        await walkDir(fullPath, depth + 1);
                    }
                } else if (stat.isFile()) {
                    await async_poll.run(() => handleFile(fullPath, entry));
                }
            }
            this.push_wss(now)
        };


        const total = list.length;
        // 扫描配置中的目录
        for (let i = 0; i < list.length; i++) {
            const it = list[i];
            if (it.auto_load) {
                await walkDir(it.dir, 0);
            }
        }


        const totalFiles = add_file_path_list.length + update_file_path_list.length
        let processed = 0;
        for (const file_path of add_file_path_list) {
            this.docs_info.char_num += (await this.add_content(file_path))?.char_num??0;
            processed++;
            this.docs_info.progress = ((processed / totalFiles) * 100).toFixed(2);
            this.push_wss(now)
        }
        for (const file_path of update_file_path_list) {
            await this.remove_content(file_path);
            this.docs_info.char_num += (await this.add_content(file_path))?.char_num??0;
            processed++;
            this.docs_info.progress = ((processed / totalFiles) * 100).toFixed(2);
            this.push_wss(now)
        }

        // for (const file_path of delete_file_path_list) {
        //     await this.remove_content(file_path)
        //     processed++;
        //     this.docs_info.progress = ((processed / totalFiles) * 100).toFixed(2);
        //     this.push_wss(now)
        // }
        this.docs_info.progress = 100
        // 删除已经不存在的文件
        this.push_wss(now)

        console.log(`共扫描了 ${files_set.size} 个知识库文件`)
        console.log(`共更新了 ${update_file_num} 个知识库文件`)
        console.log(`知识库总字符数量 ${this.docs_info.char_num} `);
        console.log(`知识库总文件大小 ${formatFileSize(this.docs_info.size)} `);
        console.log(`加载总耗时 ${formatDuration(this.docs_info.consume_time_ms_len)}`)

        // console.log(`忽略了以下文件 ${ignore_list_str.length} ${JSON.stringify(ignore_list_str)}`);
    }


    public async delete_index_with_progress(targetPath: string) {
        // 先收集要删除的所有文件
        this.docs_info.init_statics(0)
        const filesToDelete: string[] = [];
        const now = Date.now();
        const collectFiles = async (p: string) => {
            const stat = await FileUtil.statSync(p);
            if (!stat) return;
            if (stat.isFile()) {
                if (this.docs_data_map.has(hash_str_to_number(p))) {
                    filesToDelete.push(p);
                    this.docs_info.size += stat.size;
                    this.docs_info.num++;
                }
            } else if (stat.isDirectory()) {
                const entries = await FileUtil.readdirSync(p);
                for (const entry of entries) {
                    await collectFiles(path.join(p, entry));
                }
            }
        };

        await collectFiles(targetPath);
        const totalFiles = filesToDelete.length;
        let processed = 0;
        for (const filePath of filesToDelete) {
            await this.remove_content(filePath);
            processed++;
            this.docs_info.progress = ((processed / totalFiles) * 100).toFixed(2);
            this.push_wss(now);
        }
        this.docs_info.progress = 100;
        this.push_wss(now);
    }

    get_env() {
        return {
            ai_config_env:ai_agentService.opened_ai_config_env,
            ai_config:ai_agentService.opened_ai_config
        };
    }

    // 只要开启了任意一个ai
    // public have_ai_is_open = false

    docs_switch_get( ) {
        let status:boolean =  DataUtil.get(data_common_key.ai_agent_status, file_key.ai_setting_data)
        if(status == null) {
            status = false
        }
        return status;
    }

    public have_ai_open() {
        const r = settingService.ai_agent_setting()
        for (const it of r.models) {
            if (it.open) {
                return true;
            }
        }
        return false;
    }

    /**
     * 聚合所有供应商的模型列表（供聊天主页模型选择器使用）。
     * 只收集：配置了 show_options.options_agent_model_list 的供应商（即"只要不是空的"都展示），
     * **不要求供应商已开启(open)** —— 因为选择某个模型后会自动把它切为开启、其余关闭。
     * 返回按供应商分组的结构，**不含 token/key 等敏感信息**（仅 note/url/index/active/models）。
     */
    public get_public_models(): {
        groups: {
            index: number;
            note: string;
            url: string;
            /** 当前该供应商是否为激活(open)状态 */
            active: boolean;
            models: { value: string; label: string }[];
        }[];
    } {
        const body = settingService.ai_agent_setting();
        const groups: {
            index: number;
            note: string;
            url: string;
            active: boolean;
            models: { value: string; label: string }[];
        }[] = [];
        for (const m of body?.models ?? []) {
            const modelList = m.show_options?.options_agent_model_list;
            // 只要配置了可选模型就展示（跳过空选项）
            if (!modelList?.length) {
                groups.push({
                    index: m.index,
                    // 供应商标识优先用备注，其次用 url
                    note: m.note || m.url || `供应商 ${m.index}`,
                    url: m.url,
                    active: !!m.open,
                    models: [{ value: m.model, label: m.model }],
                });
                continue;
            }
            groups.push({
                index: m.index,
                // 供应商标识优先用备注，其次用 url
                note: m.note || m.url || `供应商 ${m.index}`,
                url: m.url,
                active: !!m.open,
                models: modelList.map(it => ({ value: it.value, label: it.label })),
            });
        }
        return { groups };
    }

    /**
     * 切换当前激活的供应商与模型：
     * 把指定 index 的供应商设为 open=true 并设置其 model 字段，其余供应商全部 open=false。
     * @param index     供应商标识（ai_agent_Item.index）
     * @param modelName 该供应商下要激活的模型名
     */
    public set_active_model(index: number, modelName: string) {
        const body = settingService.ai_agent_setting();
        if (!body?.models?.length) return;
        let found = false;
        for (const m of body.models) {
            if (m.index === index) {
                m.open = true;
                m.model = modelName;
                found = true;
            } else {
                m.open = false;
            }
        }
        if (!found) return;
        DataUtil.set(data_common_key.ai_agent_model_setting, body, file_key.ai_setting_data);
        this.load_key();
    }

    public ai_agent_setting_save(body:any) {
        DataUtil.set(data_common_key.ai_agent_model_setting,body, file_key.ai_setting_data)
        const list = settingService.ai_agent_setting()
        for (const p of list.models) {
            const pojo:ai_agent_option_item_extra = {}
            Object.assign(pojo, parse_yaml(p.yaml_env ?? ""))
            if(pojo.options_agent_model_list || pojo.options_agent_key_list || pojo.options_agent_url_list) {
                if(p.show_options == null) {
                    p.show_options = {}
                }
                p.show_options.options_agent_model_list = pojo.options_agent_model_list
                p.show_options.options_agent_key_list = pojo.options_agent_key_list
                p.show_options.options_agent_url_list = pojo.options_agent_url_list
            } else {
                delete p.show_options
            }
        }
        this.load_key()
    }

    /**
     * 把「全局 + 供应商」的额外参数合并进 target。
     * 两段都是 YAML 文本，先解析全局、再解析供应商，后者同名 key 覆盖前者。
     * 旧字段 dotenv（ini 风格）已废弃，不再参与合并。
     *
     * request_param 要单独处理：其它字段是标量/数组，整体覆盖没问题；
     * 但 request_param 是 k-v 对象，若也整体覆盖，供应商只写一个 temperature
     * 就会把全局的其它参数全冲掉，用户预期是「供应商覆盖同名 key，其余继承全局」。
     */
    private load_merged_env(target: ai_agent_item_dotenv, global_env?: string, item_env?: string): void {
        const g: any = parse_yaml(global_env ?? "");
        const i: any = parse_yaml(item_env ?? "");
        const merged_param = merge_request_param(g?.request_param, i?.request_param);
        Object.assign(target, g, i);
        target.request_param = merged_param;
    }

    /**
     * 修改「当前生效供应商」的命令环境变量，并立即重新加载配置。
     * 只动当前打开的那条供应商配置，不回写全局，避免影响其它供应商。
     * 返回修改后生效的 command_env。
     */
    public set_command_env(env: Record<string, any>, replace: boolean): Record<string, string> {
        const current = this.opened_ai_config;
        if (!current) {
            throw new Error("当前没有开启的供应商配置，无法设置命令环境变量");
        }
        const list = settingService.ai_agent_setting();
        const target = list.models.find(m => m.index === current.index);
        if (!target) {
            throw new Error(`未找到 index=${current.index} 的供应商配置`);
        }

        // 现有 yaml_env 解析后改 command_env，再以 YAML 写回
        const parsed = parse_yaml(target.yaml_env ?? "");
        const next_env: Record<string, string> = replace ? {} : {...(parsed.command_env ?? {})};
        for (const [k, v] of Object.entries(env)) {
            if (v === null || v === undefined) continue;
            next_env[k] = String(v);
        }
        parsed.command_env = next_env;
        target.yaml_env = stringify_yaml(parsed);

        DataUtil.set(data_common_key.ai_agent_model_setting, list, file_key.ai_setting_data);
        this.load_key();
        return this.opened_ai_config_env.command_env ?? {};
    }

    public load_key() {
        this.opened_ai_config_env = new ai_agent_item_dotenv()
        // this.have_ai_is_open = false
        const r = settingService.ai_agent_setting()
        // 全局默认配置：与每个供应商合并（供应商覆盖全局）
        const global_cfg = settingService.ai_agent_global_setting();
        ai_tool_models = []; // 重置
        let have_open = false
        for (const it of r.models) {
            if (it.tool_mode) {
                ai_tool_models.push(it);
            }
            if (it.open) {
                // MODEL = it.model
                // BASE_URL = it.url
                // API_KEY = it.token
                // 合并全局配置后再生效：prompt 拼接、json 按 k-v 覆盖
                this.opened_ai_config = apply_global_config(it, global_cfg)
                // 额外参数：先加载全局，再加载供应商，后者同名 key 自然覆盖前者
                this.load_merged_env(this.opened_ai_config_env, global_cfg.yaml_env, it.yaml_env)
                have_open = true
                // this.have_ai_is_open = true
                // 不 return，继续收集所有 tool 模型
            }
        }
        if(have_open === false) {
            this.opened_ai_config = undefined
        }
        // API_KEY = undefined
        // BASE_URL = undefined
        // MODEL = undefined
    }



    // is_use_local_data() {
    //     return this.docs_data_map.size > 0
    // }


    // ============ WebSocket 聊天方法（替代 SSE） ============

    /** 存储活跃的 AI 聊天 AbortController，key 为 session_id，用于支持客户端取消 */
    public activeChatControllers = new Map<string, AbortController>();

    /**
     * 正在运行的 AI 聊天会话注册表，key 为 session_id。
     * 用途：
     *  1. 会话列表据此标注“正在执行中”（旋转动画）；
     *  2. session/get 时把“尚未落盘的实时内容(live_messages)”返回给前端，
     *     这样切换会话/刷新页面回来，也能看到当前正在输出的最新内容；
     *  3. 只有显式 ai_chat_abort 才会取消对应 controller，连接断开/刷新页面不会中断会话。
     */
    public runningChats = new Map<string, runningChat_type>();

    /**
     * 判断某个会话是否正在执行 AI 聊天（用于会话列表展示“执行中”旋转动画）
     */
    /**
     * 把本轮耗时挂到消息列表里最后一条 assistant 消息上，返回新的数组与消息对象（不修改入参）。
     * once_messages_list 是共享引用，直接改会污染后端内部状态，因此这里做浅拷贝。
     */
    private attach_elapsed_ms(
        messages: ai_agent_message_item[],
        elapsed_ms: number,
    ): ai_agent_message_item[] {
        // 从后往前找最后一条 assistant（工具消息可能排在末尾）
        for (let i = messages.length - 1; i >= 0; i--) {
            if (messages[i].role !== "assistant") continue;
            const next = messages.slice();
            next[i] = {...messages[i], elapsed_ms};
            return next;
        }
        return messages;
    }

    public isChatRunning(sessionId: string): boolean {
        return this.runningChats.has(sessionId);
    }

    /**
     * 确认后继续这一轮：用空的新消息触发一次 chat_ws，
     * 上下文完全由已落盘的会话历史重建（此时悬空 tool_call 已有结果）。
     */
    private async chat_continue(userId: string, sessionId: string, wss: any) {
        const session = await aiAgentMemoryService.get_session(userId, sessionId);
        if (!session) return;
        // 直接复用 chat_ws：传空 messages，它会把 session.messages 作为上下文
        await this.chat_ws([], wss.token, wss, sessionId, session.sys_prompt_id);
    }
    public async confirmAsk(userId: string, sessionId: string, askId: string, answer: any, wss?: any) {
        // 一次事务内完成：标记确认 + 找到悬空调用
        const info = await aiAgentMemoryService.confirm_ask(userId, sessionId, askId, answer);
        if (!info) throw new Error("找不到对应的确认卡片");

        // 补悬空 tool_call 的结果
        for (const d of info.dangling) {
            const started = Date.now();
            let success = false;
            let content = "";
            let error: string | undefined;
            try {
                if (info.kind === 'ask_user') {
                    // 用户填的答案本身就是这个工具的结果
                    content = typeof answer === "string" ? answer : JSON.stringify(answer, null, 2);
                    success = true;
                } else if (answer === 'allow') {
                    const result = await this.callTool(d.name, d.args, userId, sessionId, wss, undefined, this.opened_ai_config_env?.command_env);
                    content = typeof result === "string" ? result : JSON.stringify(result, null, 2);
                    success = true;
                } else {
                    error = "用户拒绝了该操作";
                }
            } catch (e) {
                error = e?.message || String(e);
            }
            await aiAgentMemoryService.fill_tool_result(userId, sessionId, {
                tool_call_id: d.id,
                tool_name: d.name,
                tool_display_name: d.name,
                tool_args: d.args,
                success,
                tool_result: success ? content : undefined,
                error,
                duration_ms: Date.now() - started,
            });
        }

        // 继续跑这一轮
        await this.chat_continue(userId, sessionId, wss);
    }

    /**
     * 主动中断某个会话的聊天。
     * 注意：必须同时清理 runningChats，否则若 chat_core.chat 内部吞掉了 AbortError
     * （既不触发 on_end 也不抛错），列表会一直显示“执行中”转圈。
     */
    public abortChat(sessionId: string): boolean {
        const controller = this.activeChatControllers.get(sessionId);
        if (!controller) return false;
        // 只发中断请求，清理一律交给 chat_core 的 on_end / chat_ws 的 finally。
        // 这里若提前 delete，会出现两个问题：
        //  1) abort 后这轮工具还要跑完，期间前端刷新拿不到 live 内容，页面空白；
        //  2) runningChats 已空，同一会话能再起一轮，两轮输出互相串台。
        controller.abort();
        return true;
    }

    /**
     * 取某个正在运行的会话的实时消息快照（未落盘的流式输出）。
     * 若该会话未在运行，返回 null。
     * 只返回本轮尚未落盘的 assistant 输出（once_messages_list）；
     * 本轮 user 消息已并入 session/messages（由 session/get 组装），避免两处重复。
     */
    public getRunningChatLive(userId: string, sessionId: string): ai_agent_message_list | null {
        const run = this.runningChats.get(sessionId);
        if (!run || run.user_id !== userId) return null;
        return run.once_messages_list?.length ? run.once_messages_list : null;
    }

    /**
     * 向“订阅了某会话的连接”推送一条 AI 聊天消息。
     * 订阅机制：只有绑定到该会话（订阅）的连接才会收到，避免向所有连接广播。
     * @param token      用户 ws token（用于拿到该用户的连接池，再按 id 匹配订阅者）
     * @param subscriberIds 该会话的订阅连接 id 集合
     * @param cmdType
     * @param context
     * @param to_all_connections 为 true 时忽略订阅关系，发给该用户所有连接。
     *        用于「会话结束/报错」这类状态事件：用户切到别的会话后已退订本会话，
     *        但会话列表里那条“执行中”的标记必须能落下来，否则会一直转圈。
     *        流式正文（ai_chat_msg）绝不能走这个模式，否则会串到别的会话页面。
     */
    private sendToSubscribers(token: string, subscriberIds: Set<string>, cmdType: CmdType, context: ai_chat_send_message, to_all_connections = false) {
        if (!to_all_connections && !subscriberIds?.size) return;
        const all = WsUtil.get_all_wss_by_token(token);
        if (!all?.length) return;
        const data = new WsData(cmdType);
        data.context = context;
        const encoded = data.encode();
        for (const w of all) {
            if (to_all_connections || subscriberIds.has(w.id)) {
                w.sendData(encoded);
            }
        }
    }

    /**
     * 订阅某个正在运行的会话：把当前连接(wss)加入该会话的订阅者集合。
     * 之后该会话的实时输出(ai_chat_msg/end/error)只推给订阅者连接。
     * 若该会话不在运行中，则忽略（订阅不生效）。
     */
    public subscribeSession(userId: string, sessionId: string, wss: wss_interface): boolean {
        const run = this.runningChats.get(sessionId);
        if (!run || run.user_id !== userId) return false;
        run.subscribers.add(wss.id);
        return true;
    }

    /**
     * 退订某个正在运行的会话：把当前连接从该会话的订阅者集合移除。
     */
    public unsubscribeSession(userId: string, sessionId: string, wss: wss_interface): void {
        const run = this.runningChats.get(sessionId);
        if (!run || run.user_id !== userId) return;
        run.subscribers.delete(wss.id);
    }

    /**
     * 取某个正在运行的会话的“本轮 user 消息”（未落盘但已由 appendUserMessage 处理）。
     * 若会话未在运行或非本用户，返回 null。
     */
    public getRunningLastUserMessage(userId: string, sessionId: string): ai_agent_message_item | null {
        const run = this.runningChats.get(sessionId);
        if (!run || run.user_id !== userId) return null;
        return run.last_user_message ?? null;
    }

    /**
     * 连接关闭时，从所有正在运行的会话里移除此连接的订阅（避免僵尸订阅）。
     * @param wssId 连接的 id（wss.id）
     * @param userId 该连接所属用户
     */
    public unsubscribeAllByWss(userId: string, wssId: string): void {
        for (const run of this.runningChats.values()) {
            if (run.user_id === userId) {
                run.subscribers.delete(wssId);
            }
        }
    }

    /**
     * 通过 WebSocket 进行 AI 聊天（替代 SSE 的 /chat 接口）
     *
     * 流程：
     * 1. 客户端发送 ai_chat_req，服务端收到后调用此方法
     * 2. 服务端通过 ai_chat_msg 推送 AI 流式回复片段
     * 3. 服务端通过 ai_chat_end 推送结束信息（含 meta）
     * 4. 如果出错，服务端通过 ai_chat_error 推送错误
     * 5. 客户端可发送 ai_chat_abort 取消正在进行的聊天
     *
     * @param originMessages - 原始消息列表
     * @param token - 用户 token
     * @param wss - WebSocket 连接对象（用于向该客户端推送消息）
     * @param session_id - 可选的会话 ID
     * @param sys_prompt_id - 可选的系统提示词 ID（通过 note 或 prompt 标识）
     */
    public async chat_ws(
        originMessages: ai_agent_message_list,
        token: string,
        wss: Wss,
        session_id?: string,
        sys_prompt_id?: string,
    ) {
        const controller = new AbortController();
        // let chatFinished = false;
        const token_id = userService.get_user_info_by_token(token).id;

        // 注册 AbortController，以便客户端通过 ai_chat_abort 取消
        if (session_id) {
            // 如果同一个 session 已有活跃的聊天，先取消旧的
            const oldController = this.activeChatControllers.get(session_id);
            if (oldController) {
                oldController.abort();
            }
            this.activeChatControllers.set(session_id, controller);
        }

        // 注意：这里不再通过 wss.setClose 自动 abort。
        // 诉求：切换会话 / 刷新页面导致本连接断开时，**不能中断正在进行的聊天**，
        // 只有客户端显式发送 ai_chat_abort 才取消。
        // 这样即使发起聊天的那个标签页关闭/刷新，会话也会继续执行完并保存。

        const userId = token_id;
        const incomingMessages = (originMessages ?? []).filter(it => it && (it.content || it.attachments?.length));
        // 没有新用户消息说明这次是「确认后继续」触发的续跑，
        // 上一轮补好的工具结果只在磁盘里，不在本轮的 once_messages_list 中
        const is_continue = incomingMessages.length === 0;
        const latestUserMessage = [...incomingMessages].reverse().find(it => it.role === "user") ?? incomingMessages[incomingMessages.length - 1];
        const sessionTitle = getContentAsString(latestUserMessage?.content)?.trim()
            || formatAttachmentTitle(latestUserMessage?.attachments);
        const session = await aiAgentMemoryService.ensure_session(userId, session_id, sessionTitle);
        const workMessages = aiAgentMemoryService.build_context_by_session(session, incomingMessages, ai_agentService.opened_ai_config_env);

        // 会话级工作目录（file_cwd_path）：作为 cwd 传给 chat_core，
        // 让 AI 知道当前工作位置：相对路径按此目录拼接，system prompt 里也会展示它。
        const session_cwd = session.file_cwd_path || undefined;

        // 会话目录落在网盘挂载内时，把挂载信息交给 chat_core：
        // system prompt 里说明当前在网盘内，并注册驱动级的文件操作工具。
        // 不是挂载路径时保持 undefined，一切行为与原来一致。
        let mount_prompt: MountPromptInfo;
        if (session_cwd) {
            // 复用文件页同一个入口：resolveFilePath 会把路径解析成系统路径并做权限校验
            const sys_path = FileServiceImpl.resolveFilePath(token, session_cwd);
            const info = await FileServiceImpl.mount_info(sys_path, session_cwd);
            if (info) {
                let remote_cwd = "";
                if (info.driver === "tcp_proxy") {
                    // filecat 对端的 shell 根目录是它自己的用户根目录，本地配置里没有这个值，
                    // 需要问对端要：get_root_dirs 返回根目录列表和当前下标，取当前项的 path 即对端用户根目录
                    const {driver} = require_driver(info.path_resolution.real_path);
                    const {dirs, index} = await (driver as TcpProxyDriver).get_root_dirs();
                    const peer_root = dirs[index].path;
                    remote_cwd = join_remote_path(peer_root, info.path_resolution.inner_path);
                } else if (info.remote_root) {
                    // sftp/ftp 的远端根目录由驱动 realpath 得出，直接拼挂载内相对路径
                    remote_cwd = join_remote_path(info.remote_root, info.path_resolution.inner_path);
                }
                mount_prompt = {
                    mount_path: info.mount_path,
                    driver: info.driver,
                    driver_name: info.driver_name,
                    credential_note: info.credential_note,
                    account_note: info.account_note,
                    note: info.note,
                    readonly: info.readonly,
                    root_dir: info.root_dir,
                    remote_root: info.remote_root,
                    remote_cwd,
                };
            }
        }

        // 最终会话 id（session_id 可能为空，此时用 ensure 出来的 session.id）
        const finalSessionId = session_id || session.id;

        // 注册“运行中聊天”条目（用于会话列表旋转标记 + session/get 实时预览）。
        // 关键是给 chat_core.chat 传入一个共享的 once_messages_list 数组引用，
        // chat() 内部会直接往这个数组 push 本轮产出的消息，外部这里实时读取即可。
        let run_pojo: runningChat_type = this.runningChats.get(finalSessionId);
        if (!run_pojo) {
            run_pojo = {
                controller,
                once_messages_list: [],   // 本轮共享消息列表
                last_user_message: latestUserMessage ? {
                    role: "user",
                    content: latestUserMessage.content,
                    attachments: latestUserMessage.attachments,
                } : null,
                subscribers: new Set<string>(),
                user_id: userId,
                started_at: Date.now(),
            };
            this.runningChats.set(finalSessionId, run_pojo);
        } else {
            // 还没有完成 同一会话再次发起新的一轮 目前禁止
            return;
        }
        // 发起方连接自动成为本会话的订阅者（保证发起方能实时收到推送）
        run_pojo.subscribers.add(wss.id);
        // 发起方连接断开时，自动移除它的订阅（避免僵尸订阅）
        wss.setClose(() => {
            const r = this.runningChats.get(finalSessionId);
            if (r) r.subscribers?.delete(wss.id);
        });

        const cleanupRunning = () => {
            this.runningChats.delete(finalSessionId);
            this.activeChatControllers.delete(finalSessionId);
        };

        try {
            const tools = ai_agentService.getModelToolSchemas();

            await chat_core.chat({
                wss,
                tools,
                originMessages: workMessages,
                user_id: userId,
                controller,
                session_id: finalSessionId,
                // 会话配置的工作目录：相对路径解析与 system prompt 展示都用它
                cwd: session_cwd,
                // 会话目录在网盘挂载内时的挂载信息：用于 system prompt 与挂载工具注册
                mount_prompt,
                // 把共享引用传给 chat()，其内部会实时把本轮消息 push 进来
                once_messages_list: run_pojo.once_messages_list,
                // ===== 流式推送：把每个文本片段推送给【订阅了本会话的连接】 =====
                // 订阅机制：切换会话/刷新后，前端用当前 ws 调 ai_chat_subscribe 绑定该会话，
                // 这里只为订阅者（含发起方连接）推送实时输出，不做全局广播。
                on_msg: (payload) => {
                    this.sendToSubscribers(token, run_pojo.subscribers, CmdType.ai_chat_msg, {
                        session_id: finalSessionId,
                        text: payload.text,
                        chunk_index: payload.chunk_index,
                        tool_call_ends: payload.tool_call_ends,
                        // 临时状态提示标记（正在调用/执行工具），前端据此覆盖显示而不追加正文
                        notice: payload.notice,
                    });
                },
                // ===== 结束推送：发送 ai_chat_end 含 meta 信息 =====
                on_end: (stats) => {
                    // chatFinished = true;
                    cleanupRunning();
                    // 本轮耗时：用户发送 → AI 完全结束（含工具调用）的毫秒差
                    const elapsed_ms = Date.now() - (run_pojo.started_at??Date.now());
                    const once_messages_list = this.attach_elapsed_ms(stats?.once_messages_list ?? [], elapsed_ms);
                    this.sendToSubscribers(token, run_pojo.subscribers, CmdType.ai_chat_end, {
                        session_id: finalSessionId,
                        once_messages_list,
                        _interrupted: stats?._interrupted,
                        // 确认后继续的轮次：本轮数据不含上一轮已补的工具结果，
                        // 前端不能用它重建尾部气泡（会抹掉工具卡片），应整份重载会话
                        is_continue,
                    }, true);
                    // 保存会话记录
                    const assistantText = once_messages_list
                        .map(it => getContentAsString(it.content))
                        .filter(Boolean)
                        .join("\n\n");                    const assistantMessage: ai_agent_message_item = {
                        role: "assistant",
                        content: assistantText,
                        content_list: once_messages_list,
                        _interrupted: stats?._interrupted,
                        elapsed_ms,
                    };
                    // 传真实 token 用量，没有时由 appendTurn 内部自动估算
                    aiAgentMemoryService.appendTurn(userId, session.id, latestUserMessage, assistantMessage, stats?.token_stats, ai_agentService.opened_ai_config_env).catch(console.error);
                },
                token,
                sys_prompt_id,
            });

        } catch (error: any) {
            // chatFinished = true;
            cleanupRunning();
            const errorMsg = error?.message ?? JSON.stringify(error);
            // 推错误给【订阅了本会话的连接】
            // 带上本轮已产出的 once_messages_list：前端据此就地重建本轮气泡，
            // 不必整份重新拉取会话，避免中断/报错时消息列表被整体替换导致气泡重建。
            this.sendToSubscribers(token, run_pojo.subscribers, CmdType.ai_chat_error, {
                session_id: finalSessionId,
                message: errorMsg,
                once_messages_list: run_pojo.once_messages_list ?? [],
            }, true);
            // 保存错误到会话
            try {
                // 异常退出时 run_pojo.once_messages_list 里可能已有本轮已流式输出、
                // 已推送给前端的内容。先原样落盘，再追加错误消息，
                // 否则用户看到的正文刷新后就消失了（只剩一条错误）。
                const produced = run_pojo.once_messages_list ?? [];
                const partialText = produced
                    .map(it => getContentAsString(it.content))
                    .filter(Boolean)
                    .join("\n\n");
                const errMsg: ai_agent_message_item = {
                    role: "assistant",
                    // 已有正文时追加错误说明，避免错误信息覆盖用户已看到的内容
                    content: partialText ? `${partialText}\n\n[error] ${errorMsg}` : errorMsg,
                };
                await aiAgentMemoryService.appendTurn(
                    userId,
                    session.id,
                    latestUserMessage,
                    errMsg,
                    undefined,
                    ai_agentService.opened_ai_config_env,
                );
            } catch (e) {
                console.error("保存错误会话失败", e);
            }
        } finally {
            // 兜底：无论正常结束、中断还是异常退出，都确保“运行中”登记被清掉。
            // 否则 chat_core 若中途静默返回（既不触发 on_end 也不抛错），
            // runningChats 会残留脏记录，前端会话列表会一直显示“执行中”转圈。
            cleanupRunning();
        }
    }


    public async reloadMcp() {
        await ai_agentMcpService.reload();
    }

    public async reloadRobots() {
        await robotService.reload();
    }

    /** 只重建指定的机器人配置，其它机器人连接保持不变 */
    public async reloadRobotOne(uuid: string) {
        await robotService.reload_one(uuid);
    }

    /** 只停止指定机器人的连接，用于删除配置 */
    public stopRobotOne(uuid: string) {
        robotService.stop_one(uuid);
    }

    public getMcpTools() {
        return ai_agentMcpService.getTools();
    }

    public async getMcpServerTools() {
        return ai_agentMcpService.getServerToolGroups();
    }

    public async reloadMcpServer(index: number) {
        return ai_agentMcpService.reloadServer(index);
    }

    // ============ Model Tool 管理 ============

    /**
     * 获取所有 tool_mode 的 model 的 schema 列表（用于向 LLM 注册为 tools）
     */
    public getModelToolSchemas(): ai_agent_params_type[] {
        const schemas: ai_agent_params_type[] = [];
        for (const model of ai_tool_models) {
            const name = `call_model_${model.index ?? 0}`;
            const displayName = model.note || model.model || `model-${model.index}`;
            const requestType = model.request_type || 'completions';

            // 根据 request_type 生成能力描述
            const abilityMap: Record<string, string> = {
                'completions': '对话/文本生成/推理/代码/分析',
                'images': '图片生成（根据文字描述生成图片）',
                'embeddings': '向量嵌入（将文本转换为向量）',
                'audio_speech': '文本转语音（将文字转为音频）',
                'audio_transcription': '语音转文字',
                'audio_translation': '语音翻译',
            };
            const abilityDesc = abilityMap[requestType] || requestType;

            schemas.push({
                type: "function",
                function: {
                    name,
                    description: `调用另一个 AI 模型（${displayName}）来处理任务。该模型的能力类型为「${abilityDesc}」。适用于当前模型不擅长或需要不同能力的场景。把任务描述清楚，该模型会独立处理并返回结果。${model.sys_prompt??''}`,
                    parameters: {
                        type: "object",
                        properties: {
                            prompt: {
                                type: "string",
                                description: `发送给模型 "${displayName}" 的完整提示词/指令（${abilityDesc}），要清晰描述任务目标、上下文和期望的输出格式。`
                            }
                        },
                        required: ["prompt"]
                    }
                }
            });
        }
        return schemas;
    }

    /**
     * 调用一个注册为 tool 的模型
     * 支持多种请求类型：
     * - completions（对话）：再次调用 chat_core.chat 获得完整功能链（工具调用、流式、权限检查等）
     * - images（图片生成）：直接请求 images/generations 接口
     * - embeddings（向量）：直接请求 embeddings 接口
     * - audio_speech（语音合成）：直接请求 audio/speech 接口
     * - audio_transcription / audio_translation：直接请求对应接口
     */
    public async callModelTool(toolName: string, args: { prompt: string },user_id:string, session_id?:string, wss?:wss_interface, externalController?: AbortController): Promise<string> {
        const index = parseInt(toolName.replace('call_model_', ''), 10);
        const modelItem = ai_tool_models.find(m => m.index === index);
        if (!modelItem) {
            throw new Error(`未找到 index=${index} 的 model tool 配置`);
        }

        // 为目标模型构建独立的 env 配置（不修改全局变量），并合并全局默认参数
        const global_cfg = settingService.ai_agent_global_setting();
        const mergedItem = apply_global_config(modelItem, global_cfg);
        const modelEnv = new ai_agent_item_dotenv();
        // 先全局后供应商，同名 key 由供应商覆盖
        this.load_merged_env(modelEnv, global_cfg.yaml_env, modelItem.yaml_env);

        const requestType = mergedItem.request_type || 'completions';

        // ====== 根据 request_type 分发，直接传入 config 和 env ======
        switch (requestType) {
            case 'completions': {
                // 对话类型：调用 chat_core.chat 获得完整功能链；透传外部 controller 让子模型能被“暂停”中断
                return await this.callModelToolAsChat(mergedItem, modelEnv, args.prompt,user_id, session_id, wss, externalController);
            }

            case 'images': {
                // 图片生成
                const res = await llmImagesGenerate({prompt: args.prompt}, mergedItem, modelEnv);
                const result = await res.json();
                const images = (result?.data ?? []).map((img: any) =>
                    `![生成图片](${img.url || `data:image/png;base64,${img.b64_json}`})${img.revised_prompt ? `\n> ${img.revised_prompt}` : ''}`
                );
                return images.join('\n\n') || `生成了 ${(result?.data ?? []).length} 张图片`;
            }

            case 'embeddings': {
                // 向量嵌入
                const res = await llmEmbeddings({input: args.prompt}, mergedItem, modelEnv);
                const result = await res.json();
                const data = result?.data ?? [];
                const dims = data[0]?.embedding?.length ?? 0;
                return `✅ Embeddings 结果 - 向量维度: ${dims}, 数量: ${data.length}\n\`\`\`json\n${JSON.stringify(result, null, 2).slice(0, 3000)}\n\`\`\``;
            }

            case 'audio_speech': {
                // 文本转语音
                const res = await llmAudioSpeech({input: args.prompt}, mergedItem, modelEnv);
                const arrayBuffer = await res.arrayBuffer();
                const audioBuffer = Buffer.from(arrayBuffer);
                const base64Audio = audioBuffer.toString('base64');
                const mimeType = res.headers.get("content-type") || "audio/mpeg";
                return `[音频文件: ${args.prompt.slice(0, 50)}...]\n\`audio: data:${mimeType};base64,${base64Audio.slice(0, 100)}...[已截断]\``;
            }

            case 'audio_transcription':
            case 'audio_translation': {
                // 语音转录/翻译 — 直接走原始 llmPost 非流式请求
                return await this.callModelToolRaw(mergedItem, modelEnv, args.prompt);
            }

            default: {
                // 兜底：走原始非流式请求
                return await this.callModelToolRaw(mergedItem, modelEnv, args.prompt);
            }
        }
    }

    /**
     * 以对话方式调用目标模型，再次使用 chat_core.chat 获得完整功能链
     * @param externalController 外部传人的 AbortController（可选）。
     *   传了就复用该 controller，这样上层会话“点暂停/终止”时能同时中断正在进行的子模型调用，
     *   避免“只置 _interrupted 而未真正终止子模型请求”导致点暂停没反应的假象。
     *   不传则内部新建（与旧行为一致，子模型独立执行）。
     */
    private async callModelToolAsChat(modelItem: ai_agent_Item, modelEnv: ai_agent_item_dotenv, prompt: string,user_id:string, session_id?:string, wss?:wss_interface, externalController?: AbortController): Promise<string> {

        let fullContent = "";
        // 复用外部传入的 controller（使子模型调用能被外层的“暂停”中断）；否则新建独立 controller
        const controller = externalController ?? new AbortController();

        await chat_core.chat({
            wss,
            originMessages: [
                {
                    role: "user",
                    content: prompt
                }
            ],
            user_id: user_id,
            controller,
            on_msg: (payload) => {
                fullContent += payload.text;
            },
            on_end: () => {},
            sys_prompt: `你是一个独立的 AI 模型（${modelItem.note || modelItem.model}），请根据用户的要求完成任务并返回结果。${modelItem.sys_prompt ?? ''}`,
            aiConfig: modelItem,
            aiEnv: modelEnv,
            session_id: session_id,
        });

        return fullContent || "模型未返回内容";
    }

    /**
     * 以原始非流式方式调用目标模型（用于非对话类型的兜底请求）
     */
    private async callModelToolRaw(modelItem: ai_agent_Item, modelEnv: ai_agent_item_dotenv, prompt: string): Promise<string> {
        const json_body: any = {
            messages: [
                {
                    role: "user",
                    content: prompt
                }
            ],
            model: modelItem.model,
        };

        // 合并自定义参数（来自 YAML 的 request_param）
        Object.assign(json_body, modelEnv?.request_param ?? {});
        // 非流式请求，去掉 stream
        delete json_body.stream;

        const res = await llmPost(json_body, modelItem, modelEnv);
        return (await readLlmResponse(res)) || "模型未返回内容";
    }

    /**
     * 判断某个 toolName 是否是 model tool
     */
    public isModelTool(toolName: string): boolean {
        return toolName.startsWith('call_model_');
    }

    // ============ 插件工具管理 ============

    /**
     * 插件工具注册表
     * key: 插件 id
     * value: 该插件注册的工具列表
     */
    private pluginToolsMap: Map<string, AiToolItem[]> = new Map();

    /**
     * 注册插件工具
     */
    public registerPluginTool(pluginId: string, tool: AiToolItem) {
        if (!this.pluginToolsMap.has(pluginId)) {
            this.pluginToolsMap.set(pluginId, []);
        }
        this.pluginToolsMap.get(pluginId)!.push(tool);
    }

    /**
     * 注销某个插件的所有工具
     */
    public unregisterPluginTools(pluginId: string) {
        this.pluginToolsMap.delete(pluginId);
    }

    /**
     * 获取插件工具 schema 列表（用于向 LLM 注册）
     */
    public getPluginToolSchemas(): ai_agent_params_type[] {
        const schemas: ai_agent_params_type[] = [];
        for (const [pluginId, tools] of this.pluginToolsMap) {
            for (const tool of tools) {
                schemas.push(tool.schema);
            }
        }
        return schemas;
    }


    /**
     * 获取插件工具的 handler
     */
    private getPluginToolHandler(toolName: string): ((args: any) => Promise<string | object>) | undefined {
        for (const [pluginId, tools] of this.pluginToolsMap) {
            const tool = tools.find(t => t.schema.function.name === toolName);
            if (tool) {
                return tool.handler;
            }
        }
        return undefined;
    }

    // =====================================

    public getToolInfo(toolName: string, args: any) {
        // model tool
        if (this.isModelTool(toolName)) {
            const index = parseInt(toolName.replace('call_model_', ''), 10);
            const modelItem = ai_tool_models.find(m => m.index === index);
            const displayName = modelItem?.note || modelItem?.model || toolName;
            return {
                get_name: () => displayName,
                get_params: () => args?.prompt ? `"${args.prompt?.slice(0, 50)}..."` : ""
            };
        }
        // LLM 动态提示词更新工具（由 chat.core 内部处理，这里仅提供显示信息）
        if (toolName === "update_llm_prompt") {
            return {
                get_name: () => "update llm prompt",
                get_params: () => args?.content ? `更新提示词：${(args.content || "").slice(0, 50)}...` : ""
            };
        }
        if (Ai_agentTools[toolName as Ai_agentTools_type]) {
            return {
                get_name: () => tools_des_map[toolName as Ai_agentTools_type]?.get_name?.() ?? toolName,
                get_params: () => tools_des_map[toolName as Ai_agentTools_type]?.get_params?.(args) ?? ""
            };
        }
        return ai_agentMcpService.getToolInfo(toolName, args);
    }

    public async callTool(toolName: string, args: any, user_id: string, session_id?: string, wss?: wss_interface, externalController?: AbortController, command_env?: Record<string, string>, cwd?: string, token?: string) {
        // model tool（调用其他注册为 tool 的 AI 模型）；透传 externalController 使其子模型调用可被外层“暂停”中断
        if (this.isModelTool(toolName)) {
            return this.callModelTool(toolName, args, user_id, session_id, wss, externalController);
        }
        // 内置工具统一调用：第一个参数是运行上下文，第二个是工具自身参数
        const builtinTool = Ai_agentTools[toolName as Ai_agentTools_type];
        if (builtinTool) {
            return builtinTool.fn({
                session_id,
                command_env,
                user_id,
                wss,
                controller: externalController,
                cwd,
                token,
            }, args);
        }
        // 检查是否是插件工具
        const pluginHandler = this.getPluginToolHandler(toolName);
        if (pluginHandler) {
            return pluginHandler(args);
        }
        // 最后尝试 mcp的tool
        return ai_agentMcpService.callTool(toolName, args);
    }


    public write_to_res(res: Response, text: string) {
        const data = `event: message\ndata: ${JSON.stringify(text)}\n\n`;

        // 1. 写入 Response 缓冲区
        const flushed = res.write(data);

        // 2. 强制 Socket 刷新
        const socket = (res as any).socket;
        if (socket) {
            // 禁用 Nagle 算法，禁止数据包堆积
            socket.setNoDelay(true);

            // 如果底层支持 flush（某些 Node 版本或代理库），则调用
            if (typeof (res as any).flush === 'function') {
                (res as any).flush();
            }
        }
        // console.log("已尝试发送数据，res.write 返回:", flushed);
    }

    public end_to_res(
        res: Response,
        stats?: { once_messages_list?: ai_agent_message_item[] }
    ) {
        if (stats?.once_messages_list?.length) {
            const metaData = JSON.stringify({
                __meta__: true,
                once_messages_list: stats.once_messages_list,
            });
            res.write(`data: ${metaData}\n\n`);
        }
        res.write(`data: [DONE]\n\n`);
        res.end();
    }

    public async error_end_to_res(userId:string,session_id:string,user_msg:ai_agent_content,error_msg:string,res: Response) {
        this.write_to_res(res,error_msg);
        this.end_to_res(res);
        try {
            const userMsg: ai_agent_message_item = {
                role: "user",
                content: user_msg,
            };
            const errMsg: ai_agent_message_item = {
                role: "assistant",
                content: error_msg,
            };
            // 不传 turnStats，让 appendTurn 内部自动计算 token（异步，不阻塞前端）
            await aiAgentMemoryService.appendTurn(userId, session_id, userMsg, errMsg, undefined, ai_agentService.opened_ai_config_env);
        } catch (e) {
            console.log(e)
        }

    }

}

export const ai_agentService = new Ai_agentService();
ServerEvent.on("start", (data) => {
    ai_agentService.init().catch(console.error);
})
