import {useTranslation} from "react-i18next";
import React, {useContext, useEffect, useRef, useState} from "react";
import Switch, {ActionButton} from "../../../meta/component/Button";
import {HeaderPortal} from "../../../meta/component/HeaderPortal";
import { useAtom } from 'jotai'; 
import {$stroe} from "../../util/store";
import {Column, Dashboard, FullScreenContext, FullScreenDiv, Row, TextLine} from "../../../meta/component/Dashboard";
import {Table} from "../../../meta/component/Table";
import {InputText, InputTextarea, Select} from "../../../meta/component/Input";
import {Card, CardFull, StatusCircle} from "../../../meta/component/Card";
import {using_tip} from "../prompts/prompts.util";
import {ai_agentHttp, settingHttp} from "../../util/config";
import {RCode} from "../../../../common/Result.pojo";
import {NotySuccess, NotyFail} from "../../util/noty";
import {GlobalContext} from "../../GlobalProvider";
import {editor_data, use_auth_check} from "../../util/store.util";
import {UserAuth} from "../../../../common/req/user.req";
import {useNavigate} from "react-router-dom";
import {ai_ws} from "../../util/ws";
import {CmdType, WsData} from "../../../../common/frame/WsData";
import {parse_mcp_import} from "./mcp_import";
import {export_agent_items, parse_agent_import} from "./agent_import";
import {formatDuration, formatFileSize} from "../../../../common/ValueUtil";
import {move_element} from "../../../../common/ListUtil";
import {using_confirm} from "../prompts/prompt.util";
import {copyToClipboard} from "../../util/FunUtil";

import {PromptPageItem, SwitchPagePrompt} from "../prompts/PromptCard";
import {use_select_config} from "../../util/react.config";
import {
    ai_agent_global_setting,
    ai_agent_Item,
    ai_agent_item_dotenv_default, ai_docs_item, ai_docs_load_info,
    ai_mcp_server_item,
    ai_mcp_server_tool_group,
    ai_system_prompt_item,
} from "../../../../common/req/filecat.ai.pojo";

