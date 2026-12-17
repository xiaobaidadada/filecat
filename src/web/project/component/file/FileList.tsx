import React, {useContext, useEffect, useState} from 'react';
import {RouteBreadcrumbs} from "../../../meta/component/RouteBreadcrumbs";
import { getDefaultStore, useAtom } from 'jotai'; 
import {$stroe} from "../../util/store";
import {fileHttp, userHttp} from "../../util/config";
import {useLocation, useNavigate, useSearchParams} from "react-router-dom";
import {routerConfig} from "../../../../common/RouterConfig";
import {HeaderPortal} from "../../../meta/component/HeaderPortal";
import {PromptEnum} from "../prompts/Prompt";
import {getRouterAfter, getRouterPath, get_last_name} from "../../util/WebPath";
import {RCode} from "../../../../common/Result.pojo";
import {
    create_quick_cmd_items,
    file_sort,
    open_mode,
    title_workflow_file_fail,
    title_workflow_file_success,
    use_file_open,
    useUpdateUrlParams,
    user_click_file, use_get_now_abs_path, to_remote_dir_path, use_file_capabilities, use_ai_forward
} from "./FileUtil";
import {InputTextIcon} from "../../../meta/component/Input";
import {dir_mount_info, FileTypeEnum, GetFilePojo} from "../../../../common/file.pojo";
import {NotyFail, NotySuccess} from "../../util/noty";
import {useTranslation} from "react-i18next";
import {GlobalContext} from "../../GlobalProvider";
import {use_auth_check} from "../../util/store.util";
import {formatFileSize} from '../../../../common/ValueUtil';
import {getShortTime} from "../../util/common_util";
import {workflow_dir_name, WorkFlowRealTimeReq, WorkFlowRealTimeRsq} from "../../../../common/req/file.req";
import {ws} from "../../util/ws";
import {CmdType, WsData} from "../../../../common/frame/WsData";
import {FileItemData} from "../../../../common/file.pojo";
import {
    DirListShowTypeEmum,
    FileListPaginationModeEmum,
    user_file_time_show_type,
    UserAuth
} from "../../../../common/req/user.req";
import {isAbsolutePath, path_join} from '../../../../common/path_util';
import {FileMenuData, getFileFormat} from "../../../../common/FileMenuType";
import {Http_controller_router} from "../../../../common/req/http_controller_router";
import {FileListLoad_file_folder_for_local, FileListLoad_file_folder_for_local_by_page} from "./FileListLoad";
import {FileDeepSearch} from "../prompts/FileDeepSearch";
import {FileMenu, use_handleContextMenu} from "./FileMenu";
import {get_user_now_pwd} from "../../../../common/DataUtil";
import {cloneDeep, throttle} from "lodash";
import {formatDate} from "../../../../common/StringUtil";
import {webPathJoin} from "../../../../common/ListUtil";
import {ActionButton} from "../../../meta/component/Button";


const WorkFlow = React.lazy(() => import("./component/workflow/WorkFlow"));
const WorkFlowRealTime = React.lazy(() => import("./component/workflow/WorkFlowRealTime"));
// 通用聊天面板：内嵌模式放到右侧（Header 由面板自己渲染），与 Studio 用法一致
const ChatPanel = React.lazy(() => import("../aichat/page/ChatPanel"));


let pre_search: GetFilePojo;
// 记录分页模式下最近一次加载的目录路径，用于识别目录切换（含浏览器前进/后退、URL 变化等入口）
let pre_file_path = '';

