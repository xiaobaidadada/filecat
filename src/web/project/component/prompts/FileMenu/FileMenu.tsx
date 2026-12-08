import React, {useContext, useState} from 'react';
import {useAtom} from 'jotai';
import {$stroe} from "../../../util/store";
import {VideoTrans} from "./VideoTrans";
import {UnCompress} from "./UnCompress";
import {SysSoftware} from "../../../../../common/req/setting.req";
import {NotyFail, NotySuccess} from "../../../util/noty";
import {using_confirm} from "../prompt.util";
import {useTranslation} from "react-i18next";
import {MenuSelect, OverlayTransparent, TextLine} from "../../../../meta/component/Dashboard";
import {FileCompressType, FileInfo, FileTypeEnum} from "../../../../../common/file.pojo";
import {use_auth_check, use_file_to_running} from "../../../util/store.util";
import {DiskMountAction} from "./DiskMountAction";
import {common_menu_type, run_workflow} from "./handle.service";
import {WorkflowJobForm} from "./WorkflowJobForm";
import {ai_agentHttp, fileHttp, settingHttp, userHttp} from "../../../util/config";
import {getRouterAfter, getRouterPath, getRouterPrePath} from "../../../util/WebPath";
import {InputRow, InputText, Select} from "../../../../meta/component/Input";
import {CronInput} from "../../setting/CronInput";
import {workflow_setting_item} from "../../../../../common/req/common.pojo";
import {file_share_item, workflow_pre_input} from "../../../../../common/req/file.req";

import {Http_controller_router} from "../../../../../common/req/http_controller_router";
import {GlobalContext} from "../../../GlobalProvider";
import {useNavigate} from "react-router-dom";
import {ws} from "../../../util/ws";
import {CmdType} from "../../../../../common/frame/WsData";
import {PromptEnum} from "../Prompt";
import {copyToClipboard} from "../../../util/FunUtil";
import {path_join} from "pty-shell/dist/path_util";
import {SysEnum, UserAuth, UserBaseInfo} from "../../../../../common/req/user.req";
import {RCode} from "../../../../../common/Result.pojo";
import {routerConfig} from "../../../../../common/RouterConfig";
import {Http} from "../../../util/http";
import QrCodeView from "../../file/component/QrCodeView";
import {formatFileSize} from "../../../../../common/ValueUtil";
import {formatDate, formatPermissions} from "../../../../../common/StringUtil";
import {ButtonText, Icon} from "../../../../meta/component/Button";
import {use_click_folder, use_file_open, use_get_now_abs_path, user_click_file} from "../../file/FileUtil";
import {getFilesByIndexs, getFileNameByLocation} from "../../file/FileUtil";
import {mountHttp} from "../../../util/config";
import MountEditor from "../../setting/mount/MountEditor";

/**
 * 归一化 workflow 输入项的下拉选项，供 InputText 使用。
 * 值类型（string/number）：显示值与提交值相同；
 * 对象类型 {name, value}：显示 name，提交 value。
 */
function normalize_pre_input_options(options?: (string | number | { name: string; value: string | number })[]) {
    if (!options) {
        return undefined;
    }
    return options.map((it) => {
        if (typeof it === "object" && it !== null) {
            return {label: String(it.name), value: String(it.value)};
        }
        return {label: String(it), value: String(it)};
    });
}