const tip_text = `
1. Only OpenAI-style AI APIs are supported. Fill in the FULL endpoint path (not just the domain), e.g. https://ark.cn-beijing.volces.com/api/v3/chat/completions
2. The longer the conversation history, the more expensive the LLM token cost. Currently, there is no long-term memory simplification capability. You can set the system prompt to make the AI answer more concisely to save tokens
3. Request parameters (temperature, thinking, etc.) are now set in the YAML "Additional Parameters" editor, under the request_param section.
4. You can enable "stream": true in the model request parameters to improve response speed.
5. Deep thinking currently affects output speed. It is recommended to set { "thinking" : { "type":"disabled" } } to disable it (Doubao example).
6. To use the AI feature to query server information, the AI needs to be able to know some commands. You need to first set command permissions for the user in user settings. It is recommended to set * to allow all commands, and then set the dangerous commands that are not allowed to be executed in the settings
7. The model type and Become Tool are now both configured in "More Attributes → Extra Parameter Settings" using request_type / tool_mode (comments are already provided in the editor).
8. After becoming a tool, the model will be loaded as a tool, enabling different models to serve as different roles; please do not set both it and "Enabled" to true at the same time.
`
const docs_tip = `
1. 本地知识库用于为AI增强理解能力，或者分析本地文件，原理读取本地的文件，对文件在内存中建立全文索引，为AI提供额外数据（需要有模型开启才能使用)
2. 该功能只能用于小型知识库，作为本地小型或者公司内部资料使用还是没有问题的
3. 每次保存都会重新加载知识库中的文件，不会全部重新加载，而是检测哪些文件有变更
`
const mcp_tip = `
1. 这里配置的是 MCP Client 启动参数，当前实现的是 stdio 模式，也就是通过 command + args 启动本地 MCP Server
2. 例如可以填 npx / uvx / python 等命令，再配合对应的 MCP server 包参数
3. 保存后会自动重新加载 MCP 工具，agent 聊天时会把这些工具一起带给模型
4. 建议把 cwd 配到具体项目目录，避免 server 在错误目录里运行
`
const sys_prompt_tip = `
1. 系统会话提示词，在 AI 聊天页创建会话时可以选择，选中的提示词会自动填入聊天框作为第一条系统消息
2. 适用于预先设定常用的会话场景模板，如"代码审查"、"翻译助手"、"运维诊断"等
3. "LLM编辑开关"：开启后，当用户选择了该系统提示词发起对话时，AI 将会获得一个"更新会话提示词"工具，允许 AI 在对话中对当前会话进行总结，并写入到本提示词的"LLM编辑提示词"字段（全局保存，供之后的新会话沿用），使 AI 能自我维护长期上下文。
4. "LLM编辑提示词"：可选。AI 编辑后写回的内容（可预填初始方向）。仅在"LLM编辑开关"开启时生效。
5. "编辑规则"：可选。给 LLM 的编辑要求，例如"总结时不要超过 300 token"、"用简洁的项目要点记录"等。仅在"LLM编辑开关"开启时生效。
`
export default function AIAgentChatSetting() {

    const {t} = useTranslation();
    const {initUserInfo,} = useContext(GlobalContext);
    // 表格列：去掉了「model类型」「成为tool」两列（改为在「更多属性 → 额外参数设置」里用 request_type / tool_mode 配置）
    const headers = [t("编号"),t("url"), t("是否开启"), t("key"),t("默认model"),t("更多属性"),t("备注") ];
    const headers_docs = [t("编号"),t("本地目录"), t("自动加载"),t("备注") ];
    const [rows, setRows] = useState<ai_agent_Item[]>([]);
    /** AI 全局默认设置：prompt / 请求参数 json / 额外参数，与各供应商合并后生效 */
    const [global_cfg, set_global_cfg] = useState<ai_agent_global_setting>({});
    const [docs_list,set_docs_list] = useState<ai_docs_item[]>([]);
    const [mcp_list,set_mcp_list] = useState<ai_mcp_server_item[]>([]);
    const [load_info,set_load_info] = useState<ai_docs_load_info>(null);
    const docs_param = useRef();
    const mcp_update_tag = useRef(false);
    const docs_update_tag = useRef(false);
    const [mcp_tool_groups, set_mcp_tool_groups] = useState<ai_mcp_server_tool_group[]>([]);
    const [mcp_tool_loading, set_mcp_tool_loading] = useState(false);
    /** MCP 各服务加载状态：key 为 mcp_list 的下标 */
    const [mcp_status_map, set_mcp_status_map] = useState<Record<number, {
        state: "loading" | "success" | "failed" | "idle";
        error?: string;
        tool_count?: number;
    }>>({});
    const [prompt_card, set_prompt_card] = useAtom($stroe.prompt_card);
    const [user_base_info, setUser_base_info] = useAtom($stroe.user_base_info);
    const [index_switch,set_index_switch] = useState(false);
    const mcp_stdio_list = mcp_list.filter((item) => (item.transport ?? "stdio") !== "http");
    const mcp_http_list = mcp_list.filter((item) => item.transport === "http");
    const headers_mcp_stdio = [t("编号"),t("名称"), t("是否开启"), t("状态"), "command", "args", "cwd", t("tools|env"), t("备注")];
    const headers_mcp_http = [t("编号"),t("名称"), t("是否开启"), t("状态"), t("endpoint"), t("tools|headers"), t("备注")];
    const headers_sys_prompt = [t("编号"), t("提示词"), t("LLM编辑开关"), t("llm_pmt"), t("编辑规则"), t("备注")];

    // 系统会话提示词
    const [sys_prompt_list, set_sys_prompt_list] = useState<ai_system_prompt_item[]>([]);

    // 长期记忆开关
    const [long_term_memory_open, set_long_term_memory_open] = useState(false);

    const tip = using_tip()
    const {check_user_auth} = use_auth_check();
    const [editorSetting, setEditorSetting] = useAtom($stroe.editorSetting);
    const navigate = useNavigate();
    const confirm_dell_all = using_confirm()
    const select_list = use_select_config()

    const load_index_switch = async () => {
        const r = await ai_agentHttp.get("docs_on_get")
        if (r.code === RCode.Success) {
            set_index_switch(r.data)
        }
    }

    const getItems = async () => {
        // 文件夹根路径
        const result = await settingHttp.get("ai_agent_setting");
        if (result.code === RCode.Success) {
            setRows(result.data.models);
        }
        // 全局默认设置（prompt / 请求参数 / 额外参数）
        const g = await settingHttp.get("ai_agent_global_setting");
        if (g.code === RCode.Success) {
            set_global_cfg(g.data ?? {});
        }

        await ai_ws.addMsg(CmdType.ai_load_info, (data:WsData<ai_docs_load_info>)=>{
            // console.log(data)
            set_load_info(data.context)
        })
        const info = await ai_ws.sendData(CmdType.ai_load_info, {})
        // console.log(info)
        if(info?.context)
            set_load_info(info.context)
        const docs_result = await settingHttp.get("ai_docs_setting");
        if (docs_result.code === RCode.Success) {
            // console.log()
            docs_param.current = docs_result.data.param;
            if(docs_result.data.list?.length) {
                set_docs_list(docs_result.data.list);
            }
        }

        const mcp_result = await settingHttp.get("ai_mcp_setting");
        if (mcp_result.code === RCode.Success) {
            set_mcp_list(mcp_result.data.list ?? []);
        }

        await loadMcpTools();

        load_index_switch()

        // 加载系统提示词
        const sys_prompt_result = await settingHttp.get("ai_system_prompts");
        if (sys_prompt_result.code === RCode.Success) {
            set_sys_prompt_list(sys_prompt_result.data ?? []);
        }

        // 加载长期记忆设置
        const ltm_result = await settingHttp.get("ai_long_term_memory_setting");
        if (ltm_result.code === RCode.Success) {
            set_long_term_memory_open(ltm_result.data?.open ?? false);
        }
    }
    useEffect(()=>{
        getItems()
    },[])

    // 监听 MCP 加载状态推送（ws），实时更新每台的 加载中/成功/失败
    useEffect(() => {
        ai_ws.addMsg(CmdType.mcp_status, (data: WsData<{
            status: {index: number; state: string; error?: string; tool_count?: number}[];
            done: boolean;
        }>) => {
            const ctx = data.context ?? {};
            const next: Record<number, any> = {};
            for (const it of (ctx.status ?? [])) {
                next[it.index] = {
                    state: it.state,
                    error: it.error,
                    tool_count: it.tool_count
                };
            }
            set_mcp_status_map(next);
            // 整轮加载结束：刷新工具列表，让「查看工具」能拿到最新结果
            if (ctx.done) {
                loadMcpTools();
            }
        });
    }, [])

    const onChange = (item,value,index)=> {
        const list = [];
        for (let i=0; i<rows.length; i++) {
            if (i !== index) {
                rows[i].open = false;
            } else {
                rows[i].open = value;
            }
            list.push(rows[i])
        }
        setRows(list);
    }
    const add = ()=>{
        setRows([...rows,{note:"",open:false,path:"",yaml_env:ai_agent_item_dotenv_default}]);
    }
    const add_docs = ()=>{
        set_docs_list([...docs_list,{note:"",auto_load:false,dir:""}]);
        docs_update_tag.current = true;
    }
    const add_mcp = (transport:"stdio"|"http" = "stdio")=>{
        const new_item: any = transport === "http"
            ? {name:"",open:false,note:"",transport:"http",endpoint:"",headers:"",stream:false,timeout_ms:10000}
            : {name:"",open:false,command:"",args:"",cwd:"",env:"",note:"",transport:"stdio",timeout_ms:10000};
        set_mcp_list([...mcp_list, new_item]);
        mcp_update_tag.current = true;
    }
    const del = (index) => {
        rows.splice(index, 1);
        setRows([...rows]);
    }
    const del_docs = (index) => {
        docs_list.splice(index, 1);
        set_docs_list([...docs_list]);
        docs_update_tag.current = true;
    }
    const del_mcp = (item: ai_mcp_server_item) => {
        const index = mcp_list.indexOf(item);
        if (index < 0) return;
        mcp_list.splice(index, 1);
        set_mcp_list([...mcp_list]);
        mcp_update_tag.current = true;
    }
    const copy = (index) => {
        setRows([...rows,{...rows[index],open: false}]);
    }
    /** 单独导出一个供应商的 JSON 文本到剪贴板 */
    const export_one = (item: ai_agent_Item) => {
        if (copyToClipboard(export_agent_items(item))) {
            NotySuccess(t("复制成功"));
        }
    }
    /** 整体导出所有供应商的 JSON 数组到剪贴板 */
    const export_all = () => {
        if (rows.length === 0) {
            NotyFail(t("不能为空"));
            return;
        }
        if (copyToClipboard(export_agent_items(rows))) {
            NotySuccess(t("复制成功"));
        }
    }
    /**
     * 打开供应商导入弹窗，支持粘贴 JSON 或 curl 命令，解析后追加到列表，只改本地状态不保存。
     */
    const import_agent = () => {
        const textarea_ref = React.createRef<HTMLTextAreaElement>();
        set_prompt_card({
            open: true,
            title: t("导入供应商配置"),
            context_div: (
                <div>
                    <InputTextarea
                        textareaRef={textarea_ref}
                        focus={true}
                        spellCheck={false}
                        style={{width: "100%", height: "18rem"}}
                        placeholder={'curl https://xxx.com/v2/chat/completions -H "Authorization: Bearer sk-xxx" -d \'{"model":"xxx"}\''}
                    />
                </div>
            ),
            confirm: () => {
                let items;
                try {
                    items = parse_agent_import(textarea_ref.current?.value ?? "");
                } catch (e: any) {
                    NotyFail(e?.message === "empty" ? t("不能为空") : t("解析失败"));
                    return;
                }
                setRows([...rows, ...items]);
                set_prompt_card({open: false});
            },
            cancel: () => set_prompt_card({open: false})
        });
    }
    const copy_mcp = (item: ai_mcp_server_item) => {
        set_mcp_list([...mcp_list,{...item,open:false}]);
        mcp_update_tag.current = true;
    }
    /**
     * Open the MCP import dialog, parse pasted config text and append the result to the list.
     * Only updates local state, nothing is saved.
     */
    const import_mcp = () => {
        const textarea_ref = React.createRef<HTMLTextAreaElement>();
        set_prompt_card({
            open: true,
            title: t("导入MCP配置"),
            context_div: (
                <div>
                    <InputTextarea
                        textareaRef={textarea_ref}
                        focus={true}
                        spellCheck={false}
                        style={{width: "100%", height: "18rem"}}
                        placeholder={'{\n  "type": "stdio",\n  "command": "npx",\n  "args": ["-y", "@modelcontextprotocol/server-filesystem"]\n}'}
                    />
                </div>
            ),
            confirm: () => {
                let parsed;
                try {
                    parsed = parse_mcp_import(textarea_ref.current?.value ?? "");
                } catch (e: any) {
                    NotyFail(e?.message === "empty" ? t("不能为空") : t("不是合法的JSON格式"));
                    return;
                }
                if (parsed.items.length === 0) {
                    NotyFail(t("没有解析到可用的MCP配置"));
                    return;
                }
                set_mcp_list([...mcp_list, ...parsed.items]);
                mcp_update_tag.current = true;
                set_prompt_card({open: false});
            },
            cancel: () => set_prompt_card({open: false})
        });
    }
    const save = async (data_rows?:any) => {
        for (let i =0; i<rows.length;i++) {
            rows[i].index = i;
        }
        const result = await settingHttp.post("ai_agent_setting/save", {models:data_rows??rows});
        if (result.code === RCode.Success) {
            NotySuccess(t("保存成功"))
        }
    }
    /** 保存全局默认设置 */
    const save_global = async (data?: ai_agent_global_setting) => {
        const result = await settingHttp.post("ai_agent_global_setting/save", data ?? global_cfg);
        if (result.code === RCode.Success) {
            NotySuccess(t("保存成功"))
        }
    }
    const save_mcp = async (data_rows?:any) => {
        for (let i =0; i<mcp_list.length;i++) {
            mcp_list[i].index = i;
        }
        const result = await settingHttp.post("ai_mcp_setting/save", {list:data_rows??mcp_list});
        if (result.code === RCode.Success) {
            NotySuccess(t("保存成功"))
            mcp_update_tag.current = false;
            // 保存成功后通过 WS 触发 MCP 重新加载（不用 HTTP，避免慢启动阻塞保存接口）
            // 加载状态由 mcp_status 实时推送回来
            ai_ws.sendData(CmdType.mcp_reload, {});
        }
    }
    const loadMcpTools = async () => {
        const result = await settingHttp.get("ai_mcp_tools");
        if (result.code === RCode.Success) {
            set_mcp_tool_groups(result.data ?? []);
            return result.data ?? [];
        }
        return [];
    }
    // const reloadAllMcpTools = async () => {
    //     set_mcp_tool_loading(true);
    //     try {
    //         const result = await settingHttp.post("ai_mcp_tools/reload_all", {});
    //         if (result.code === RCode.Success) {
    //             set_mcp_tool_groups(result.data ?? []);
    //             NotySucess("MCP工具加载成功")
    //             return result.data ?? [];
    //         }
    //     } finally {
    //         set_mcp_tool_loading(false);
    //     }
    //     return [];
    // }
    const reloadOneMcpTools = async (index: number) => {
        set_mcp_tool_loading(true);
        try {
            const result = await settingHttp.post("ai_mcp_tools/reload", {index});
            if (result.code === RCode.Success) {
                await loadMcpTools();
                NotySuccess(t("MCP工具加载成功"))
                return result.data ?? null;
            }
        } finally {
            set_mcp_tool_loading(false);
        }
        return null;
    }
    const showMcpTools = async (item: ai_mcp_server_item, index: number, initialSelectedToolName?: string, groupOverride?: ai_mcp_server_tool_group | null) => {
        const group = groupOverride ?? mcp_tool_groups.find((it) => it.index === index) ?? {
            index,
            key: `${index}`,
            name: item.name ?? "",
            note: item.note,
            transport: item.transport ?? "stdio",
            open: !!item.open,
            loaded: false,
            tool_count: 0,
            tools: [],
        };
        const pages: PromptPageItem[] = (group.tools ?? []).map((tool) => ({
            id: tool.runtime_name,
            title: tool.tool_name,
            subtitle: tool.description || t("无描述"),
            detail: tool.display_name,
            meta: tool.runtime_name
        }));
        set_prompt_card({
            open: true,
            title: `${item.name || item.note || index} MCP工具`,
            context_div: (
                <SwitchPagePrompt
                    title={`${item.name || item.note || index} MCP工具`}
                    subtitle={`${group.transport ?? "stdio"} | ${group.open ? t("是") : t("否")} | ${group.loaded ? "loaded" : "idle"} | ${group.tool_count} tools`}
                    pages={pages}
                    initialPageId={initialSelectedToolName}
                    onRefresh={async () => {
                        const fresh = await reloadOneMcpTools(index);
                        if (fresh) {
                            await showMcpTools(item, index, initialSelectedToolName, fresh);
                        }
                    }}
                    // onClose={() => set_prompt_card({open: false})}
                    renderPage={(page) => {
                        if (!page) {
                            return <div className="prompt-switch-page__empty">{t("暂无工具")}</div>;
                        }
                        const tool = group.tools?.find((it) => it.runtime_name === page.id);
                        if (!tool) {
                            return <div className="prompt-switch-page__empty">{t("暂无工具")}</div>;
                        }
                        return (
                            <div className="prompt-switch-page__detail">
                                <div className="prompt-switch-page__detail-title">{tool.display_name}</div>
                                <div className="prompt-switch-page__detail-desc">{tool.description || t("无描述")}</div>
                                <div className="prompt-switch-page__detail-row">
                                    <strong>runtime:</strong> {tool.runtime_name}
                                </div>
                                <div>
                                    <strong>schema:</strong>
                                    <pre className="prompt-switch-page__schema">{JSON.stringify(tool.input_schema ?? {}, null, 2)}</pre>
                                </div>
                            </div>
                        );
                    }}
                />
            ),
            cancel: () => set_prompt_card({open: false})
        });
    }
    /**
     * 渲染 MCP 加载状态单元格：加载中 / 加载成功 / 加载失败 / 未加载
     *
     * 状态来源有两处，优先用 ws 实时推送的（mcp_status_map），
     * 没有则回退到接口返回的 groups（刷新页面后仍能显示上次的状态）。
     */
    const renderMcpStateCell = (index: number) => {
        const live = mcp_status_map[index];
        let state: string | undefined = live?.state;
        let error = live?.error;
        let tool_count = live?.tool_count;

        if (!state) {
            // 回退：用 ai_mcp_tools 返回的 groups（刷新后的初始状态）
            const g = mcp_tool_groups.find((it) => it.index === index);
            state = g?.state;
            error = g?.error;
            tool_count = g?.tool_count;
        }

        switch (state) {
            case "loading":
                return <StatusCircle loading text={t("加载中")}/>;
            case "success":
                return <StatusCircle success text={`${tool_count ?? 0} ${t("个工具")}`}/>;
            case "failed":
                return <span title={error ?? t("加载失败")}>
                    <StatusCircle success={false} text={t("加载失败")}/>
                </span>;
            default:
                // idle / 没有记录：未加载（未开启的服务也走这里）
                return <StatusCircle text={t("未加载")}/>;
        }
    }

    const renderMcpToolsCell = (item: ai_mcp_server_item) => {
        const index = mcp_list.indexOf(item);
        const group = mcp_tool_groups.find((it) => it.index === index);
        const tools = group?.tools ?? [];
        return (
            <div style={{
                display: "flex",
                flexWrap: "wrap",
                gap: ".25rem"
            }}>
                {tools.length ? tools.map((tool) => (
                    <button
                        key={tool.runtime_name}
                        className="button button--flat button--grey"
                        style={{
                            padding: ".25rem .55rem",
                            minHeight: "auto",
                            lineHeight: 1.4
                        }}
                        onClick={() => showMcpTools(item, index, tool.runtime_name)}
                    >
                        {tool.tool_name}
                    </button>
                )) : (
                    <button
                        className="button button--flat button--grey"
                        style={{
                            padding: ".25rem .55rem",
                            minHeight: "auto",
                            lineHeight: 1.4
                        }}
                        onClick={async () => {
                            const fresh = await reloadOneMcpTools(index);
                            if (fresh) {
                                await showMcpTools(item, index, fresh.tools?.[0]?.runtime_name, fresh);
                            }
                        }}
                    >
                        {group ? t("查看工具") : t("加载工具")}
                    </button>
                )}
            </div>
        );
    }
    const save_docs = async (param?:any) => {
        for (let i =0; i<rows.length;i++) {
            rows[i].index = i;
        }
        let body:any = {
            list:docs_list,
            docs_update_tag:docs_update_tag.current
        }
        if(param != null) {
            body = {
                param:param
            }
        }
        docs_update_tag.current = false;
        const result = await settingHttp.post("ai_docs_setting_save", body);
        if (result.code === RCode.Success) {
            NotySuccess(t("保存成功"))
        }
    }
    // 系统会话提示词相关
    const add_sys_prompt = () => {
        set_sys_prompt_list([...sys_prompt_list, {prompt: "", note: "", llm_prompt_enable: false}]);
    }
    const del_sys_prompt = (index: number) => {
        sys_prompt_list.splice(index, 1);
        set_sys_prompt_list([...sys_prompt_list]);
    }
    const save_sys_prompts = async () => {
        for (let i = 0; i < sys_prompt_list.length; i++) {
            sys_prompt_list[i].index = i;
        }
        const result = await settingHttp.post("ai_system_prompts/save", {list: sys_prompt_list});
        if (result.code === RCode.Success) {
            NotySuccess(t("保存成功"))
        }
    }
    return <div>
        <HeaderPortal position={"right"}>
                                {check_user_auth(UserAuth.ai_agent_setting) &&
                                <ActionButton icon={"arrow_back"} title={t("上一页")} onClick={() => {
                                    navigate(-1)
                                }}/>
                            }
            </HeaderPortal>
        <FullScreenDiv isFull={true} more={true}>
            <FullScreenContext>
                <Dashboard>
                    <Row>
                        <Column widthPer={100} maxWidth={"130rem"}>
                            <CardFull self_title={<span className={" div-row "}><h2>{t("供应商设置")}</h2> <ActionButton icon={"info"} onClick={()=>{tip(tip_text)}} title={"信息"}/></span>} rightTopCom={<div>
                                <ActionButton icon={"short_text"} title={t("全局prompt")}  onClick={() => {
                                    // 全局默认配置：所有供应商合并使用，供应商里的同名设置覆盖它
                                    setEditorSetting({
                                        model: "ace/mode/text",
                                        open: true,
                                        fileName: "",
                                        not_auto_save: true,
                                        save: async (context) => {
                                            global_cfg.sys_prompt = context;
                                            set_global_cfg({...global_cfg});
                                            editor_data.set_value_temp('');
                                            await save_global({...global_cfg, sys_prompt: context});
                                        }
                                    })
                                    editor_data.set_value_temp(global_cfg.sys_prompt ?? '');
                                }}/>
                                <ActionButton icon={"settings"} title={t("全局")+" "+t("额外参数设置")}  onClick={() => {
                                    setEditorSetting({
                                        model: "ace/mode/yaml",
                                        open: true,
                                        fileName: "",
                                        not_auto_save: true,
                                        save: async (context) => {
                                            global_cfg.yaml_env = context;
                                            set_global_cfg({...global_cfg});
                                            editor_data.set_value_temp('');
                                            await save_global({...global_cfg, yaml_env: context});
                                        }
                                    })
                                    editor_data.set_value_temp(global_cfg.yaml_env ?? '');
                                }}/>
                                <ActionButton icon={"add"} title={t("添加")} onClick={add}/>
                                <ActionButton icon={"import"} title={t("导入")} onClick={import_agent}/>
                                <ActionButton icon={"copy_all"} title={t("导出")} onClick={export_all}/>
                                <ActionButton icon={"save"} title={t("保存")} onClick={async ()=>{
                                await save()
                            }}/></div>}>
                                <Table headers={headers} onRowDrag={(from, to) => {
                                    setRows(move_element(rows, from, to));
                                }} rows={rows.map((item, index) => {
                                    const new_list = [
                                        <div>{index}</div>,
                                        <InputText value={ai_agent_Item.get_label_by_v(item.url,item.show_options?.options_agent_url_list)} options={item.show_options?.options_agent_url_list} handleInputChange={(value) => {
                                            item.url = value;
                                        }} no_border={true}/>,
                                        <Select value={item.open} onChange={(value) => {
                                            onChange(item,value,index);
                                        }}  options={select_list} no_border={true}/>,
                                        <InputText  type={ai_agent_Item.have_label_by_v(item.token,item.show_options?.options_agent_key_list)?null:"password"} value={ai_agent_Item.get_label_by_v(item.token,item.show_options?.options_agent_key_list)} options={item.show_options?.options_agent_key_list} handleInputChange={(value) => {
                                            item.token = value;
                                        }} no_border={true}/>,
                                        <InputText value={ai_agent_Item.get_label_by_v(item.model,item.show_options?.options_agent_model_list)} options={item.show_options?.options_agent_model_list} handleInputChange={(value) => {
                                            item.model = value;
                                        }} no_border={true}/>,
                                        <div>
                                            <ActionButton icon={"short_text"} title={"prompt"} onClick={() => {
                                                editor_data.set_value_temp(rows[index].sys_prompt??'')
                                                setEditorSetting({
                                                    model: "ace/mode/text",
                                                    open: true,
                                                    fileName: "",
                                                    not_auto_save: true,
                                                    save:async (context)=>{
                                                        rows[index].sys_prompt = context
                                                        setRows(rows)
                                                        editor_data.set_value_temp('')
                                                        save(rows)
                                                        // console.log(context)
                                                    }
                                                })
                                            }}/>
                                            <ActionButton icon={"settings"} title={"额外参数设置"} onClick={() => {
                                                editor_data.set_value_temp(rows[index].yaml_env)
                                                setEditorSetting({
                                                    model: "ace/mode/yaml",
                                                    open: true,
                                                    fileName: "",
                                                    not_auto_save: true,
                                                    save:async (context)=>{
                                                        rows[index].yaml_env = context
                                                        setRows(rows)
                                                        editor_data.set_value_temp('')
                                                        save(rows)
                                                        // console.log(context)
                                                    }
                                                })
                                            }}/>
                                        </div>
                                        ,
                                        <InputText value={item.note} handleInputChange={(value) => {
                                            item.note = value;
                                        }} no_border={true}/>,
                                        <div>
                                            <ActionButton icon={"delete"} title={t("删除")} onClick={() => del(index)}/>
                                            <ActionButton icon={"plus-box-multiple-outline"} title={t("复制")} onClick={() => copy(index)}/>
                                            <ActionButton icon={"copy_all"} title={t("导出")} onClick={() => export_one(item)}/>
                                        </div>,
                                    ];
                                    return new_list;
                                })}/>
                            </CardFull>
                        </Column>
                    </Row>

                    <Row>
                        <Column widthPer={70} maxWidth={"100rem"}>
                            <CardFull self_title={<span className={" div-row "}><h2>{t("MCP")+" "+t("设置")} - stdio</h2> <ActionButton icon={"info"} onClick={()=>{tip(mcp_tip)}} title={"信息"}/></span>} rightTopCom={<div><ActionButton icon={"add"} title={t("添加")} onClick={()=>add_mcp("stdio")}/>
                                <ActionButton icon={"import"} title={t("导入")} onClick={import_mcp}/>
                                <ActionButton icon={"save"} title={t("保存")} onClick={()=>{
                                save_mcp()
                            }}/></div>}>
                                <Table headers={headers_mcp_stdio} onRowDrag={(from, to) => {
                                    // 表格渲染的是 mcp_stdio_list（mcp_list 的子集），
                                    // 需要把子集索引换算成 mcp_list 的原始索引后再移动，避免拖动到即丢弃 http 项
                                    set_mcp_list(move_element(mcp_list, mcp_list.indexOf(mcp_stdio_list[from]), mcp_list.indexOf(mcp_stdio_list[to])));
                                    mcp_update_tag.current = true;
                                }} rows={mcp_stdio_list.map((item, index) => {
                                    const sourceIndex = mcp_list.indexOf(item);
                                    const new_list = [
                                        <div>{index}</div>,
                                        <InputText value={item.name} handleInputChange={(value) => {
                                            item.name = value;
                                            mcp_update_tag.current = true
                                        }} no_border={true}/>,
                                        <Select value={item.open} onChange={(value) => {
                                            item.open = value ;
                                            set_mcp_list([...mcp_list]);
                                            mcp_update_tag.current = true
                                        }}  options={select_list} no_border={true}/>,
                                        renderMcpStateCell(mcp_list.indexOf(item)),
                                        <InputText value={item.command} handleInputChange={(value) => {
                                            item.command = value;
                                            mcp_update_tag.current = true
                                        }} no_border={true}/>,
                                        <InputText value={item.args} handleInputChange={(value) => {
                                            item.args = value;
                                            mcp_update_tag.current = true
                                        }} no_border={true}/>,
                                        <InputText value={item.cwd} handleInputChange={(value) => {
                                            item.cwd = value;
                                            mcp_update_tag.current = true
                                        }} no_border={true}/>,
                                        // renderMcpToolsCell(item),
                                        <div>
                                            {/*<ActionButton icon={"play_arrow"} title={"加载此服务工具"} onClick={async () => {*/}
                                            {/*    await reloadOneMcpTools(sourceIndex);*/}
                                            {/*}}/>*/}
                                            <ActionButton icon={"visibility"} title={"查看工具"} onClick={() => {
                                                showMcpTools(item, sourceIndex);
                                            }}/>
                                            <ActionButton icon={"settings"} title={"env"} onClick={() => {
                                                editor_data.set_value_temp(item.env ?? '')
                                                setEditorSetting({
                                                    model: "ace/mode/ini",
                                                    open: true,
                                                    fileName: "",
                                                    not_auto_save: true,
                                                    save:async (context)=>{
                                                        item.env = context
                                                        set_mcp_list([...mcp_list])
                                                        editor_data.set_value_temp('')
                                                        mcp_update_tag.current = true
                                                        save_mcp()
                                                    }
                                                })
                                            }}/>
                                        </div>,
                                        <InputText value={item.note} handleInputChange={(value) => {
                                            item.note = value;
                                            mcp_update_tag.current = true
                                        }} no_border={true}/>,
                                        <div>
                                            <ActionButton icon={"delete"} title={t("删除")} onClick={() => del_mcp(item)}/>
                                            <ActionButton icon={"plus-box-multiple-outline"} title={t("复制")} onClick={() => copy_mcp(item)}/>
                                        </div>,
                                    ];
                                    return new_list;
                                })}/>
                            </CardFull>
                        </Column>
                    </Row>
                    <Row>
                        <Column widthPer={70} maxWidth={"100rem"}>
                            <CardFull self_title={<span className={" div-row "}><h2>{t("MCP")+" "+t("设置")} - HTTP</h2> </span>} rightTopCom={<div><ActionButton icon={"add"} title={t("添加")} onClick={()=>add_mcp("http")}/>
                                <ActionButton icon={"import"} title={t("导入")} onClick={import_mcp}/>
                                <ActionButton icon={"save"} title={t("保存")} onClick={()=>{
                                save_mcp()
                            }}/></div>}>
                                <Table headers={headers_mcp_http} onRowDrag={(from, to) => {
                                    // 同上：mcp_http_list 是 mcp_list 的子集，需换算回原始索引
                                    set_mcp_list(move_element(mcp_list, mcp_list.indexOf(mcp_http_list[from]), mcp_list.indexOf(mcp_http_list[to])));
                                    mcp_update_tag.current = true;
                                }} rows={mcp_http_list.map((item, index) => {
                                    const sourceIndex = mcp_list.indexOf(item);
                                    const new_list = [
                                        <div>{index}</div>,
                                        <InputText value={item.name} handleInputChange={(value) => {
                                            item.name = value;
                                            mcp_update_tag.current = true
                                        }} no_border={true}/>,
                                        <Select value={item.open} onChange={(value) => {
                                            item.open = value ;
                                            set_mcp_list([...mcp_list]);
                                            mcp_update_tag.current = true
                                        }}  options={select_list} no_border={true}/>,
                                        renderMcpStateCell(mcp_list.indexOf(item)),
                                        <InputText value={item.endpoint} handleInputChange={(value) => {
                                            item.endpoint = value;
                                            mcp_update_tag.current = true
                                        }} no_border={true}/>,
                                        // renderMcpToolsCell(item),
                                        <div>
                                            {/*<ActionButton icon={"play_arrow"} title={"加载此服务工具"} onClick={async () => {*/}
                                            {/*    await reloadOneMcpTools(sourceIndex);*/}
                                            {/*}}/>*/}
                                            <ActionButton icon={"visibility"} title={"查看工具"} onClick={() => {
                                                showMcpTools(item, sourceIndex);
                                            }}/>
                                            <ActionButton icon={"settings"} title={"headers"} onClick={() => {
                                                editor_data.set_value_temp(item.headers ?? '')
                                                setEditorSetting({
                                                    model: "ace/mode/ini",
                                                    open: true,
                                                    fileName: "",
                                                    not_auto_save: true,
                                                    save:async (context)=>{
                                                        item.headers = context
                                                        set_mcp_list([...mcp_list])
                                                        editor_data.set_value_temp('')
                                                        mcp_update_tag.current = true
                                                        save_mcp()
                                                    }
                                                })
                                            }}/>
                                        </div>,
                                        <InputText value={item.note} handleInputChange={(value) => {
                                            item.note = value;
                                            mcp_update_tag.current = true
                                        }} no_border={true}/>,
                                        <div>
                                            <ActionButton icon={"delete"} title={t("删除")} onClick={() => del_mcp(item)}/>
                                            <ActionButton icon={"plus-box-multiple-outline"} title={t("复制")} onClick={() => copy_mcp(item)}/>
                                        </div>,
                                    ];
                                    return new_list;
                                })}/>
                            </CardFull>

                            <CardFull self_title={<span className={" div-row "}><h2>{t("系统会话提示词")}</h2> <ActionButton icon={"info"} onClick={()=>{tip(sys_prompt_tip)}} title={"信息"}/></span>}
                                      rightTopCom={<div><ActionButton icon={"add"} title={t("添加")} onClick={add_sys_prompt}/>
                                          <ActionButton icon={"save"} title={t("保存")} onClick={()=>{
                                              save_sys_prompts()
                                          }}/></div>}>
                                <Table headers={headers_sys_prompt} onRowDrag={(from, to) => {
                                    set_sys_prompt_list(move_element(sys_prompt_list, from, to));
                                }} rows={sys_prompt_list.map((item, index) => {
                                    const new_list = [
                                        <div>{index}</div>,
                                        <div>
                                            <ActionButton icon={"short_text"} title={t("提示词")} onClick={() => {
                                                editor_data.set_value_temp(item.prompt ?? '')
                                                setEditorSetting({
                                                    model: "ace/mode/text",
                                                    open: true,
                                                    fileName: "",
                                                    not_auto_save: true,
                                                    save:async (context)=>{
                                                        item.prompt = context
                                                        set_sys_prompt_list([...sys_prompt_list])
                                                        editor_data.set_value_temp('')
                                                        save_sys_prompts()
                                                    }
                                                })
                                            }}/>
                                        </div>,
                                        // ===== LLM 编辑开关（llm_prompt_enable） =====
                                        <Switch checked={!!item.llm_prompt_enable} onChange={(value) => {
                                            item.llm_prompt_enable = value;
                                            set_sys_prompt_list([...sys_prompt_list])
                                        }} title={t("LLM编辑开关")}/>,
                                        // ===== LLM 可编辑提示词（llm_prompt） =====
                                        <div>
                                            <ActionButton icon={"edit_note"} title={t("llm_pmt")} onClick={() => {
                                                editor_data.set_value_temp(item.llm_prompt ?? '')
                                                setEditorSetting({
                                                    model: "ace/mode/text",
                                                    open: true,
                                                    fileName: "",
                                                    not_auto_save: true,
                                                    save:async (context)=>{
                                                        item.llm_prompt = context
                                                        set_sys_prompt_list([...sys_prompt_list])
                                                        editor_data.set_value_temp('')
                                                        save_sys_prompts()
                                                    }
                                                })
                                            }}/>
                                        </div>,
                                        // ===== LLM 编辑规则提示（llm_prompt_tip） =====
                                        <div>
                                            <ActionButton icon={"rule"} title={t("编辑规则")} onClick={() => {
                                                editor_data.set_value_temp(item.llm_prompt_tip ?? '')
                                                setEditorSetting({
                                                    model: "ace/mode/text",
                                                    open: true,
                                                    fileName: "",
                                                    not_auto_save: true,
                                                    save:async (context)=>{
                                                        item.llm_prompt_tip = context
                                                        set_sys_prompt_list([...sys_prompt_list])
                                                        editor_data.set_value_temp('')
                                                        save_sys_prompts()
                                                    }
                                                })
                                            }}/>
                                        </div>,
                                        <InputText value={item.note} handleInputChange={(value) => {
                                            item.note = value;
                                        }} no_border={true}/>,
                                        <div>
                                            <ActionButton icon={"delete"} title={t("删除")} onClick={() => del_sys_prompt(index)}/>
                                        </div>,
                                    ];
                                    return new_list;
                                })}/>
                            </CardFull>

                            {/* ============ 长期记忆 ============ */}
                            <CardFull self_title={<span className={" div-row "}><h2>{t("长期记忆")}</h2> <ActionButton icon={"info"} onClick={()=>{tip(t("开启后跨会话保存记忆。四个固定文件：周/月/年/永久。每周结束自动压缩周→月，每月结束自动压缩月→年，每年结束自动压缩年→永久。编辑按钮可手动查看和修改。"))}} title={"信息"}/></span>}
                                      rightTopCom={<div>
                                          <Switch checked={long_term_memory_open} onChange={async (v)=>{
                                              set_long_term_memory_open(v);
                                              await settingHttp.post("ai_long_term_memory_setting/save", {open: v});
                                              NotySuccess(t("长期记忆设置已保存"));
                                          }} title={t("开关")}/>
                                      </div>}>
                                <div style={{display: "flex", gap: "0.5rem", padding: "0.5rem 0", flexWrap: "wrap"}}>
                                    {([
                                        {type: "week", label: t("周记忆"), tip: t("上限3000字")},
                                        {type: "month", label: t("月记忆"), tip: t("上限6000字")},
                                        {type: "year", label: t("年记忆"), tip: t("上限9000字")},
                                        {type: "forever", label: t("永久记忆"), tip: t("上限12000字")},
                                    ] as const).map(({type, label, tip}) => (
                                        <ActionButton key={type} icon={"edit"} title={`${t("编辑")} ${label} (${tip})`} onClick={async () => {
                                            const res = await settingHttp.get(`ai_long_term_memory_bucket/${type}`);
                                            const content = res.code === RCode.Success ? (res.data ?? '') : '';
                                            editor_data.set_value_temp(content);
                                            setEditorSetting({
                                                model: "ace/mode/text",
                                                open: true,
                                                not_auto_save: true,
                                                fileName: `long_term_memory_${type}.txt`,
                                                save: async (context) => {
                                                    await settingHttp.post(`ai_long_term_memory_bucket/${type}/save`, {data: context});
                                                    editor_data.set_value_temp('');
                                                    // NotySuccess(`${label} ${t("已保存")}`);
                                                },
                                            });
                                        }}/>
                                    ))}
                                </div>
                            </CardFull>

                        </Column>
                    </Row>
                    <Row>
                        <Column widthPer={50} maxWidth={"80rem"}>
                                <CardFull self_title={<span className={" div-row "}><h2>{t("本地知识库")}</h2> <ActionButton icon={"info"} onClick={()=>{tip(docs_tip)}} title={"信息"}/></span>}
                                          rightTopCom={<div>

                                              <Switch checked={index_switch} onChange={async (v)=>{
                                                  await ai_agentHttp.post("docs_on_set", {
                                                      status: v
                                                  });
                                                  load_index_switch()
                                                  initUserInfo()
                                              }} title={t("知识库开关")}/>

                                              <ActionButton icon={"settings"} title={"额外参数设置"} onClick={() => {
                                                  editor_data.set_value_temp(docs_param.current)
                                                  setEditorSetting({
                                                      model: "ace/mode/ini",
                                                      open: true,
                                                      fileName: "",
                                                      not_auto_save: true,
                                                      save:async (context)=>{
                                                          docs_param.current = context
                                                          editor_data.set_value_temp('')
                                                          save_docs(docs_param.current)
                                                      }
                                                  })
                                              }}/>

                                              {/*<ActionButton icon={"restore"} title={t("重新创建索引")} onClick={()=>{*/}
                                              {/*    confirm_dell_all({*/}
                                              {/*        sub_title:"确认重建索引吗",*/}
                                              {/*        confirm_fun:()=>{*/}
                                              {/*            ai_agentHttp.post("docs_load_restart", {});*/}
                                              {/*            NotySucess("ok")*/}
                                              {/*        }*/}
                                              {/*    })*/}
                                              {/*}}*/}
                                              {/*/>*/}
                                              {/*<ActionButton icon={"close"} title={t("关闭索引")} onClick={()=>{*/}
                                              {/*    confirm_dell_all({*/}
                                              {/*        sub_title:"关闭索引",*/}
                                              {/*        confirm_fun:()=>{*/}
                                              {/*            ai_agentHttp.post("docs_load_close", {});*/}
                                              {/*            NotySucess("ok")*/}
                                              {/*        }*/}
                                              {/*    })*/}
                                              {/*}}*/}

                                              {/*/>*/}
                                              <ActionButton icon={"add"} title={t("添加")} onClick={add_docs}/>
                                              <ActionButton icon={"save"} title={t("保存")} onClick={()=>{
                                                  save_docs()
                                              }}
                                              />
                                          </div>}>
                                    <Table headers={headers_docs} onRowDrag={(from, to) => {
                                        set_docs_list(move_element(docs_list, from, to));
                                        docs_update_tag.current = true;
                                    }} rows={docs_list.map((item, index) => {
                                        const new_list = [
                                            <div>{index}</div>,
                                            <InputText value={item.dir} handleInputChange={(value) => {
                                                item.dir = value;
                                                docs_update_tag.current = true
                                            }} no_border={true}/>,
                                            <Select value={item.auto_load} onChange={(value) => {
                                                item.auto_load = value;
                                                set_docs_list([...docs_list]);
                                                docs_update_tag.current = true
                                            }}  options={select_list} no_border={true}/>,
                                            <InputText value={item.note} handleInputChange={(value) => {
                                                item.note = value;
                                            }} no_border={true}/>,
                                            <div>
                                                <ActionButton icon={"delete"} title={t("删除记录")} onClick={() => del_docs(index)}/>
                                                <ActionButton icon={"restore"} title={t("手动加载")} onClick={()=>{
                                                    confirm_dell_all({
                                                        sub_title:"手动加载",
                                                        confirm_fun:()=>{
                                                            ai_agentHttp.post("docs_load_file", {
                                                                param_path:item.dir
                                                            });
                                                            NotySuccess("ok")
                                                        }
                                                    })
                                                }}
                                                />
                                                <ActionButton icon={"delete_forever"} title={t("从索引删除")} onClick={()=>{
                                                    confirm_dell_all({
                                                        sub_title:"从索引删除",
                                                        confirm_fun:()=>{
                                                            ai_agentHttp.post("docs_del", {
                                                                param_path:item.dir
                                                            });
                                                            NotySuccess("ok")
                                                        }
                                                    })
                                                }}
                                                />
                                            </div>,
                                        ];
                                        return new_list;
                                    })}/>
                                </CardFull>
                        </Column>
                        {
                            load_info &&
                            <Column widthPer={50} maxWidth={"80rem"}>
                                <Card title={t("知识库加载信息")}>
                                    <TextLine left={t("最近一次加载")+"，"+t("加载进度")} right={load_info?.progress}/>
                                    <TextLine left={`${t(`最近一次加载`)}，${t(`总文件数量`)}`} right={load_info?.num}/>
                                    <TextLine left={`${t("最近一次加载")}，${t("总文件字符数量")}`} right={load_info?.char_num}/>
                                    <TextLine left={`${t("最近一次加载")}，${t("总文件大小")}`} right={formatFileSize(load_info?.size)}/>
                                    <TextLine left={`${t("最近一次加载")}，${t("总耗时")}`} right={formatDuration(load_info?.consume_time_ms_len)}/>
                                    <TextLine left={`${t("总文件数量")}`} right={load_info?.total_num}/>
                                </Card>
                            </Column>
                        }
                    </Row>
                </Dashboard>
            </FullScreenContext>
        </FullScreenDiv>
    </div>;

}