export default function FileList() {
    const [editorSetting, setEditorSetting] = useAtom($stroe.editorSetting);
    const [, set_md_editor] = useAtom($stroe.md_editor);
    const [, set_file_log] = useAtom($stroe.log_viewer);
    const [, set_image_editor] = useAtom($stroe.image_editor);
    const [, set_markdown] = useAtom($stroe.markdown);
    const [, set_excalidraw_editor] = useAtom($stroe.excalidraw_editor);
    const [, set_mind_editor] = useAtom($stroe.mind_editor);
    const [, set_timeline_editor] = useAtom($stroe.timeline_editor);
    const [, set_excel_editor] = useAtom($stroe.excel_editor);
    const [, set_csv_editor] = useAtom($stroe.csv_editor);
    const [, set_docx_editor] = useAtom($stroe.docx_editor);
    const [, set_pptx_editor] = useAtom($stroe.pptx_editor);
    const [, set_ebook_reader] = useAtom($stroe.ebook_reader);
    const [, set_plain_editor] = useAtom($stroe.plain_editor);
    const [, set_git_query_context] = useAtom($stroe.git_query_context);
    const [, set_sqlite_query_context] = useAtom($stroe.sqlite_query_context);
    const [file_preview, setFilePreview] = useAtom($stroe.file_preview);

    const {t} = useTranslation();

    let location = useLocation();
    const navigate = useNavigate();

    const [nowFileList, setNowFileList] = useAtom($stroe.nowFileList);
    /** 挂载变更信号：变化时重新拉取当前目录列表 */
    const [file_list_refresh] = useAtom($stroe.file_list_refresh);
    /** 网盘挂载总开关：关闭时不请求任何挂载相关信息 */
    // const [mount_enabled] = useAtom<boolean | null>($stroe.mount_enabled);
    /** 当前目录所在挂载的提示信息；null 表示不在挂载目录里（放 store 里与 FileMenu 共享） */
    const [mount_info, setMountInfo] = useAtom($stroe.current_mount);
    const [showPrompt, setShowPrompt] = useAtom($stroe.showPrompt);
    const [selectList, setSelectList] = useAtom($stroe.selectedFileList);
    const [clickList, setClickList] = useAtom($stroe.clickFileList);
    const [shellShow, setShellShow] = useAtom($stroe.fileShellShow);
    const [search, setSearch] = useState("");
    const [workflow_show, set_workflow_show] = useAtom($stroe.workflow_show);
    const [workflow_realtime_show, set_workflow_realtime_show] = useAtom($stroe.workflow_realtime_show);
    const [workflow_show_click, set_workflow_show_click] = useAtom($stroe.work_flow_show);
    const [have_act_file,set_have_act_file] = useState<boolean>(false)

    const {initUserInfo} = useContext(GlobalContext);
    const [user_base_info, setUser_base_info] = useAtom($stroe.user_base_info);
    // AI 聊天面板按钮的权限判断（与 AI 聊天页同一权限）
    const {check_user_auth} = use_auth_check();
    const {click_file} = user_click_file();
    const [searchParams] = useSearchParams();
    const file_open = use_file_open();
    // 已自动打开过的 url 参数（目录+文件名），避免同一目录重复打开
    const auto_preview_ref = React.useRef<string | null>(null);
    const [to_running_files_set, set_to_running_files_set] = useAtom($stroe.to_running_files);

    const [file_page, set_file_page] = useAtom($stroe.file_page);
    const [blankSearchMode] = useAtom($stroe.blank_search_mode);
    const [, set_prompt_card] = useAtom($stroe.prompt_card);
    const [blank_search_mode_for_temp,set_blank_search_mode_for_temp ] = useAtom($stroe.blank_search_mode_for_temp);


    const chat_open = searchParams.get("chat_open") === "1";

    // const file_cap = use_file_capabilities();

    // 面板宽度（em），默认约占右侧可用空间 1/3，实际宽度由用户拖拽决定
    // 宽度持久化通过 $stroe.studio_chat_width（atomWithStorage → localStorage）
    const [chat_width, set_chat_width] = useAtom($stroe.studio_chat_width);
    const chatDividerRef = React.useRef<HTMLDivElement | null>(null);
    const [chat_drag, set_chat_drag] = useState(false);
    /** 已定位好的会话 id（由 ChatPanel 回调写入，用于按目录记录会话） */
    const [chat_session_id, set_chat_session_id] = useState<string | undefined>(undefined);
    /** 当前目录路径（用于按目录定位/记忆会话） */
    const get_abs_path_in_file_page = use_get_now_abs_path();
    // AI 聊天跟着当前目录走：目录落在开了转发的挂载里时，请求由对端处理（判断在后端）
    use_ai_forward(get_abs_path_in_file_page());
    // const chat_cwd = getRouterAfter('file', getRouterPath());
    /** 目录 → 会话 id 映射，持久化在 $stroe（切回同一目录仍是同一个会话） */
    const [ai_chat_session_by_cwd, set_ai_chat_session_by_cwd] = useAtom($stroe.ai_chat_session_by_cwd);
    /** 读取该目录上次的会话 id（仅作初始提示，最终仍以工作目录匹配结果为准） */
    const read_chat_session = (cwd: string): string | undefined => $stroe.get_ai_chat_session(ai_chat_session_by_cwd, cwd);
    /** 记录该目录当前会话 id */
    const write_chat_session = (cwd: string, sessionId: string) =>
        set_ai_chat_session_by_cwd({...ai_chat_session_by_cwd, [cwd]: sessionId});

    const handleContextMenu = use_handleContextMenu()

    const workflow_watcher = async () => {
        const p = new WorkFlowRealTimeReq();
        // 转发到对端时由对端监听它自己的目录，路径要去掉挂载点前缀。
        // 用 store 直读而不是闭包里的 mount_info，避免拿到上一次渲染的旧挂载
        const mount = getDefaultStore().get($stroe.current_mount);
        p.dir_path = to_remote_dir_path(getRouterAfter('file', getRouterPath()), mount);
        // 每次切换目录都会重新订阅，addMsg 是追加监听器，不先移除会导致
        // 一次推送触发 N 个回调，弹出 N 条重复提示
        ws.removeMsg(CmdType.workflow_realtime);
        ws.addMsg(CmdType.workflow_realtime, (data) => {
            // console.log(data.context)
            const pojo = data.context as WorkFlowRealTimeRsq;
            if (!data.context) return;
            for (const it of pojo.sucess_file_list) {
                title_workflow_file_success(it)
            }
            for (const it of pojo.failed_file_list) {
                title_workflow_file_fail(it)
            }
            set_to_running_files_set(new Set(pojo.running_file_list));
        })
        await ws.sendData(CmdType.workflow_realtime, p);
    }
    /**
     * 请求后端检测当前列表中的挂载，结果推送回来后更新阴影。
     * 目录内只要有一个挂载开启了状态检测，本目录所有挂载都会被检测。
     */
    const check_mount_status = (folders: FileItemData[]) => {
        const mounts = (folders ?? []).filter(f => f.mount && f.mount_id);
        if (!mounts.some(f => f.mount_check_status)) return;
        const ids = [...new Set(mounts.map(f => f.mount_id))];
        ws.sendNotify(CmdType.mount_status_check, {ids}).catch(() => undefined);
    }

    // 收到状态检测结果后，把对应挂载项的 mount_status 写回列表，触发阴影更新
    useEffect(() => {
        const on_result = (data: WsData<Record<string, boolean>>) => {
            const result = data.context ?? {};
            if (!Object.keys(result).length) return;
            setNowFileList(prev => {
                let changed = false;
                const folders = (prev.folders ?? []).map(f => {
                    if (!f.mount_id || result[f.mount_id] === undefined) return f;
                    if (f.mount_status === result[f.mount_id]) return f;
                    changed = true;
                    return {...f, mount_status: result[f.mount_id]};
                });
                return changed ? {...prev, folders} : prev;
            });
        };
        ws.addMsg(CmdType.mount_status_result, on_result);
        return () => ws.removeMsg(CmdType.mount_status_result);
    }, []);

    const file_after  = async (data)=>{
        let have_workflow_water = false;
        for (const item of data.files ?? []) {

            item.origin_size = item.size;
            item.size = formatFileSize(item.size);
            if(user_base_info.user_data.file_time_show_type === user_file_time_show_type.time) {
                item.show_mtime = item.mtime ? formatDate(item.mtime) : "";
            } else {
                item.show_mtime = item.mtime ? getShortTime(item.mtime) : "";
            }
            if (!have_workflow_water && (item.name.endsWith('.workflow.yml') || item.name.endsWith('.act'))) {
                set_have_act_file(true)
            }
            if (item.name === workflow_dir_name) {
                have_workflow_water = true;
            }
        }
        for (const folder of data.folders ?? []) {
            folder.origin_size = folder.size;
            folder.size = folder.size ?formatFileSize(folder.size): undefined;
            if(user_base_info.user_data.file_time_show_type === user_file_time_show_type.time) {
                folder.show_mtime = folder.mtime ? formatDate(folder.mtime) : "";
            } else {
                folder.show_mtime = folder.mtime ? getShortTime(folder.mtime) : "";
            }
            if (folder.name === workflow_dir_name) {
                have_workflow_water = true;
            }
        }
        set_workflow_show_click(have_workflow_water)
    }

    /**
     * 挂载信息随文件列表接口一起返回，不再单独请求 file/mount_info。
     * 进入/离开「转发到对端」的挂载目录时 token 会变，需要重连让新 token 生效。
     */
    const apply_mount_info = async (info: dir_mount_info | undefined | null) => {
        setMountInfo(info ?? null);
        // await ws.connect();
    }

    /**
     * 订阅目录内 workflow 的运行状态。
     * 路径要用挂载信息换算成对端视角，而 mount_info 与文件列表是两个并发请求，
     * 所以要等两边都就绪（workflow_show_click 由 file_after 置位）后再发。
     */
    useEffect(() => {
        if (have_act_file) {
            workflow_watcher();
        }
    }, [workflow_show_click,have_act_file, mount_info, location]);
    /** 关闭所有编辑器/预览器：url 切走或后退时，已打开的覆盖层必须收掉，否则会盖住文件列表 */    const close_all_editors = () => {
        setEditorSetting({open: false});
        setFilePreview({open: false});
        set_md_editor({});
        set_file_log({show: false});
        set_image_editor({});
        set_markdown({});
        set_excalidraw_editor({});
        set_mind_editor({});
        set_timeline_editor({});
        set_excel_editor({});
        set_csv_editor({});
        set_docx_editor({});
        set_pptx_editor({});
        set_ebook_reader({});
        set_plain_editor({});
        set_git_query_context({open: false, path: "", name: ""});
        set_sqlite_query_context({open: false, path: "", name: ""});
    };

    /**
     * 按 url 参数恢复上次打开的文件与打开方式。
     * 返回值表示 url 是否处于「打开文件」状态 —— 是的话调用方不应再请求文件列表。
     */
    const auto_open_preview = () => {
        const name = searchParams.get("preview_file_name");
        const mode = searchParams.get("preview_mode") as open_mode | null;
        if (!name) {
            // git 打开的是目录，preview_file_name 为空表示当前目录
            if (mode === "git") {
                const dir = decodeURIComponent(getRouterAfter('file', getRouterPath()));
                set_git_query_context({
                    open: true,
                    path: dir,
                    name: get_last_name(dir),
                    close: () => file_open(null),
                });
                return true;
            }
            auto_preview_ref.current = null;
            return false;
        }
        // 路由里的中文是 URL 编码形式，这里解码后再拼路径，否则打开 git 等预览时 path 带编码
        const path = decodeURIComponent(getRouterAfter('file', getRouterPath()));
        // 同一目录下只自动打开一次：双击打开自身会写 url 参数，url 变化又会重新触发，
        // 但文件已经打开了，不能重复打开，也不能因此去请求列表
        const key = `${mode}|${path}${name}`;
        if (auto_preview_ref.current === key) return true;
        auto_preview_ref.current = key;
        const close = () => file_open(null);
        // md 与日志走各自的 atom，其余交给 click_file 按类型分派
        if (mode === "md") {
            set_md_editor({
                url: fileHttp.getDownloadUrl(`${path}${name}`),
                path: `${path}${name}`,
                name,
                close,
            });
            return true;
        }
        if (mode === "log") {
            set_file_log({
                show: true,
                path: `${getRouterAfter('file', getRouterPath())}${name}`,
                encoding: searchParams.get("preview_log_enc") ?? 'utf8',
                wrap: (searchParams.get("preview_log_wrap") as 'wrap' | 'nowrap') ?? 'wrap',
                close,
            });
            return true;
        }
        if (mode === "image_edit") {
            set_image_editor({
                path: webPathJoin(getRouterPath(), name),
                name,
                close,
            });
            return true;
        }
        // preview_file_name 可能是「目录/文件名」形式的完整相对路径（搜索结果打开时就是这样），
        // 这时直接用它，不要再拼当前目录
        const full_path = name.includes("/") ? name : `${path}${name}`;
        const file_name = name.slice(name.lastIndexOf("/") + 1);
        // text 只表示「用文本编辑器打开」，model 交给 Ace 按文件名推断，
        // 硬写成 "text" 会让 .js/.ts 等文件丢掉语法高亮
        click_file({
            name: file_name, opt_shell: true, mode,
            // web 路径统一用正斜杠，避免和 Windows 目录分隔符混在一起导致下载地址 404
            file_path: full_path.replace(/\\/g, "/").replace(/^\/+/, ""),
            close,
        });
        return true;
    };

    const fileHandler = async () => {
        const path  = getRouterAfter('file', getRouterPath())
        // 空白搜索模式下，进入目录时不请求文件列表，直接显示空白
        if (blankSearchMode || blank_search_mode_for_temp) {
            return;
        }
        // 文件列表初始化界面
        let rsp
        if(user_base_info.user_data.file_list_pagination_mode === FileListPaginationModeEmum.pagination) {
            // 目录已切换（点击文件夹、面包屑、浏览器前进/后退、URL 变化等任意入口），重置分页从第一页重新加载
            if(pre_file_path !== path) {
                pre_file_path = path
                if(file_page.page_num !== 1) {
                    // 页码不是第一页（含 -1），重置为第一页，触发一次渲染后重新从第一页加载
                    set_file_page({page_size: file_page.page_size, page_num: 1})
                    return
                }
                // 页码已是第一页，继续往下加载第一页
            } else if(file_page.page_num < 0) {
                // 同一目录且已滚动到底，无需再加载
                return
            }
            // 分页查询一页
            rsp = await fileHttp.post("file_get_page",{
                param_path: path,
                page_num:file_page.page_num,
                page_size:file_page.page_size,
            });
            if(rsp.code !== RCode.Success)return
            const pojo = rsp.data as GetFilePojo
            file_after(pojo)
            apply_mount_info(pojo.mount_info)
            if(!pojo.files?.length) {
                // 没有更多数据，标记到底，避免继续滚动加载
                set_file_page({page_size: file_page.page_size,page_num: -1})
                return;
            }
            // 使用函数式更新基于最新的列表累积，避免 effect 闭包捕获旧目录文件导致重复显示
            setNowFileList(prev => {
                const files = cloneDeep(
                    file_page.page_num === 1
                        ? pojo.files                       // 进入新目录/第一页：直接替换
                        : [...(prev?.files ?? []), ...pojo.files] // 同目录滚动加载后续页：追加
                );
                const data: GetFilePojo = {...prev, files};
                file_sort(data, user_base_info.user_data.dir_show_type, user_base_info.user_data.comprehensive_sort)
                return data;
            });
            check_mount_status(pojo.folders ?? []);
            pre_search = rsp.data;
            return;
        } else {
            rsp = await fileHttp.get(path);
        }
        if(rsp.code !== RCode.Success)return
        // 排序一下
        const data: GetFilePojo = rsp.data;
        file_sort(data, user_base_info.user_data.dir_show_type, user_base_info.user_data.comprehensive_sort)
        file_after(rsp.data)
        apply_mount_info(data.mount_info)
        setNowFileList(rsp.data)
        check_mount_status(data.folders ?? []);
        pre_search = rsp.data;
    }
    // const init_page =  () => {
    //     set_file_page({
    //         page_num: 1,
    //         page_size: 200
    //     })
    // }
    useEffect(() => {
        // init_page()
        return async () => {
            set_to_running_files_set(new Set())
            if(mount_info) {
               await ws.close()
            }
        }
    }, []);
    const init = () =>{
        set_workflow_show_click(false);
        // url 是「打开文件」的，就只打开文件，不请求文件列表
        if (auto_open_preview()) {
            return;
        }
        close_all_editors();
        fileHandler();
    }
    // 在组件挂载后执行的逻辑
    useEffect(() => {
        // setNowFileList({
        //     files:[],
        //     folders:[]
        // })
        // init_page()
        init()
    }, [location,file_page]);

    // 挂载变更后触发列表重新拉取（挂载/取消挂载后立即生效，不用手动刷新页面）
    useEffect(() => {
        if (file_list_refresh > 0) {
            fileHandler();
        }
    }, [file_list_refresh]);

    // 总开关监听：挂载信息随列表接口返回，这里只在关闭时清空提示
    const mount_toggled_ref = React.useRef(false);
    // useEffect(() => {
    //     if (mount_enabled === null) {
    //         return;
    //     }
    //     // 首次拿到状态不算切换：挂载信息已经随文件列表接口返回了
    //     if (!mount_toggled_ref.current) {
    //         mount_toggled_ref.current = true;
    //         return;
    //     }
    //     if (mount_enabled === true) {
    //         // 开关刚打开，列表里已有的挂载信息是后端按旧状态算的，重新拉一次
    //         fileHandler();
    //     } else {
    //         setMountInfo(null);
    //     }
    // }, [mount_enabled]);
    // useEffect(() => {
    //     init()
    // }, [file_page]);


    function routerClick() {
        setSelectList([])
        setClickList([])
        // 点击面包屑 = 用户主动进入某目录（含当前所在目录）。
        // 分页模式下：
        //  1) 即使当前已滚动到底（page_num 被置为 -1），也应重置回第一页重新加载，
        //     否则点击“当前所在层级”的面包屑时会命中 fileHandler 里 `else if(page_num<0) return`，
        //     导致列表永远不刷新（表现为“点击最后一个没反应”）。
        //  2) 同时把文件列表滚动条拉回顶部，让用户视野回到列表最上方。
        // 滚动容器是分页列表根节点 <div id="listing">（见 FileListLoad_file_folder_for_local_by_page）。
        if (user_base_info.user_data.file_list_pagination_mode === FileListPaginationModeEmum.pagination) {
            const listing = document.getElementById("listing");
            if (listing) listing.scrollTop = 0;
            set_file_page({page_size: file_page.page_size, page_num: 1})
        }
    }

    // 文件列表内 Ctrl+A 只全选文件，不让浏览器把面包屑、标题、菜单等界面文字一起选中
    useEffect(() => {
        const on_keydown = (e: KeyboardEvent) => {
            if (!(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== "a") return;
            // 输入框、文本域、可编辑区域内保持浏览器原生全选
            const target = e.target as HTMLElement | null;
            if (target && (target.isContentEditable
                || ["INPUT", "TEXTAREA"].includes(target.tagName))) return;
            // 焦点可能落在 body 上，这时按页面里有没有文件列表判断
            if (!document.querySelector(".file-list-main")) return;
            e.preventDefault();
            // 清掉可能残留的浏览器文本选区，只保留文件选中态
            window.getSelection()?.removeAllRanges();
            const all = [...(nowFileList.folders ?? []), ...(nowFileList.files ?? [])];
            setSelectList(all.map((_, i) => i));
        };
        document.addEventListener("keydown", on_keydown);
        return () => document.removeEventListener("keydown", on_keydown);
    }, [nowFileList]);

    // 打开全局递归搜索弹窗（点搜索框左侧放大镜触发）。
    // 和回车触发的「当前目录搜索」是两个入口：回车只过滤当前目录已加载的列表，
    // 这里会真的到磁盘上递归查找。
    const open_deep_search = () => {
        // 挂载目录的内容在远端，本机递归搜索扫不到。
        // 但驱动能服务端搜索的（如百度网盘）仍然可用，可用的模式由挂载信息给出
        const mount_info = getDefaultStore().get($stroe.current_mount);
        if (mount_info && !mount_info.deep_search_types?.length) return;
        const base_path = getRouterAfter('file', getRouterPath());
        // 选中的文件直接把路径交给后端，由后端决定搜哪些目录
        const allFiles = [...(nowFileList.folders ?? []), ...(nowFileList.files ?? [])];
        const select_files = selectList
            .map(i => allFiles[i])
            .filter(Boolean)
            .map(item => webPathJoin(base_path, item.name));
        set_prompt_card({
            open: true,
            title: t("深搜"),
            context_div: <FileDeepSearch base_path={base_path}
                                        select_files={select_files}
                                        search_types={mount_info?.deep_search_types}/>,
        });
    };

    // 搜索
    const searchHanle = async () => {
        if (blankSearchMode || blank_search_mode_for_temp) {
            // 空白搜索模式：调用后端接口进行搜索过滤
            setSelectList([])
            setClickList([])
            if (!search || !search.trim()) {
                setNowFileList({files: [], folders: []});
                return;
            }
            const path = getRouterAfter('file', getRouterPath());
            const rsp = await fileHttp.post("file_get_page", {
                param_path: path,
                page_num: 1,
                page_size: 10000,
                search: search.trim(),
            });
            if (rsp.code !== RCode.Success) return;
            const data: GetFilePojo = rsp.data;
            file_sort(data, user_base_info.user_data.dir_show_type, user_base_info.user_data.comprehensive_sort);
            file_after(data);
            setNowFileList(data);
            pre_search = data;
            return;
        }
        if (!pre_search) {
            return;
        }
        setSelectList([])
        setClickList([])
        const files = [];
        const folders = [];
        for (const file of pre_search.files ?? []) {
            if (file.name.includes(search)) {
                files.push(file);
            }
        }
        for (const folder of pre_search.folders ?? []) {
            if (folder.name.includes(search)) {
                folders.push(folder);
            }
        }
        setNowFileList({files, folders});
    }


    const clickBlank = (event) => {
        if (event.target === event.currentTarget) {
            setSelectList([])
            setClickList([])
        }
    }


    const routeBreadcrumbsEnter = (path) => {
        setSelectList([])
        setClickList([])
        setNowFileList({files: [], folders: []});
        // 不在此手动重置分页：分页由 fileHandler 里的 pre_file_path 目录切换检测统一重置为第一页，
        // 避免 navigate(改 location) 与 set_file_page(改 file_page) 分别触发两次加载请求
        if (isAbsolutePath(path)) {
            path = path.replace(get_user_now_pwd(user_base_info.user_data),"")
            navigate(path)
        } else {
            navigate(path_join(getRouterPath(), path))
        }
    }

    // ===== 右侧 AI 面板拖拽（往左拖变宽，与 Studio 行为一致）=====
    const handleChatDrag = React.useCallback(throttle((event: PointerEvent) => {
        const el = chatDividerRef.current;
        if (!el || !el.parentElement) return;
        const size = parseFloat(getComputedStyle(el).fontSize);
        const parentRect = el.parentElement.getBoundingClientRect();
        // 面板宽度 = 容器右边界到鼠标的距离
        const width_px = parentRect.right - event.clientX;
        // 宽度由用户决定，只保证在容器范围内（不小于 0，不超过容器宽度）
        const clamped = Math.min(Math.max(width_px, 0), parentRect.width);
        set_chat_width(parseFloat((clamped / size).toFixed(2)));
    }, 32), []);

    const handleChatPointerUp = () => {
        set_chat_drag(false);
        document.removeEventListener("pointermove", handleChatDrag);
    };

    const handleChatPointerDown = (e: React.PointerEvent) => {
        e.preventDefault();
        set_chat_drag(true);
        // 用 document 监听：拖动时鼠标可能移出分隔线窄条
        document.addEventListener("pointermove", handleChatDrag);
        document.addEventListener("pointerup", handleChatPointerUp, { once: true });
    };

    // FileList.tsx
    const handleMobileMenu = () => {
        const selected = selectList[selectList.length - 1]; // 取最后一个选中的

        if (selected !== undefined) {
            // 有选中文件，触发文件右键菜单
            const allFiles = [...(nowFileList.folders ?? []), ...(nowFileList.files ?? [])];
            const item = allFiles[selected];
            if (item) {
                // 找到选中文件对应的 DOM 元素位置
                const els = document.querySelectorAll('.item');
                const el = els[selected];
                const rect = el ? el.getBoundingClientRect() : { left: window.innerWidth / 2, bottom: 100 };

                const fakeEvent = {
                    preventDefault: () => {},
                    stopPropagation: () => {},
                    clientX: rect.left + 10,
                    clientY: rect.bottom ?? 100,
                };
                // 复用 FileItem 里的 handleContextMenu 逻辑
                const pojo = new FileMenuData();
                pojo.path = webPathJoin(getRouterPath(), item.name);
                pojo.filename = item.name;
                pojo.x = fakeEvent.clientX;
                pojo.y = fakeEvent.clientY;
                pojo.type = item.type === FileTypeEnum.folder ? FileTypeEnum.folder : getFileFormat(item.name);
                pojo.size = item.origin_size;
                setShowPrompt({ show: true, type: PromptEnum.FileMenu, overlay: false, data: pojo });
            }
        } else {
            // 没有选中文件，触发空白区域右键菜单（复用 handleContextMenu）
            const fakeEvent = {
                preventDefault: () => {},
                stopPropagation: () => {},
                clientX: window.innerWidth / 2,
                clientY: window.innerHeight / 2,
            };
            handleContextMenu(fakeEvent);
        }
    };

    // 文件列表主体（面包屑 + 挂载提示 + 列表），左右分栏时位于左侧
    const file_main = (
        <div className={"file-list-main"}>
            <RouteBreadcrumbs baseRoute={"file"} clickFun={routerClick}
                              input_path_enter={routeBreadcrumbsEnter}></RouteBreadcrumbs>
            {/* 当前目录在挂载下：顶部提示挂载信息（凭据备注 - 驱动/账号 - 挂载备注），方便辨认数据来源 */}
            {mount_info && (
                <div className="mount-tip-bar" style={{borderLeftColor: mount_info.color}}>
                    <span className="material-icons" style={{color: mount_info.color}}>cloud</span>
                    <span>{[
                        {
                            v:  mount_info.driver,
                            t:t("驱动")
                        },
                        {
                            v:mount_info.credential_note,
                            t:t("凭据")
                        },
                        {
                            v:mount_info.account_note,
                            t:t("账号")
                        }].filter(v=>Boolean(v.v)).map(v=>`${v.v}(${v.t})`).join(" - ")}</span>
                    {mount_info.readonly && <span className="mount-readonly-tag">{t("只读")}</span>}
                </div>
            )}
            {
                user_base_info.user_data.file_list_pagination_mode === FileListPaginationModeEmum.pagination ?
                    <FileListLoad_file_folder_for_local_by_page handleContextMenu={handleContextMenu} clickBlank={clickBlank} list={nowFileList.files}/>
                    :
                    <FileListLoad_file_folder_for_local handleContextMenu={handleContextMenu} file_list={nowFileList.files}
                                                        folder_list={nowFileList.folders} clickBlank={clickBlank}/>
            }
        </div>
    );

    return (
        <React.Fragment>
            <HeaderPortal>
                                {/* 移动端：整个搜索框隐藏，只留一个放大镜按钮，点击打开深度搜索。
                                    与右侧 AI/右键/FileMenu 的按钮形态保持一致 */}
                                <div className="mobile-deep-search-btn">
                                    <ActionButton icon={"search"} title={t("搜索")}
                                                  onClick={open_deep_search}/>
                                </div>
                                <InputTextIcon handleEnterPress={searchHanle} placeholder={t("搜索当前目录")}
                                                                  icon={"search"} value={""}
                                                                  mobile_hidden
                                                                  handleIconClick={open_deep_search}
                                                                  handleInputChange={(v) => {
                                                                      setSearch(v)
                                                                  }} max_width={"25em"}/>
            </HeaderPortal>
            <HeaderPortal position={"right"}>
                                <div className="mobile-context-btn">
                                    <ActionButton icon={"more_horiz"} title={t("右键")} onClick={handleMobileMenu}/>
                                </div>
                                <FileMenu/>
            </HeaderPortal>
            {/* 左右分栏：左侧文件目录 + 右侧 AI 聊天面板（面板关闭时左侧独占） */}
            <div className={"file-list-split" + (chat_open ? " file-list-split--chat" : "")}>
                {file_main}
                {chat_open && (
                    <React.Fragment>
                        <div className={"studio__divider studio__divider--chat"} ref={chatDividerRef}
                             onPointerDown={handleChatPointerDown}/>
                        <div className={"studio-chat-panel"} style={{width: `${chat_width}em`}}>
                            <React.Suspense fallback={null}>
                                <ChatPanel
                                    inline_header={true}
                                    sync_url={false}
                                    file_cwd_path={get_abs_path_in_file_page()}
                                    session_id={chat_session_id ?? read_chat_session(get_abs_path_in_file_page())}
                                    on_session_change={(id) => {
                                        set_chat_session_id(id);
                                        write_chat_session(get_abs_path_in_file_page(), id);
                                    }}
                                />
                            </React.Suspense>
                        </div>
                    </React.Fragment>
                )}
            </div>
            {chat_drag &&
                <div
                    className="shell__overlay" onPointerUp={handleChatPointerUp}
                />
            }
            {workflow_show && <WorkFlow/>}
            {workflow_realtime_show.open && <WorkFlowRealTime/>}
        </React.Fragment>
    )
}