export function FileMenu() {
    const [showPrompt, setShowPrompt] = useAtom($stroe.showPrompt);
    const [shellShow, setShellShow] = useAtom($stroe.fileShellShow);
    const [user_base_info, setUser_base_info] = useAtom($stroe.user_base_info);
    const {t} = useTranslation();
    /** 二次确认（破坏性操作统一走它） */
    const confirm_del = using_confirm();
    const navigate = useNavigate();
    const {check_user_auth} = use_auth_check();

    // const [items, setItems,] = useState(show_items);
    // const [editorSetting, setEditorSetting] = useAtom($stroe.editorSetting)
    // const [studio, set_studio] = useAtom($stroe.studio);
    const {click_file} = user_click_file();
    const file_open = use_file_open();
    const [workflow_show, set_workflow_show] = useAtom($stroe.workflow_realtime_show);
    const [prompt_card, set_prompt_card] = useAtom($stroe.prompt_card);
    const {initUserInfo} = useContext(GlobalContext);
    const [folder_info_list_data, set_folder_info_list_data] = useAtom($stroe.folder_info_list_data);
    const click_folder = use_click_folder()
    const [, set_blank_search_mode_for_temp] = useAtom($stroe.blank_search_mode_for_temp);
    const [selectedFile, setSelectedFile] = useAtom($stroe.selectedFileList);
    const [nowFileList, setNowFileList] = useAtom($stroe.nowFileList);
    const [, set_file_list_refresh] = useAtom($stroe.file_list_refresh);
    /** 当前目录所在的挂载，进入目录时已由文件列表查好；右键目录必然落在同一挂载内 */
    const [current_mount] = useAtom($stroe.current_mount);
    const get_bas_path = use_get_now_abs_path()


    /** 右键目录本身就是挂载点时，目录列表项里带的挂载信息 */
    const hit_mount_item = (nowFileList?.folders ?? []).find(v => v.mount && v.name === showPrompt.data.filename);

    const must_needs = [
        {
            // 所有文件和目录都有的选项
            r: t("复制名字"), v: common_menu_type.file_copy_name, items:
                [
                    {r: t("复制绝对路径"), v: common_menu_type.file_copy_ab_path},
                    {r: t("复制当前路径"), v: common_menu_type.file_copy_now_path}
                ]

        },
    ]

    const is_dir = showPrompt.data.type === FileTypeEnum.folder

    if (!hit_mount_item) {
        // 目录才有的「统计信息」：文件没有意义，不显示
        const folder_only_items = [
            {r: t("统计信息"), v: common_menu_type.folder_size_info},
        ]
        if (is_dir) {
            must_needs.push(...(folder_only_items as any))
        }
        const local_button_list = [
            {
                r: t("详细信息"), v: common_menu_type.file_base_info,
                items: []
            },
            {r: t("重命名"), v: common_menu_type.file_rename},
            {r: t("删除"), v: common_menu_type.file_delete},
            {r: t("下载"), v: common_menu_type.file_download},
        ]
        must_needs.push(...(local_button_list as any))
    }

    //权限判断
    if (check_user_auth(UserAuth.share_file)) {
        // 已经分享过的文件：子菜单列出每条分享的备注，点哪条就取消哪条
        const share_list = showPrompt.data.share_list;
        const share_opt = {
            // 所有文件和目录都有的选项
            r: t("分享"), v: common_menu_type.share_file
        }
        // @ts-ignore
        must_needs.push(share_opt)
        if (share_list?.length) {
            share_opt["items"] = [
                {
                    r: t("取消"), v: common_menu_type.share_file_cancel,
                    // 值用枚举命中分支，分享 id 挂在子项上，点击时由 item 带出
                    items: share_list.map(item => ({
                        r: item.note || `id:${item.id}`,
                        v: common_menu_type.share_file_cancel,
                        share_id: item.id
                    }))
                }
            ]
        }
    }
    if (user_base_info.docs_ai_is_open && check_user_auth(UserAuth.ai_agent_setting)) {
        must_needs.push({
            r: t("更新AI知识库"), v: common_menu_type.ai_load_one_file,
            items: [
                {r: t("删除"), v: common_menu_type.ai_del_one_file},
            ]
        })
    }

    // 日志编码列表，每项再嵌套换行模式（自动换行 / 不换行）
    const logviwer_encodings = [
        {code: "utf8", v: common_menu_type.logviwer_utf8},
        {code: "utf16", v: common_menu_type.logviwer_utf16},
        {code: "utf32", v: common_menu_type.logviwer_utf32},
        {code: "gbk", v: common_menu_type.logviwer_gbk},
        {code: "gb2312", v: common_menu_type.logviwer_gb2312},
        {code: "gb18030", v: common_menu_type.logviwer_gb18030},
        // {code: "usc2", v: common_menu_type.logviwer_usc2},
        {code: "windows1252", v: common_menu_type.logviwer_windows1252},
        // {code: "big5", v: common_menu_type.logviwer_big5},
        // {code: "ios-8859-1", v: common_menu_type.logviwer_ios_8859_1},
    ];

    const md_editor_way = {
        r: t("MD编辑器"),
        v: common_menu_type.md_editor_open
    }
    const sql_query_way = {
        r:"Sqlite " + t("数据库查询"),
        v: common_menu_type.sqlite_query
    }
    const image_editor_way = {
        r: t("o_img"),
        v: common_menu_type.image_open
    }
    const excel_editor_way = {
        r: "Excel " + t("编辑器"),
        v: common_menu_type.excel_open
    }
    const csv_editor_way = {
        r: "CSV " + t("编辑器"),
        v: common_menu_type.csv_open
    }
    const docx_editor_way = {
        r: "Word " + t("编辑器"),
        v: common_menu_type.docx_open
    }
    const pptx_editor_way = {
        r: "PPT " + t("编辑器"),
        v: common_menu_type.pptx_open
    }
    const ebook_reader_way = {
        r: t("电子书阅读器"),
        v: common_menu_type.ebook_open
    }
    const plain_editor_way = {
        r: t("简易文本编辑器"),
        v: common_menu_type.plain_open
    }
    const file_open_way = {
        r: t("打开方式"),
        items: [
            {r: t("以文本打开"), v: common_menu_type.open_text},
            {
                r: t("以日志打开"), v: common_menu_type.logviwer_text, items:
                    logviwer_encodings.map(enc => ({
                        r: enc.code,
                        v: enc.v,
                        items: [
                            {r: t("自动换行"), v: common_menu_type.logviwer_wrap, encoding: enc.code},
                            {r: t("不换行"), v: common_menu_type.logviwer_nowrap, encoding: enc.code}
                        ]
                    }))
            },
            md_editor_way,
            sql_query_way,
            image_editor_way,
            excel_editor_way,
            csv_editor_way,
            docx_editor_way,
            pptx_editor_way,
            ebook_reader_way,
            plain_editor_way,
        ]
    }

    const show_items: any[] = [
        file_open_way,
        ...must_needs
    ]


    const getItemsForDefault = () => {
        // 基于 show_items 创建一份拷贝，避免污染原始定义
        let currentItems = [...show_items];

        if (pojo.filename.endsWith(".workflow.yml") || pojo.filename.endsWith(".act")) {
            if (file_is_running(pojo.filename)) {
                currentItems.unshift({r: t("停止") + " workflow", v: common_menu_type.stop_workflow});
                currentItems.unshift({r: t("实时查看") + " workflow", v: common_menu_type.real_time_workflow});
            } else {
                if (check_user_auth(UserAuth.sys_env_page))
                {
                    currentItems.unshift({r: t("添加为定时任务"), v: common_menu_type.add_as_workflow_job});
                }
                currentItems.unshift({
                    r: t("运行") + " workflow",
                    v: common_menu_type.run_workflow,
                    items: [
                        {r: t("运行并实时查看"), v: common_menu_type.run_real_time_workflow},
                        {r: t("输入参数运行"), v: common_menu_type.run_workflow_by_pre_inputs}
                    ]
                });
            }
        }
        return currentItems;
    }

    if (showPrompt.data?.type === FileTypeEnum.database || /\.(db|sqlite|sqlite3)$/i.test(showPrompt.data?.filename ?? "")) {
        show_items.unshift(sql_query_way);
    }
    // md 文件：提供专门的 MD 编辑器入口（双击仍是预览）
    if (showPrompt.data?.type === FileTypeEnum.md || /\.md$/i.test(showPrompt.data?.filename ?? "")) {
        show_items.unshift(md_editor_way);
    }
    // .url 快捷方式：生成二维码，方便手机扫码打开
    if (showPrompt.data?.type === FileTypeEnum.url || /\.url$/i.test(showPrompt.data?.filename ?? "")) {
        show_items.unshift({
            r: t("生成二维码"),
            v: common_menu_type.url_qrcode
        });
    }
    if (user_base_info.user_data?.file_quick_cmd) {
        for (const it of user_base_info.user_data.file_quick_cmd) {
            for (const key of (it.file_suffix ?? "").split(" ")) {
                if (showPrompt.data.filename?.endsWith(key)) {
                    show_items.push({
                        r: `${it.note}`,
                        v: common_menu_type.file_quick_cmd,
                        extra_value: it
                    })
                    break
                }
            }
        }
    }


    const get_ab_path = () => {
        return get_bas_path(showPrompt.data.filename)
    }


    const items_folder = [
        {r: t("o_stdo"), v: common_menu_type.sutdio},
        {
            r: t("srchbln"),
            v: common_menu_type.blank_search_mode
        },
        ...must_needs,

        // 目录挂载：仅在有 file_mount 权限时显示。
        // 两种信息都是现成的，右键不再额外请求：
        //  1. 目标目录是不是挂载点 —— 目录列表项自带的 mount 标记
        //  2. 是不是在某个挂载里 —— 当前挂载（进入目录时已查好）
        ...(check_user_auth(UserAuth.file_mount) ? (() => {
            if (hit_mount_item) {
                return [
                    {r: t("编辑挂载配置"), v: common_menu_type.mount_config},
                    {r: t("取消挂载"), v: common_menu_type.unmount_dir},
                ];
            }
            // 已经在挂载目录内部，不再提供挂载，避免挂载嵌套
            if (current_mount) {
                return [];
            }
            return [{r: t("挂载"), v: common_menu_type.mount_dir}];
        })() : []),
    ];
    const items_images = [image_editor_way,
        {
            r: t(`${user_base_info?.user_data?.not_pre_show_image ? t("开启") : t("关闭")} ${t("预览图片")}`),
            v: common_menu_type.image_preview
        },
        ...must_needs];
    const {file_is_running} = use_file_to_running();

    const close = () => {
        setShowPrompt({show: false, type: '', overlay: false, data: {}});
    }


    const get_menu_file_path = () => {
        return `${getRouterAfter('file', getRouterPath())}${showPrompt.data.filename}`;
    }

    let div; // useEffect 是已经渲染过了再执行
    const pojo = showPrompt.data;
    const right_click = async (v, item) => {
        // 右键点击了某个选项
        close();
        switch (v) {
            case common_menu_type.open_text: {
                const name = showPrompt.data.filename;
                file_open({name, mode: "text"});
                click_file({
                    name, mode: "text", size: showPrompt.data.size, opt_shell: true,
                    close: () => file_open(null)
                });
            }
                break;
            case common_menu_type.logviwer_text:
            case common_menu_type.logviwer_utf8:
            case common_menu_type.logviwer_utf16:
            case common_menu_type.logviwer_utf32:
            case common_menu_type.logviwer_gbk:
            case common_menu_type.logviwer_gb2312:
            case common_menu_type.logviwer_gb18030:
            // case common_menu_type.logviwer_usc2:
            case common_menu_type.logviwer_windows1252:
                // case common_menu_type.logviwer_big5:
                // case common_menu_type.logviwer_ios_8859_1:
            {
                file_open({name: showPrompt.data.filename, mode: "log", log_enc: v, log_wrap: "wrap"});
            }
                break;
            case common_menu_type.logviwer_wrap:
            case common_menu_type.logviwer_nowrap: {
                // 从叶子菜单项读取所选编码，默认 utf8
                const enc = item?.encoding ?? 'utf8';
                const wrap = v === common_menu_type.logviwer_wrap ? 'wrap' : 'nowrap';
                file_open({name: showPrompt.data.filename, mode: "log", log_enc: enc, log_wrap: wrap});
            }
                break;
            case common_menu_type.run_workflow:
            case common_menu_type.stop_workflow:
            case common_menu_type.real_time_workflow: {
                if (v === common_menu_type.real_time_workflow) {
                    set_workflow_show({open: true, filename: showPrompt.data.filename});
                } else {
                    run_workflow(showPrompt.data.filename, v);
                }
            }
                break;
            case common_menu_type.run_real_time_workflow: {
                // 实时运行worlkflow
                await run_workflow(showPrompt.data.filename, common_menu_type.run_workflow);
                set_workflow_show({open: true, filename: showPrompt.data.filename});
            }
                break;
            case common_menu_type.add_as_workflow_job: {
                const wf_path = `${getRouterAfter('file', getRouterPath())}${showPrompt.data.filename}`;
                const submit_ref: React.MutableRefObject<() => any> = {current: () => false};
                set_prompt_card({
                    open: true,
                    title: t("添加为定时任务"),
                    context_div: <WorkflowJobForm wf_path={wf_path}
                                                  default_note={showPrompt.data.filename}
                                                  user_id={user_base_info.user_data.id}
                                                  submit_ref={submit_ref}/>,
                    bottom_div: <>
                        <ButtonText text={t("取消")} clickFun={() => {
                            set_prompt_card({open: false});
                        }}/>
                        <ButtonText text={t("确定")} clickFun={async () => {
                            if (await submit_ref.current()) {
                                set_prompt_card({open: false});
                            }
                        }}/>
                    </>
                });
            }
                break;
            case common_menu_type.run_workflow_by_pre_inputs: {
                const wf_path = `${getRouterAfter('file', getRouterPath())}${showPrompt.data.filename}`;
                // 后端会按路径判断是否落在挂载点内，命中就走驱动读对端文件
                const rsq = await fileHttp.post("workflow/get/pre_inputs", {path: wf_path});
                let list: workflow_pre_input [] = rsq.data;
                const send_start_check = () => {
                    for (const it of list) {
                        if (it.required && !it.default) {
                            NotyFail(`${it.description} is required`);
                            return;
                        }
                    }
                }
                set_prompt_card({
                    open: true, title: "inputs", context_div: (
                        <div>
                            <div className="card-content">
                                {list.map((item, index) => {
                                    // @ts-ignore
                                    return <InputText key={index} placeholderOut={item.description} value={item.default}
                                                      options={normalize_pre_input_options(item.options)}
                                                      handleInputChange={(value) => {
                                                          item.default = value
                                                      }}/>
                                })}
                            </div>

                            <div className="card-action">
                                <button className="button button--flat button--grey" onClick={() => {
                                    set_prompt_card({open: false});
                                }}>
                                    {t("取消")}
                                </button>
                                <button className="button button--flat" onClick={async () => {
                                    send_start_check();
                                    await run_workflow(showPrompt.data.filename, common_menu_type.run_workflow, list);
                                    set_prompt_card({open: false});
                                    set_workflow_show({open: true, filename: showPrompt.data.filename});
                                }}>
                                    {t("运行并实时查看")}
                                </button>
                                <button className="button button--flat" onClick={async () => {
                                    send_start_check();
                                    await run_workflow(showPrompt.data.filename, common_menu_type.run_workflow, list);
                                    set_prompt_card({open: false});
                                }}>
                                    {t("运行")}
                                </button>
                            </div>
                        </div>
                    )
                })
            }
                break;
            case common_menu_type.file_quick_cmd:
                setShellShow({
                    show: true,
                    path: getRouterAfter('file', getRouterPath()),
                    cmd: `${item.extra_value.cmd} ${showPrompt.data.filename} ${item.extra_value.params ?? ""}\r`,
                })
                break;
            case common_menu_type.file_copy_name:
                copyToClipboard(showPrompt.data.filename)
                break;
            case common_menu_type.file_copy_now_path:
                copyToClipboard(path_join(decodeURIComponent(getRouterAfter('file', getRouterPath())), showPrompt.data.filename))
                break;
            case common_menu_type.file_copy_ab_path:
                copyToClipboard(get_ab_path())
                break;
            case common_menu_type.sqlite_query: {
                const name = showPrompt.data.filename;
                click_file({name, mode: "sqlite", close: () => file_open(null)});
                file_open({name, mode: "sqlite"});
            }
                break;
            case common_menu_type.excel_open: {
                const name = showPrompt.data.filename;
                click_file({name, mode: "excel", close: () => file_open(null)});
                file_open({name, mode: "excel"});
            }
                break;
            case common_menu_type.csv_open: {
                const name = showPrompt.data.filename;
                click_file({name, mode: "csv", close: () => file_open(null)});
                file_open({name, mode: "csv"});
            }
                break;
            case common_menu_type.docx_open: {
                const name = showPrompt.data.filename;
                click_file({name, mode: "docx", close: () => file_open(null)});
                file_open({name, mode: "docx"});
            }
                break;
            case common_menu_type.pptx_open: {
                const name = showPrompt.data.filename;
                click_file({name, mode: "pptx", close: () => file_open(null)});
                file_open({name, mode: "pptx"});
            }
                break;
            case common_menu_type.ebook_open: {
                const name = showPrompt.data.filename;
                click_file({name, mode: "ebook", close: () => file_open(null)});
                file_open({name, mode: "ebook"});
            }
                break;
            case common_menu_type.plain_open: {
                const name = showPrompt.data.filename;
                click_file({name, mode: "plain", close: () => file_open(null)});
                file_open({name, mode: "plain"});
            }
                break;
            case common_menu_type.md_editor_open: {
                const name = showPrompt.data.filename;
                click_file({name, mode: "md", close: () => file_open(null)});
                file_open({name, mode: "md"});
            }
                break;
            case common_menu_type.image_open: {
                const name = showPrompt.data.filename;
                click_file({name, mode: "image_edit", close: () => file_open(null)});
                file_open({name, mode: "image_edit"});
            }
                break;
            case common_menu_type.url_qrcode: {
                // .url 文件内容就是一行网址，读出来整段画成二维码
                const dir = getRouterAfter('file', getRouterPath());
                const target_url = (await Http.get(`/api/file/${dir}${showPrompt.data.filename}`)).trim();
                if (!target_url) {
                    NotyFail(t("不能为空"));
                    break;
                }
                set_prompt_card({
                    open: true,
                    main_context_div: (
                        <div className={'qrcode-view-card'} onClick={() => set_prompt_card({open: false})}>
                            <QrCodeView text={target_url}/>
                        </div>
                    )
                });
            }
                break;
            case    common_menu_type.sutdio : {
                // set_studio({folder_path: showPrompt.data.path, name: showPrompt.data.filename});
                close();
                // getRouterPath() 返回的是 URL 编码态路径，直接再编码会变成双重编码
                navigate(`${routerConfig.studio_page}/${encodeURIComponent(decodeURIComponent(`/file/${get_menu_file_path()}`))}`);
            }
                break;
            case common_menu_type.blank_search_mode : {
                set_blank_search_mode_for_temp(true)
                click_folder(showPrompt.data.filename)
            }
                break;
            case common_menu_type.folder_size_info: {
                ws.addMsg(CmdType.folder_size_info, (data) => {
                    set_folder_info_list_data([data.context[0], data.context[1]]);
                })
                const p = getRouterAfter('file', showPrompt.data.path);
                ws.sendData(CmdType.folder_size_info, {path: p})
                setShowPrompt({show: true, type: PromptEnum.FolderInfo, overlay: true, data: {}});
            }
                break;
            case common_menu_type.share_file_cancel: {
                // 分享 id 挂在被点中的子项上
                const share_id = item?.share_id;
                if (!share_id) return;
                confirm_del({

                    sub_title: showPrompt.data.name,
                    confirm_fun: async () => {
                        const result = await settingHttp.get("get_share_file_list");
                        if (result.code !== RCode.Success) return;
                        const list = (result.data ?? []).filter((it: file_share_item) => it.id !== share_id);
                        const set_res = await settingHttp.post("set_share_file_list", list);
                        if (set_res.code === RCode.Success) {
                            NotySuccess(t("删除成功"));
                            navigate(getRouterPath());
                        }
                    },
                });
            }
                break;
            case common_menu_type.share_file: {
                const item = new file_share_item()
                item.path = get_ab_path()
                // item.left_hour = 0
                const save_item = async () => {
                    // 确定保存
                    const result = await settingHttp.post("add_share_file_list", item);
                    if (result.code === RCode.Success) {
                        NotySuccess(t("添加成功"))
                        set_prompt_card({open: false})
                        // navigate(`${routerConfig.share_list_setting_page}`);
                        navigate(getRouterPath());
                    }
                }
                set_prompt_card({
                    open: true,
                    title: "share file",
                    confirm: save_item,
                    context_div: (
                        <div className="card-content">
                            <InputText placeholderOut={t("路径")} value={item.path}
                                       handleInputChange={(value) => item.path = value}/>
                            <InputText placeholderOut={t("exp_hr")} value={item.left_hour}
                                       handleInputChange={(value) => item.left_hour = parseInt(value)}/>
                            <InputText placeholderOut={t("token(可以为空)")}
                                       handleInputChange={(value) => item.token = value}/>
                            <InputText placeholderOut={t("备注")}
                                       handleInputChange={(value) => item.note = value}/>
                        </div>
                    ),

                })
            }
                break;
            case common_menu_type.share_file_download:
                const u = fileHttp.getDownloadUrlV2(showPrompt.data.path, "share_download", {
                    share_id: showPrompt.data.share_id,
                    share_token: showPrompt.data.share_token
                });
                window.open(u);
                break;
            case common_menu_type.share_file_copy_url:
                const uu = fileHttp.getDownloadUrlV2(showPrompt.data.path, "share_download", {
                    share_id: showPrompt.data.share_id,
                    share_token: showPrompt.data.share_token
                });
                const p = fileHttp.get_full_url(uu)
                copyToClipboard(p);
                NotySuccess(p)
                break;
            case common_menu_type.ai_load_one_file: {
                set_prompt_card({
                    open: true,
                    title: "确认",
                    confirm: async () => {
                        set_prompt_card({open: false})
                        const result = await ai_agentHttp.post("docs_load_file", {
                            param_path: get_ab_path()
                        });
                        if (result.code === RCode.Success) {
                            NotySuccess(t("更新到AI知识库成功"))
                        }
                    },
                    context_div: (
                        <p>
                            {t("确定更新到知识库吗，更新进度请到知识库设置查询")}
                        </p>
                    ),

                })
                break;
            }
            case common_menu_type.ai_del_one_file: {
                set_prompt_card({
                    open: true,
                    title: "确认",
                    confirm: async () => {
                        set_prompt_card({open: false})
                        const result = await ai_agentHttp.post("docs_del", {
                            param_path: get_ab_path()
                        });
                        if (result.code === RCode.Success) {
                            NotySuccess("ok")
                        }
                    }
                })
                break;
            }
            case common_menu_type.file_base_info: {
                const result = await fileHttp.post("file_base_info", {
                    param_path: get_ab_path()
                });
                if (result.code !== RCode.Success) {
                    return
                }
                const data: FileInfo = result.data
                set_prompt_card({
                    open: true,
                    title: "确认",
                    context_div: <>
                        <TextLine left={`${t("名称")}`} right={data.name}/>
                        {/*<TextLine left={`${t("路径")}`} right={data.path}/>*/}
                        <TextLine left={`${t("大小")}`} right={formatFileSize(data.size)}/>
                        <TextLine left={`${t("字节")}`} right={data.size}/>
                        <TextLine left={`${t("创建时间")}`} right={formatDate(data.createdAt)}/>
                        <TextLine left={`${t("修改时间")}`} right={formatDate(data.modifiedAt)}/>
                        <TextLine left={`${t("访问时间")}`} right={formatDate(data.accessedAt)}/>
                        <TextLine left={`${t("权限")}`} right={formatPermissions(data.mode)}/>
                        <TextLine left={`${t("用户")}`} right={`${data.uname}(${data.uid})`}/>
                    </>
                })
                break;
            }
            case common_menu_type.mount_dir: {
                // 新建挂载：用右键的目录作为挂载点
                const ab_path = get_ab_path();
                set_prompt_card({
                    open: true,
                    title: t("挂载目录"),
                    context_div: <MountEditor
                        mount_path={ab_path}
                        onClose={() => set_prompt_card({open: false})}
                        onDone={() => {
                            set_prompt_card({open: false});
                            // 通知文件列表刷新，让挂载标识立刻生效
                            set_file_list_refresh(v => v + 1);
                        }}
                    />
                });
            }
                break;
            case common_menu_type.mount_config: {
                // 菜单只在右键目录就是挂载点时给这个入口，挂载信息直接取列表项里的
                const found = hit_mount_item;
                if (!found) {
                    NotyFail(t("该目录尚未挂载"));
                    break;
                }
                set_prompt_card({
                    open: true,
                    title: t("编辑挂载配置"),
                    context_div: <MountEditor
                        mount_id={found.mount_id}
                        mount_path={get_ab_path()}
                        onClose={() => set_prompt_card({open: false})}
                        onDone={() => {
                            set_prompt_card({open: false});
                            set_file_list_refresh(v => v + 1);
                        }}
                    />
                });
            }
                break;
            case common_menu_type.unmount_dir: {
                const found = hit_mount_item;
                if (!found) {
                    NotyFail(t("该目录尚未挂载"));
                    break;
                }
                confirm_del({
                    title: t("确认取消挂载"),
                    sub_title: get_ab_path(),
                    confirm_fun: async () => {
                        try {
                            await mountHttp.post("delete", {id: found.mount_id});
                            NotySuccess(t("已取消挂载"));
                            set_file_list_refresh(v => v + 1);
                        } catch (e) {
                            // Http 层已提示
                        }
                    },
                });
            }
                break;
            case    common_menu_type.file_delete: {
                // 如果右键的文件在选中列表中，则删除所有选中的文件（不传 path，FilesDelete 会走选中列表逻辑）
                if (showPrompt.data.useSelectedList) {
                    setShowPrompt({
                        show: true,
                        type: PromptEnum.FilesDelete,
                        overlay: true,
                        data: {}
                    });
                } else {
                    setShowPrompt({
                        show: true,
                        type: PromptEnum.FilesDelete,
                        overlay: true,
                        data: {
                            path: get_menu_file_path(),
                            filename: showPrompt.data.filename
                        }
                    });
                }
            }
                break
            case    common_menu_type.file_rename: {
                setShowPrompt({
                    show: true,
                    type: PromptEnum.FileRename,
                    overlay: true,
                    data: {
                        path: get_menu_file_path(),
                        dir: getRouterAfter('file', getRouterPath()),
                        filename: showPrompt.data.filename
                    }
                });
            }
                break;
            case common_menu_type.file_download: {
                if (showPrompt.data.useSelectedList) {
                    // 多选下载：与文件列表菜单栏的下载逻辑一致
                    const files = getFilesByIndexs(nowFileList, selectedFile);
                    const fileNames = files.map(file => getFileNameByLocation(file.name));
                    const url = fileHttp.getDownloadUrl(fileNames);
                    window.open(url);
                } else {
                    // 单选下载：下载右键点击的单个文件
                    const filePath = get_menu_file_path();
                    const url = fileHttp.getDownloadUrl(filePath);
                    window.open(url);
                }
            }
                break;

        }
    }

    // 开始展示右键选项
    if (showPrompt.data?.is_share) {
        // 拦截
        div = <div onWheel={() => {
            close();
        }}>
            <OverlayTransparent click={close} children={<MenuSelect x={showPrompt.data.x} y={showPrompt.data.y}
                                                                    items={[
                                                                        {
                                                                            r: <div className={"common-tag-center"}>
                                                                                <Icon icon={'download'}
                                                                                      not_use_icon_style={true}/>
                                                                                <span>{"download"}</span>
                                                                            </div>,
                                                                            v: common_menu_type.share_file_download
                                                                        },
                                                                        {
                                                                            r: <div className={"common-tag-center"}>
                                                                                <Icon icon={'link'}
                                                                                      not_use_icon_style={true}/>
                                                                                <span>{"copy curl"}</span>
                                                                            </div>,
                                                                            v: common_menu_type.share_file_copy_url
                                                                        }
                                                                    ]} click={right_click}/>}/>
        </div>
        return (div);
    }
    switch (pojo.type) {
        // case FileTypeEnum.video:
        //     // if (!user_base_info.sysSoftWare || !user_base_info.sysSoftWare[SysSoftware.ffmpeg] || !user_base_info.sysSoftWare[SysSoftware.ffmpeg].installed) {
        //     //     NotyFail("not ffmpeg")
        //     //     // setTimeout(()=>{
        //     //     //     close(); // 等下不然会报错 只要不是顺序的执行应都可以 0秒表示只是加入队列
        //     //     // },0)
        //     //     Promise.resolve().then(() => {
        //     //         close(); // 这样也行 微队列
        //     //     });
        //     //     break;
        //     // }
        //     div = <div onWheel={() => {
        //         close();
        //     }}>
        //         <VideoTrans/>
        //     </div>
        //     break;
        case FileTypeEnum.uncompress:
            div = <div onWheel={() => {
                close();
            }}>
                <UnCompress list={must_needs} click={right_click}/>
            </div>
            break;
        case FileTypeEnum.dev:
            div = <div onWheel={() => {
                close();
            }}>
                <DiskMountAction/>
            </div>
            break;
        case FileTypeEnum.image:
            div = <div onWheel={() => {
                close();
            }}>
                <OverlayTransparent click={close} children={<MenuSelect x={showPrompt.data.x} y={showPrompt.data.y}
                                                                        items={items_images}
                                                                        click={async (v, item) => {
                                                                            // 图片专属项：编辑器打开 / 切换预览开关
                                                                            if (v == common_menu_type.image_open) {
                                                                                click_file({
                                                                                    name: showPrompt.data.filename,
                                                                                    mode: "image_edit",
                                                                                    close: () => file_open(null),
                                                                                });
                                                                                file_open({
                                                                                    name: showPrompt.data.filename,
                                                                                    mode: "image_edit"
                                                                                });
                                                                                close();
                                                                            } else if (v == common_menu_type.image_preview) {
                                                                                await userHttp.post(Http_controller_router.user_save_private_attr, {
                                                                                    not_pre_show_image: !user_base_info?.user_data?.not_pre_show_image
                                                                                });
                                                                                await initUserInfo();
                                                                                navigate(getRouterPath());
                                                                                close();
                                                                            } else {
                                                                                // 其余通用项（复制名字/详细信息/重命名/下载/删除/分享等）交回通用处理，它内部会关闭菜单
                                                                                right_click(v, item);
                                                                            }
                                                                        }}/>}/>
            </div>
            break;
        case FileTypeEnum.folder:
            div = <div onWheel={() => {
                close();
            }}>
                <OverlayTransparent click={close} children={<MenuSelect x={showPrompt.data.x} y={showPrompt.data.y}
                                                                        items={items_folder} click={right_click}/>}/>
            </div>
            break;
        case FileTypeEnum.studio_file:
        case FileTypeEnum.studio_folder:
        case FileTypeEnum.directory:
            // 自定义的
            div = <div onWheel={() => {
                close();
            }}>
                <OverlayTransparent click={close}
                                    children={<MenuSelect x={showPrompt.data.x} y={showPrompt.data.y}
                                                          pre_value={showPrompt.data.item_pre_value}
                                                          items={showPrompt.data.items}
                                                          click={showPrompt.data.textClick}/>}
                />
            </div>
            break;
        case FileTypeEnum.unknow:
        default: {
            const finalItems = getItemsForDefault();
            div = (
                <div onWheel={close}>
                    <OverlayTransparent click={close}
                                        children={<MenuSelect x={showPrompt.data.x} y={showPrompt.data.y}
                                                              items={finalItems} click={right_click}/>}
                    />
                </div>
            );
        }
    }
    return (div);
}
