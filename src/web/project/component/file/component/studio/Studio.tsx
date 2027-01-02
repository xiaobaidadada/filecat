import React, {useCallback, useEffect, useReducer, useRef, useState} from "react";
import {$stroe} from "../../../../util/store";
import { useAtom, getDefaultStore } from 'jotai'; 
import {ActionButton} from "../../../../../meta/component/Button";
import Header from "../../../../../meta/component/Header";
import {FolderTree} from "./Tree/FolderTree";
import {
    dir_key,
    empty_tree_state,
    is_under as is_under_path,
    move_path,
    tree_reducer,
    trim_slash
} from "./Tree/tree_state";
import {fileHttp} from "../../../../util/config";
import {get_last_name, getRouterAfter, getRouterPrePath, remove_router_tail} from "../../../../util/WebPath";
import {dir_list_between, trimStart, with_tail_slash} from "../../../../../../common/ListUtil";
import {RCode} from "../../../../../../common/Result.pojo";
import {FileTree, FileTypeEnum} from "../../../../../../common/file.pojo";
import {editor_data, use_auth_check} from "../../../../util/store.util";
// import {getEditModelType} from "../../../../../../common/StringUtil";
import {NotyFail, NotySuccess, NotyWaring} from "../../../../util/noty";
import {saveTxtReq} from "../../../../../../common/req/file.req";
import * as lodash from "lodash";
import {ableExtBeautify, FileMenuData, getFileFormat} from "../../../../../../common/FileMenuType";
import {PromptEnum} from "../../../prompts/Prompt";
import {useTranslation} from "react-i18next";
import { MAX_SIZE_TXT } from "../../../../../../common/ValueUtil";
import {useLocation, useNavigate, useSearchParams} from "react-router-dom";
import {UserAuth, DirListShowTypeEmum} from "../../../../../../common/req/user.req";
import {routerConfig} from "../../../../../../common/RouterConfig";
import {use_file_capabilities, use_ai_forward, useUpdateUrlParams, file_sort} from "../../FileUtil";
import {
    get_view_state,
    set_view_state,
    clear_all_view_state,
    set_last_open_file,
    ViewStateKind,
    ViewState,
    set_store_nav_content, get_read_store_data
} from "../../../../util/view_state";
import {path_basename, path_dirname, path_join} from "../../../../../../common/path_util";
import {UserBaseInfo} from "../../../../../../common/req/user.req";
import {file_deep_search_item} from "../../../../../../common/req/file.req";
import {FileDeepSearch} from "../../../prompts/FileDeepSearch";
// import Ace from "../Ace";


const Ace = React.lazy(() => import("../Ace"));
const MdEditor = React.lazy(() => import("../md_editor/MdEditor"));
const MdOutline = React.lazy(() => import("../md_editor/MdOutline"));
import type {MdEditorPaneApi, MdEditorPaneProps} from "../md_editor/MdEditor";
import type {OutlineItem} from "../md_editor/MdOutline";
import {decode_uri_str} from "../../../../../../common/StringUtil";
// 通用聊天面板：这里以「内嵌模式」放到右侧，Header 由面板自己渲染
const ChatPanel = React.lazy(() => import("../../../aichat/page/ChatPanel"));
// 内嵌画板编辑器（.draw / .excalidraw）
const ExcalidrawInline = React.lazy(() => import("../ExcalidrawInline"));
// 内嵌思维导图编辑器（.mind）
const MindMapInline = React.lazy(() => import("../MindMapInline"));
// 内嵌电子书阅读器（epub/mobi/azw3/fb2/cbz）
const EbookInline = React.lazy(() => import("../ebook/EbookInline"));
// 内嵌图片查看器
const ImageInline = React.lazy(() => import("../image/ImageInline"));
// 内嵌时间轴编辑器（.timeline）
const TimelineInline = React.lazy(() => import("../timeline/TimelineInline"));
// 内嵌表格编辑器（.xlsx）
const XlsxPane = React.lazy(() => import("../office/XlsxPane"));
const DocxPane = React.lazy(() => import("../office/DocxPane"));
const CsvPane = React.lazy(() => import("../csv_editor/CsvPane"));
const PptxPane = React.lazy(() => import("../office/PptxPane"));

/** 是否用 md 编辑器（所见即所得）打开：只认 .md 后缀，其余一律走 Ace 文本编辑 */
function is_markdown_file(name: string): boolean {
    return getFileFormat(name) === FileTypeEnum.md;
}

/** 是否用画板编辑器打开：.draw / .excalidraw（getFileFormat 已把 .draw 归一为 excalidraw） */
function is_draw_file(name: string): boolean {
    return getFileFormat(name) === FileTypeEnum.excalidraw;
}

/** 是否是思维导图文件：.mind 后缀 */
function is_mind_file(name: string): boolean {
    return getFileFormat(name) === FileTypeEnum.mind;
}

/** 是否是时间轴文件：.timeline 后缀 */
function is_timeline_file(name: string): boolean {
    return getFileFormat(name) === FileTypeEnum.timeline;
}

/** 是否是表格文件：.xlsx 后缀 */
function is_excel_file(name: string): boolean {
    return getFileFormat(name) === FileTypeEnum.excel;
}

/** 是否是 Word 文件：.docx / .docm 后缀 */
function is_docx_file(name: string): boolean {
    return getFileFormat(name) === FileTypeEnum.docx;
}

/** 是否是 CSV 表格文件：.csv 后缀 */
function is_csv_file(name: string): boolean {
    return getFileFormat(name) === FileTypeEnum.csv;
}

/** 是否是演示文稿：.pptx 后缀 */
function is_pptx_file(name: string): boolean {
    return getFileFormat(name) === FileTypeEnum.pptx;
}

/** 是否是电子书：epub / mobi / azw3 / fb2 / cbz 等 */
function is_ebook_file(name: string): boolean {
    return getFileFormat(name) === FileTypeEnum.ebook;
}

/** 是否是图片：交给图片查看器显示 */
function is_image_file(name: string): boolean {
    return getFileFormat(name) === FileTypeEnum.image;
}

/** 左侧面板显示的内容 */
type NavContent = "folder" | "outline";


export default function Studio(props) {
    // const [studio, set_studio] = useAtom($stroe.studio);
    const [pre_path, set_pre_path] = useState("")
    // const [editorValue, setEditorValue] = useState("");
    const [update, set_update] = useState<boolean>(false);
    // const [edit_model, set_edit_model] = useState("text");
    const [edit_filename, set_edit_filename] = useState({path: "", name: ""});
    // 树状态：根列表 + 展开集合 + 已加载子项，全部由 reducer 维护，路径即身份
    const [tree, dispatch_tree] = useReducer(tree_reducer, empty_tree_state);
    // 拖动经过的目录，用于高亮放置目标
    const [drag_over, set_drag_over] = useState("");
    // 上一次单独按下 Shift 的时间，用于识别双击
    const shift_time_ref = useRef(0);
    // 正在拖动的节点路径
    const drag_source_ref = useRef("");
    const [edit_file_path, set_edit_file_path] = useState("");
    // 供 cache_view_state 在异步回调里读取最新值，避免闭包拿到旧路径
    const edit_file_path_ref = useRef("");
    const edit_filename_ref = useRef<{path: string, name: string}>({path: "", name: ""});
    const [confirm, set_confirm] = useAtom($stroe.confirm);
    const [have_update, set_have_update] = useState(false);
    const [shellShow, setShellShow] = useAtom($stroe.fileShellShow);
    const [file_shell_hidden, set_file_shell_hidden] = useAtom($stroe.file_shell_hidden);
    /** 终端能力统一判断：网盘挂载没有 shell，内网穿透挂载需开转发 */
    const file_cap = use_file_capabilities();
    const studioDividerRef = useRef(null);
    const studio_nav_ref = useRef(null);
    const [drag, setShellDrag] = useState(false);
    /** 左侧文件树面板宽度（em），用户拖动后记住 */
    const [nav_width, set_nav_width] = useAtom($stroe.studio_nav_width);
    const [showPrompt, setShowPrompt] = useAtom($stroe.showPrompt);
    const [prompt_card, set_prompt_card] = useAtom($stroe.prompt_card);
    const {t} = useTranslation();
    const navigate = useNavigate();

    // 当前文件是否用 md 编辑器打开
    const is_md = is_markdown_file(edit_filename.name);
    // 当前文件是否用画板编辑器打开（.draw / .excalidraw）
    const is_draw = is_draw_file(edit_filename.name);
    // 当前文件是否是思维导图（.mind）
    const is_mind = is_mind_file(edit_filename.name);
    // 当前文件是否是时间轴（.timeline）
    const is_timeline = is_timeline_file(edit_filename.name);
    // 当前文件是否是表格（.xlsx）
    const is_excel = is_excel_file(edit_filename.name);
    // 当前文件是否是 Word（.docx / .docm）
    const is_docx = is_docx_file(edit_filename.name);
    // 当前文件是否是 CSV 表格（.csv）
    const is_csv = is_csv_file(edit_filename.name);
    // 当前文件是否是演示文稿（.pptx）
    const is_pptx = is_pptx_file(edit_filename.name);
    // 当前文件是否是电子书（epub/mobi/azw3/fb2/cbz）
    const is_ebook = is_ebook_file(edit_filename.name);
    // 当前文件是否是图片
    const is_image = is_image_file(edit_filename.name);
    // md 编辑器交给外层的编辑能力（保存、模式切换、导出、大纲跳转）
    const md_api = useRef<MdEditorPaneApi | null>(null);
    // 文本编辑器句柄（保存按钮 / Ctrl+S）
    const ace_api = useRef<{ save: (silent?: boolean) => Promise<void>; get_view_state?: () => ViewState | undefined } | null>(null);
    // 画板编辑器句柄（保存按钮）
    const excalidraw_api = useRef<any>(null);
    // 思维导图编辑器句柄（保存按钮）
    const mind_api = useRef<any>(null);
    // 时间轴编辑器句柄（保存按钮）
    const timeline_api = useRef<any>(null);
    // 表格编辑器句柄（保存按钮）
    const excel_api = useRef<{ save: (ok_text: string) => Promise<boolean> } | null>(null);
    // Word 编辑器句柄（保存按钮）
    const docx_api = useRef<{ save: (ok_text: string) => Promise<boolean> } | null>(null);
    // CSV 编辑器句柄（保存按钮）
    const csv_api = useRef<{ save: (ok_text: string) => Promise<boolean> } | null>(null);
    // 演示文稿编辑器句柄（保存按钮）
    const pptx_api = useRef<{ save: (ok_text: string) => Promise<boolean> } | null>(null);
    // 表格视图状态句柄（切文件时缓存 sheet 与滚动位置）
    const excel_view_api = useRef<{ get_view_state?: () => ViewState | undefined } | null>(null);
    // md 编辑器上报的大纲数据与当前高亮项
    const [outline_items, set_outline_items] = useState<OutlineItem[]>([]);
    const [outline_active, set_outline_active] = useState(-1);

    /** 把当前编辑器的浏览状态写进缓存，供下次打开同一文件时还原。
     *  切文件前调用；各编辑器自己决定是否有可保存的状态。 */
    const cache_view_state = useCallback(() => {
        const path = edit_file_path_ref.current;
        const name = edit_filename_ref.current.name;
        if (!path) {
            return;
        }
        let kind: ViewStateKind = "ace";
        if (is_markdown_file(name)) {
            kind = "md";
        } else if (is_draw_file(name)) {
            kind = "draw";
        } else if (is_mind_file(name)) {
            kind = "mind";
        } else if (is_timeline_file(name)) {
            kind = "timeline";
        } else if (is_excel_file(name)) {
            kind = "excel";
        }
        const handle: { get_view_state?: () => ViewState | undefined } | null =
            kind === "ace" ? ace_api.current
                : kind === "draw" ? excalidraw_api.current
                    : kind === "mind" ? mind_api.current
                        : kind === "timeline" ? timeline_api.current
                            : kind === "md" ? (md_api.current
                                ? {get_view_state: () => ({scroll: md_api.current?.get_scroll() ?? 0})}
                                : null)
                                : kind === "excel" ? excel_view_api.current
                                    : null;
        const state = handle?.get_view_state?.();
        if (state) {
            set_view_state(kind, path, state);
        }
    }, []);
    // 左侧面板内容：目录 / 大纲（大纲只对 md 文件可用）
    const [nav_content, set_nav_content] = useState<NavContent>("folder");
    const set_nav_content_all= (v?:string) => {
        set_nav_content(v)
        set_store_nav_content(v)
    }
    // 只切当前视图，不写存储：用于"切文件时回到目录"这类临时重置，
    // 否则会把用户手动选的大纲也存成目录，刷新后还原不回来
    const set_nav_content_temp= (v?:string) => {
        set_nav_content(v)
    }
    // 左侧面板开关。切到非 md 文件时自动回到目录视图
    // 移动端侧栏是抽屉形式，默认收起（省出编辑区宽度）；PC 端是固定分栏，默认展开
    const [show_nav, set_show_nav] = useState(() => window.innerWidth > 736);

    // 窗口跨越移动端断点时重置面板状态：移动端默认收起，PC 端默认展开。
    // 否则在移动端收起抽屉后把窗口拉宽，PC 端就会看到一块被收起的空白分栏。
    useEffect(() => {
        const on_resize = () => set_show_nav(window.innerWidth > 736);
        window.addEventListener("resize", on_resize);
        return () => window.removeEventListener("resize", on_resize);
    }, []);

    // ===== 右侧 AI 聊天面板 =====
    // 是否展开右侧聊天面板：状态同步到 url 参数 chat_open，刷新/切换文件后仍保持。
    // 聊天面板绑定「当前 Studio 工作目录」，打开时按工作目录定位会话（找不到就新建），并把会话 id 记到 $stroe。
    const updateParams = useUpdateUrlParams();
    const [searchParams] = useSearchParams();
    const chat_open = searchParams.get("chat_open") === "1";
    const set_chat_open = (open: boolean) => updateParams("chat_open", open ? "1" : null);
    // 右侧面板宽度（em），默认占右侧可用空间约 40%，实际宽度由用户拖拽决定
    // 宽度持久化通过 $stroe.studio_chat_width（atomWithStorage → localStorage）
    const [chat_width, set_chat_width] = useAtom($stroe.studio_chat_width);
    const chatDividerRef = useRef(null);
    const [chat_drag, set_chat_drag] = useState(false);
    /** 已定位好的会话 id（由 ChatPanel 定位后回调写入，用于按目录记录会话） */
    const [chat_session_id, set_chat_session_id] = useState<string | undefined>(undefined);
    /** 工作目录 → 会话 id 映射，持久化在 $stroe（切回同一目录仍是同一个会话） */
    const [ai_chat_session_by_cwd, set_ai_chat_session_by_cwd] = useAtom($stroe.ai_chat_session_by_cwd);
    /** 读取该工作目录上次的会话 id（仅作为初始提示，仍以工作目录匹配结果为准） */
    const read_chat_session = (cwd: string): string | undefined => $stroe.get_ai_chat_session(ai_chat_session_by_cwd, cwd);
    /** 记录该工作目录当前会话 id */
    const write_chat_session = (cwd: string, sessionId: string) =>
        set_ai_chat_session_by_cwd({...ai_chat_session_by_cwd, [cwd]: sessionId});


    const location = useLocation();
    // studio 路由形如 /studio_page/%2Ffile%2Fdir%2F，路径整体被 URI 编码，解码后要剥掉 /file 前缀
    const target_folder_path = (() => {
        const prefix = `${routerConfig.studio_page}/`;
        const rest = location.pathname.startsWith(prefix)
            ? location.pathname.slice(prefix.length)
            : "";
        const p = getRouterAfter('file', decode_uri_str(rest));
        // 根目录返回空串，不能是 "/"：子项路径是 `${folder_path}${name}`，
        // 带前导斜杠会拼出 /api/file//name，后端按绝对路径找不到文件
        if (!p) {
            return "";
        }
        return with_tail_slash(p);
    })();
    const folder_path = (() => {
        // 顶层目录时 path_dirname 会返回 "."，得当成空串，路径前缀才是干净的
        const dir = path_dirname(target_folder_path);
        return dir === "." ? "" : with_tail_slash(dir);
    })();



    /** 权限校验：AI 聊天页与右侧面板使用同一权限 */
    const {check_user_auth} = use_auth_check();
    const [user_base_info] = useAtom($stroe.user_base_info);
    // 无 AI 聊天页权限时，自动清掉 url 参数并关闭面板（含直接访问带该参数的链接）。
    // 必须等 user_base_info 加载完成再判断，否则首屏会把已授权用户的参数误删。
    const chat_open_auth = check_user_auth(UserAuth.ai_agent_page);
    useEffect(() => {
        if (!user_base_info?.user_data) return;
        if (chat_open && !chat_open_auth) {
            updateParams("chat_open", null);
        }
    }, [chat_open, chat_open_auth, user_base_info]);

    /** Studio 当前工作目录：URL 上的目录路径（已解码），供右侧 AI 聊天面板按目录定位会话 */
    const chat_cwd = path_join(UserBaseInfo.get_now_dir(user_base_info), folder_path);
    // AI 聊天跟着当前目录走：目录落在开了转发的挂载里时，请求由对端处理（判断在后端）
    use_ai_forward(chat_cwd);

    function shellClick() {
        if (file_shell_hidden === true || file_shell_hidden === false) {
            set_file_shell_hidden(!file_shell_hidden);
            return;
        }
        if (!shellShow.show) {
            setShellShow({
                show: true,
                path: folder_path
            })
            set_file_shell_hidden(false);
        } else {
            setShellShow({
                show: false,
                path: ''
            })
        }
    }

    /**
     * 按当前文件排序设置给 Studio 目录内容排序。
     *
     * Studio 的树只分文件夹和文件两组，这里复用文件列表同一套 file_sort 规则。
     */
    const sort_items = (list: FileTree[]): FileTree[] => {
        const folder_list: FileTree[] = [];
        const file_list: FileTree[] = [];
        for (const item of list) {
            if (item.type === "folder") {
                folder_list.push(item);
            } else if (item.type === "file") {
                file_list.push(item);
            }
        }
        const sort_type = user_base_info?.user_data?.dir_show_type ?? DirListShowTypeEmum.defualt;
        const sort_rules = user_base_info?.user_data?.comprehensive_sort;
        file_sort({folders: folder_list as any, files: file_list as any}, sort_type, sort_rules);
        return [...folder_list, ...file_list];
    }

    const get_item = async (path?:string,root_dir?:string) => {
        const p = path ?? folder_path;
        const rsp = await fileHttp.post('studio/get/item', {path: p});
        if (rsp.code === RCode.Success) {
            const list = sort_items(rsp.data.list);
            dispatch_tree({type: "root", list, root_dir});
            if (root_dir) {
                // 根节点展开时的子项从 loaded 取，同步写一份，进来直接展开第一层
                dispatch_tree({type: "children", path: path, list});
                dispatch_tree({type: "expand", path: path, open: true});
            }
        }
    }

    /** 重新拉取某个目录；与 studio 根目录相同时刷新根列表 */
    const reload_dir = async (dir: string) => {
        const is_root = trim_slash(dir) === trim_slash(folder_path);
        const rsp = await fileHttp.post('studio/get/item', {path: is_root ? folder_path : dir});
        if (rsp.code !== RCode.Success) return;
        const list = sort_items(rsp.data.list);
        if (is_root) {
            dispatch_tree({type: "root", list});
        } else {
            dispatch_tree({type: "children", path: dir, list});
        }
    }

    /** 重命名后的路径纠正：树、编辑器数据源、URL 三处路径状态一起搬 */
    const handle_renamed = (old_path: string, new_path: string) => {
        const old_base = trim_slash(old_path);
        const new_base = trim_slash(new_path);
        const parent_dir = old_base.slice(0, old_base.lastIndexOf("/") + 1);

        // 编辑器打开的文件在改名范围内
        if (edit_file_path && is_under_path(edit_file_path, old_base)) {
            const next = move_path(edit_file_path, old_base, new_base);
            set_edit_file_path(next);
            set_edit_filename({path: next, name: get_last_name(next)});
            edit_file_path_ref.current = next;
            edit_filename_ref.current = {path: next, name: get_last_name(next)};
            set_last_open_file(next);
        }
        // studio 当前所在目录在改名范围内，跳到新地址
        const cur_dir = trim_slash(remove_router_tail(folder_path));
        if (cur_dir && is_under_path(cur_dir, old_base)) {
            const next_dir = move_path(cur_dir, old_base, new_base);
            navigate(`${routerConfig.studio_page}/${encodeURIComponent(`/file/${next_dir}`)}`, {replace: true});
            return;
        }
        // 树的展开集合与已加载缓存按前缀整体搬移，不需要重建整棵树
        dispatch_tree({type: "move", old_base, new_base});
        // 父目录列表里子项的 name 是旧的，重新拉一次
        reload_dir(parent_dir);
    }

    /** 拖动节点到目标目录 */
    const handle_drop = async (target_dir: string) => {
        const source = drag_source_ref.current;
        drag_source_ref.current = "";
        set_drag_over("");
        if (!source) return;
        const source_bare = trim_slash(source);
        if (source_bare === trim_slash(target_dir)) return;
        // 目录不能拖进自己或自己的子目录
        if (is_under_path(trim_slash(target_dir), source_bare)) return;
        const source_parent = source_bare.slice(0, source_bare.lastIndexOf("/") + 1);
        if (source_parent === target_dir) return;

        const rsq = await fileHttp.post("cut", {files: [source_bare], to: target_dir});
        if (rsq.code !== RCode.Success) return;

        const new_base = `${target_dir}${get_last_name(source_bare)}`;
        dispatch_tree({
            type: "move",
            old_base: source_bare,
            new_base: source.endsWith("/") ? new_base + "/" : new_base
        });
        if (edit_file_path && is_under_path(edit_file_path, source_bare)) {
            const next = move_path(edit_file_path, source_bare, new_base);
            set_edit_file_path(next);
            set_edit_filename({path: next, name: get_last_name(next)});
            edit_file_path_ref.current = next;
            edit_filename_ref.current = {path: next, name: get_last_name(next)};
            set_last_open_file(next);
        }
        // 源目录与目标目录的子项都要重新拉
        await Promise.all([reload_dir(source_parent), reload_dir(target_dir)]);
    }
    useEffect(() => {
        // setEditorValue("");
        // @ts-ignore
        // set_edit_filename({});
        set_have_update(false);
        // 换目录后编辑器里的旧文件不再属于当前目录，连同全局文本缓存一起清掉，
        // 否则新打开的 Ace 会先渲染出上一个文件的内容
        set_edit_filename({path: "", name: ""});
        set_edit_file_path("");
        editor_data.set_value_temp("");
        // if (!studio.folder_path) {
        //     return;
        // }
        // 换目录后旧的展开记录与已加载子项不再适用
        dispatch_tree({type: "reset"});
        get_item(target_folder_path,path_basename(target_folder_path));
        set_pre_path(folder_path);
        // 刷新页面后自动重新打开上次的文件（仅当它属于当前目录）
        auto_open_last_file();
    }, [location]);

    const cancel = () => {
        // 退出 Studio 前记下当前文件的浏览状态，再把本次会话的缓存全清掉
        cache_view_state();
        clear_all_view_state();
        // set_studio({});
        setShellShow({
            show: false,
            path: ''
        })
        set_file_shell_hidden(undefined);
        navigate(-1);
    }
    const load_file = async (name, pre_path) => {
        // 记录当前文件的浏览状态（滚动位置、光标、缩放等），切回来时还原
        cache_view_state();
        // const model = getEditModelType(name) ?? "text";
        // set_edit_model(model);
        // editor_data 是全局缓存，换文件期间先清空，避免请求返回前 Ace 拿到上一个文件的内容
        editor_data.set_value_temp("");
        // 表格 / CSV 由各自的 Pane 按 url 读文件，这里不能当文本预读
        if (!is_excel_file(name) && !is_csv_file(name)) {
            const rsq = await fileHttp.get(`${encodeURIComponent(pre_path)}`)
            // setEditorValue(rsq.data);
            editor_data.set_value_temp(rsq.data);
        }
        set_edit_filename({path: pre_path, name});
        set_edit_file_path(pre_path);
        edit_file_path_ref.current = pre_path;
        edit_filename_ref.current = {path: pre_path, name};
        // 记住当前打开的文件，studio 页面刷新后据此自动重新打开
        set_last_open_file(pre_path);
        // 换成别的文件时左侧面板回到目录视图：大纲是上一个 md 文件的，留着会对不上
        // 只改当前视图，不写存储，避免把用户选的"大纲"覆盖成"目录"
        set_nav_content_temp("folder");
        set_have_update(false);
    }

    /**
     * 刷新页面后自动打开上次编辑的文件。
     *
     * 只在文件属于当前 URL 目录时才打开：用户可能从别的目录进入 studio，
     * 此时把另一个目录的文件塞进编辑器会让人莫名其妙。
     * 用 ref 防重复，避免 location 变化时反复请求同一个文件。
     */
    const auto_open_file_ref = useRef("");
    const auto_open_last_file = () => {
        const viewer_data = get_read_store_data();
        const last = viewer_data.last_file;
        if (!last) {
            return;
        }
        // 只恢复当前目录下的文件
        if (!last.startsWith(folder_path)) {
            auto_open_file_ref.current = "";
            return;
        }
        if (auto_open_file_ref.current === last) {
            return;
        }
        auto_open_file_ref.current = last;
        // 文件可能已被删除/改名，读失败时清掉记录，避免每次刷新都报错
        load_file(get_last_name(last), last).then(() => {
            // load_file 内部会把左侧面板重置成目录视图，这里在它之后再恢复上次的选择，
            // 否则会被覆盖掉。只切 state 不写存储，避免刷新时又把用户的选择冲掉。
            const latest = get_read_store_data();
            if (latest.nav_content) {
                set_nav_content(latest.nav_content);
            }
        }).catch(() => {
            auto_open_file_ref.current = "";
            set_last_open_file("");
            set_edit_filename({path: "", name: ""});
            set_edit_file_path("");
        });
    }


    const open_file = (pojo: FileTree,pre_path)=>{
        if(pojo.size > MAX_SIZE_TXT) {
            set_confirm({
                open: true, handle: () => {
                    load_file(pojo.name, pre_path);
                    set_confirm({open: false, handle: null});
                    set_have_update(false);
                }, title: "超过20MB了还要打开吗?"
            });
        } else {
             load_file(pojo.name, pre_path);
        }
    }
    /** 点击文件：有未保存修改时先确认 */
    const open_item = (pojo: FileTree, pre_path: string) => {
        if (have_update) {
            set_confirm({
                open: true, handle: () => {
                    set_confirm({open: false, handle: null});
                    set_have_update(false);
                    open_file(pojo, pre_path);
                }, title: "确定不保存就切换吗?"
            });
            return;
        }
        open_file(pojo, pre_path);
    }

    /** 切换目录展开状态：展开前若子项没加载过就拉一次 */
    const toggle_dir = async (pojo: FileTree, pre_path: string) => {
        const key = dir_key(pre_path);
        const opening = !tree.expanded[key];
        dispatch_tree({type: "expand", path: pre_path, open: opening});
        if (opening && !tree.loaded[key]) {
            const rsp = await fileHttp.post('studio/get/item', {path: `${pre_path}`});
            if (rsp.code === RCode.Success) {
                dispatch_tree({type: "children", path: pre_path, list: sort_items(rsp.data.list)});
            }
        }
    }

    /**
     * 展开左侧文件树到指定目录。
     *
     * expand_paths 里存的是以 / 结尾的目录完整路径，
     * 所以要把从 studio 根到目标的每一级祖先都放进去，树才能逐层展开。
     */
    const expand_to = (dir: string) => {
        const list = dir_list_between(dir, folder_path);
        for (const p of list) {
            dispatch_tree({type: "expand", path: p, open: true});
        }
    };

    /**
     * 在左侧目录树里展开并定位到当前打开的文件。
     * 与 expand_to 的区别：逐层加载子项（树是懒加载的），
     * 否则目录展开后没有 children 数据显示不出来。
     */
    const reveal_in_tree = async () => {
        if (!edit_file_path) {
            return;
        }
        // 左侧面板若在大纲视图（md 文件），先切回目录
        set_nav_content_temp("folder");
        set_show_nav(true);
        // edit_file_path 是文件自身的路径，要取它所在的目录（去掉文件名）
        const dir = getRouterPrePath(edit_file_path);
        const list = dir_list_between(dir, folder_path);
        for (const p of list) {
            // 逐层展开：某一层取不到也继续往下，避免中途报错整体失败
            try {
                dispatch_tree({type: "expand", path: p, open: true});
                const rsp = await fileHttp.post('studio/get/item', {path: p});
                if (rsp.code === RCode.Success) {
                    dispatch_tree({type: "children", path: p, list: sort_items(rsp.data.list)});
                }
            } catch (e) {
                console.error(e);
            }
        }
        // 渲染完成后把高亮行滚进视野
        requestAnimationFrame(() => {
            const active = document.querySelector('.studio-nav .studio-item-title--active');
            active?.scrollIntoView({block: "center"});
        });
    };

    /**
     * 打开深度搜索弹窗。
     *
     * 与文件列表里的同一个组件，但传 on_open 让它只显示「查看」按钮，
     * 点查看在本页把文件加载进 Studio，而不是跳去文件列表。
     */
    const open_deep_search = () => {
        // 已经打开就不重复打开，避免连按 Shift 把搜索框内容重置
        if (prompt_card.open) return;
        // 挂载目录的内容在远端，本机递归搜索扫不到；
        // 但驱动能服务端搜索的（如百度网盘）仍可用，可用模式由挂载信息给出
        const mount_info = getDefaultStore().get($stroe.current_mount);
        if (mount_info && !mount_info.deep_search_types?.length) return;
        const open_in_studio = (item: file_deep_search_item) => {
            set_prompt_card({open: false});
            // 搜索结果的 path 形如 /test/a.js，去掉开头的 / 才是 studio 里的相对路径
            const rel = trimStart(item.path);
            // 目录：切到该目录
            if (item.is_dir) {
                navigate(`${routerConfig.studio_page}/${encodeURIComponent(`/file/${remove_router_tail(rel)}`)}`);
                return;
            }
            const do_open = () => {
                // 展开文件所在的各级目录，树才能把这个文件显示出来并高亮
                expand_to(remove_router_tail(rel));
                load_file(item.name, rel);
            };
            if (have_update) {
                set_confirm({
                    open: true, handle: () => {
                        set_confirm({open: false, handle: null});
                        set_have_update(false);
                        do_open();
                    }, title: t("确定不保存就切换吗?")
                });
                return;
            }
            do_open();
        };
        set_prompt_card({
            open: true,
            title: t("深搜"),
            context_div: <FileDeepSearch base_path={folder_path}
                                          search_types={mount_info?.deep_search_types}
                                          on_open={open_in_studio}/>,
        });
    };

    function file_save() {
        ace_api.current?.save();
    }
    const handleKeyDown = (event) => {
        // macOS 用 Cmd（metaKey），Windows / Linux 用 Ctrl
        if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
            event.preventDefault();
            // md / 画板 / 思维导图 / 时间轴 各自有专属编辑器，
            // 它们内部已经处理了 Ctrl+S，这里只负责其余文件，避免误调 Ace 的取值而报错。
            if (is_md || is_draw || is_mind || is_timeline) {
                return;
            }
            // 表格 / Word / PPT 的保存句柄由各 Pane 通过 bind_save 交出，
            // 编辑器自己不吃 Ctrl+S，在这里统一分发
            if (is_excel) {
                excel_api.current?.save(t("保存成功"));
                return;
            }
            if (is_docx) {
                docx_api.current?.save(t("保存成功"));
                return;
            }
            if (is_pptx) {
                pptx_api.current?.save(t("保存成功"));
                return;
            }
            if (is_csv) {
                csv_api.current?.save(t("保存成功"));
                return;
            }
            if (have_update) {
                file_save();
            }
            return;
        }
        // 双击 Shift 打开深度搜索：两次独立按下间隔小于阈值才算
        // 输入框里连按 Shift 是常规操作（切大小写），不拦截；
        // Ace 的输入容器也是 textarea，但它只用来接管按键，Shift 在这里没有实际作用，需要放行
        if (event.key === 'Shift' && !event.repeat) {
            const target = event.target as HTMLElement;
            const tag = target?.tagName;
            const in_ace = Boolean(target?.classList?.contains('ace_text-input'));
            if (!in_ace && (tag === 'INPUT' || tag === 'TEXTAREA' || target?.isContentEditable)) {
                return;
            }
            const now = Date.now();
            if (now - shift_time_ref.current < 400) {
                shift_time_ref.current = 0;
                open_deep_search();
            } else {
                shift_time_ref.current = now;
            }
        }
    };
    useEffect(() => {
        document.addEventListener('keydown', handleKeyDown);

        return () => {
            document.removeEventListener('keydown', handleKeyDown);
        };
    }, [have_update, is_md, is_draw, is_mind, is_timeline, is_excel, is_docx, is_pptx, is_csv, prompt_card.open]);
    const handleDrag = useCallback(lodash.throttle((event) => {

        const size = parseFloat(getComputedStyle(studio_nav_ref.current).fontSize);
        const left = window.innerWidth / size - 4;
        const userPos = event.clientX / size;
        // @ts-ignore
        const right = 2.25 + studioDividerRef.current.offsetWidth / size;
        if (userPos <= left && userPos >= right) {
            set_nav_width(parseFloat(userPos.toFixed(2)));
        }
    }, 32), [])
    const handlePointerDown = () => {
        // 按下
        setShellDrag(true)
        studio_nav_ref.current.addEventListener("pointermove", handleDrag);
    };
    const handlePointerup = () => {
        // 抬起
        setShellDrag(false)
        studio_nav_ref.current.removeEventListener("pointermove", handleDrag);

    };

    // ===== 右侧聊天面板拖拽（与左侧相反方向：往左拖变宽） =====
    const handleChatDrag = useCallback(lodash.throttle((event: PointerEvent) => {
        const el = chatDividerRef.current as HTMLElement;
        if (!el) return;
        const size = parseFloat(getComputedStyle(el).fontSize);
        // 面板宽度 = 容器右边界到鼠标的距离
        const right = el.parentElement.getBoundingClientRect().right;
        const width_px = right - event.clientX;
        // 宽度由用户决定，只保证在容器范围内（不小于 0，不超过容器宽度）
        const clamped = Math.min(Math.max(width_px, 0), el.parentElement.getBoundingClientRect().width);
        set_chat_width(parseFloat((clamped / size).toFixed(2)));
    }, 32), []);

    const handleChatPointerDown = (e: React.PointerEvent) => {
        e.preventDefault();
        set_chat_drag(true);
        // 用 document 监听：拖动时鼠标可能移出分隔线窄条
        document.addEventListener("pointermove", handleChatDrag);
        document.addEventListener("pointerup", handleChatPointerUp, { once: true });
    };

    const handleChatPointerUp = () => {
        set_chat_drag(false);
        document.removeEventListener("pointermove", handleChatDrag);
    };


    const items_folder = [{r: t("创建文件"), v: "创建文件"},{r: t("创建目录"), v: "创建目录"},{r: t("重命名"), v: "重命名"},{r: t("删除"), v: "删除"}];
    const items_file = [{r: t("重命名"), v: "重命名"}, {r: t("删除"), v: "删除"}];

    /** 右键菜单里的「创建/删除」完成后同步树：v 为 true 表示刷新当前目录，false 表示无需处理 */
    const now_toggle_expansion = (item: FileTree, path: string, v?: boolean) => {
        if (!v) return;
        if (item.type === FileTypeEnum.folder) {
            reload_dir(path);
        } else {
            reload_dir(path_dirname(path));
            // get_item(path_dirname(path));
        }
    }

    /** 拖起源节点：只记路径，真正搬移在 drop 时做 */
    const handle_drag_start = (event, item: FileTree, path: string) => {
        drag_source_ref.current = path;
        event.dataTransfer.effectAllowed = "move";
        event.dataTransfer.setData("text/plain", path);
    }

    const handle_dragover_dir = (target_dir: string) => {
        set_drag_over(target_dir);
    }
    const handle_drag_end = () => {
        drag_source_ref.current = "";
        set_drag_over("");
    }

    const handleContextMenu = (event, name, path, isDir, item: FileTree) => {
        event.preventDefault();
        const pojo = new FileMenuData();
        pojo.path = path;
        pojo.filename = name;
        pojo.x = event.clientX;
        pojo.y = event.clientY;
        pojo.items = isDir ? items_folder : items_file;
        pojo.type = isDir ? FileTypeEnum.studio_folder : FileTypeEnum.studio_file;
        const call = (load_folder_path?:string) => {
            now_toggle_expansion(item, load_folder_path??path, true);
        }
        pojo.textClick = (v) => {
            switch (v) {
                case "创建文件":
                    setShowPrompt({show: true, type: PromptEnum.FileNew, overlay: true, data: {dir: path, call}});
                    break;
                case "创建目录":
                    setShowPrompt({show: true,type:PromptEnum.DirNew,overlay: true,data:{dir: path, call}});
                    break;
                case "删除":
                    if (have_update && (edit_filename.path === path || edit_filename.path.includes(path)) ) {
                        // must is not dir
                        const extra_call = ()=>{
                            call();
                            set_have_update(false);
                            set_edit_filename({});
                            // setEditorValue("");
                            editor_data.set_value_temp("");
                        }
                        setShowPrompt({show: true, type: PromptEnum.FilesDelete, overlay: true, data: {path: path, call:extra_call,filename:name}});
                        break;
                    }
                    setShowPrompt({show: true, type: PromptEnum.FilesDelete, overlay: true, data: {path: path,filename:name, call:()=>{
                                if(isDir) {
                                    call(path_dirname(path))
                                }else {
                                    call()
                                }
                            }}});
                    break;
                case "重命名":
                    setShowPrompt({show: true,type:PromptEnum.FileRename,overlay: true,data:{path:path,dir:getRouterPrePath(path),call:(old_path,new_path)=>{handle_renamed(old_path,new_path)},filename:name}});
                    break;
                default:
                    break;
            }
        }
        setShowPrompt({show: true, type: PromptEnum.FileMenu, overlay: false, data: pojo});
    };

    function formatCode (){
        editor_data.get_editor()?.['formatCode']()
    }

    /** 左侧面板是否显示大纲（仅 md 文件、且切到大纲视图时）。
     *  不再依赖 show_nav：面板收起时只是被隐藏（display:none），
     *  组件仍保持挂载，避免收起/展开时 FolderTree 与 MdOutline 相互替换导致树状态丢失。 */
    const outline_on = is_md && nav_content === "outline";

    return <div className={"studio studio--file"}>
        <Header ignore_tags={true}
                left_children={[
                    <ActionButton key={1} title={"取消"} icon={"close"} onClick={cancel}/>,
                    <div key={2}>{edit_filename.name}</div>,
                    // 在左侧目录树中展开并定位到当前打开的文件：和文件名并排，没有文件名就不显示
                    edit_filename.name && <ActionButton key={3} title={t("locate_current_file")}
                                                        icon={"visibility"} onClick={reveal_in_tree}/>
                ]}>
            <title>{edit_filename.name}</title>
            {/* 左侧面板开关：任何编辑器下都能收起/展开，md 文件时里面是大纲+目录 */}
            <ActionButton title={"侧边栏"} icon={"list"} onClick={() => set_show_nav(v => !v)}
                          selected={show_nav}/>
            {/* 深度搜索：与文件列表同一个弹窗，但结果只在本页打开 */}
            <ActionButton title={t("深搜")} icon={"manage_search"} onClick={open_deep_search}/>
            {/* md 文件专属能力：与全屏 md 编辑器的 Header 保持一致 */}
            {is_md && [
                <ActionButton key={"mode"} icon={md_api.current?.mode() === "source" ? "edit" : "code"}
                              title={md_api.current?.mode() === "source" ? t("实时编辑模式") : t("源码模式")}
                              onClick={() => md_api.current?.toggle_mode()}/>,
                <ActionButton key={"pdf"} title={t("导出PDF")} icon={"print"}
                              onClick={() => md_api.current?.export_pdf()}/>,
            ]}
            { !is_md && ableExtBeautify(edit_filename.name) && <ActionButton title={"格式化"} icon={"data_object"} onClick={formatCode}/> }
            {file_cap.can_terminal && <ActionButton icon={"terminal"} title={"shell"} onClick={shellClick}/>}
            {/* 右侧 AI 聊天面板开关：打开后按「当前工作目录」定位该目录的 AI 会话。
                需与 AI 聊天页同一权限（UserAuth.ai_agent_page），无权限则不显示该按钮 */}
            {check_user_auth(UserAuth.ai_agent_page) && file_cap.ai_chat_available && (
                <ActionButton title={t("AI 聊天")} icon={"smart_toy"} selected={chat_open}
                              onClick={() => set_chat_open(!chat_open)}/>
            )}
            {/* 保存按钮：统一由 have_update 控制显隐，各编辑器通过 on_dirty 上报脏状态 */}
            {have_update && (
                is_md ? <ActionButton title={t("保存")} icon={"save"} onClick={() => md_api.current?.save()}/>
                : is_draw ? <ActionButton title={t("保存")} icon={"save"} onClick={() => excalidraw_api.current?.save()}/>
                : is_mind ? <ActionButton title={t("保存")} icon={"save"} onClick={() => mind_api.current?.save()}/>
                : is_timeline ? <ActionButton title={t("保存")} icon={"save"} onClick={() => timeline_api.current?.save()}/>
                : is_excel ? <ActionButton title={t("保存")} icon={"save"} onClick={() => excel_api.current?.save(t("保存成功"))}/>
                : is_docx ? <ActionButton title={t("保存")} icon={"save"} onClick={() => docx_api.current?.save(t("保存成功"))}/>
                : is_pptx ? <ActionButton title={t("保存")} icon={"save"} onClick={() => pptx_api.current?.save(t("保存成功"))}/>
                : is_csv ? <ActionButton title={t("保存")} icon={"save"} onClick={() => csv_api.current?.save(t("保存成功"))}/>
                : <ActionButton title={t("保存")} icon={"save"} onClick={file_save}/>
            )}
        </Header>
        <div className={"studio-body"} ref={studio_nav_ref}>
            {/* 左侧面板：用 display 控制显隐，而不是条件渲染。
                条件渲染会在收起时把 FolderTree 整棵树卸载，树节点展开状态（Folder 的局部 state）随之丢失，
                再次展开时所有已打开的目录都会被折叠回去。这里始终挂载、仅隐藏，从而保留展开/加载状态。 */}
            {/* 移动端抽屉遮罩：PC 端由 CSS 隐藏（display:none），只在移动端展开面板时出现，点它收起面板 */}
            <div className={"studio-nav-overlay" + (show_nav ? " studio-nav-overlay--show" : "")}
                 onClick={() => set_show_nav(false)}/>
            <div className={"studio-nav"}
                 style={{display: show_nav ? undefined : "none", width: `${nav_width - 1}em`}}
                 onContextMenu={(event) => {
                     event.preventDefault();
                     const pojo = new FileMenuData();
                     pojo.path = folder_path;
                     pojo.filename = edit_filename.name;
                     pojo.x = event.clientX;
                     pojo.y = event.clientY;
                     pojo.items = items_folder.slice(0, 2);
                     pojo.type = FileTypeEnum.studio_folder;
                     pojo.textClick = (v) => {
                         const call = () => get_item();
                         if (v === "创建文件") {
                             setShowPrompt({show: true, type: PromptEnum.FileNew, overlay: true, data: {dir: folder_path, call}});
                         } else if (v === "创建目录") {
                             setShowPrompt({show: true, type: PromptEnum.DirNew, overlay: true, data: {dir: folder_path, call}});
                         }
                     };
                     setShowPrompt({show: true, type: PromptEnum.FileMenu, overlay: false, data: pojo});
                 }}
            >
                {/* 大纲 / 目录：两个都保持挂载，用 display 切换显隐。
                    若用条件渲染，切到大纲会把 FolderTree 卸载，树的展开/已加载状态全部丢失，
                    再切回目录时所有打开的目录都会折叠回去。 */}
                <div className={"studio-nav-outline"} style={{display: outline_on ? undefined : "none"}}>
                    <MdOutline items={outline_items} active_pos={outline_active}
                               on_click={(item) => md_api.current?.goto_heading(item)}/>
                </div>
                <div className={"studio-nav-folder"} style={{display: outline_on ? "none" : undefined}}
                     onDragOver={(e) => {
                         if (e.target !== e.currentTarget) return;
                         e.preventDefault();
                         e.dataTransfer.dropEffect = "move";
                     }}
                     onDrop={(e) => {
                         if (e.target !== e.currentTarget) return;
                         e.preventDefault();
                         handle_drop(folder_path);
                     }}>
                    <FolderTree pre_path={pre_path} root={tree.root}
                                expanded={tree.expanded} loaded={tree.loaded}
                                active_path={edit_file_path} drag_over={drag_over}
                                onToggle={toggle_dir} onOpen={open_item}
                                onContextMenu={handleContextMenu}
                                onDragStart={handle_drag_start}
                                onDropOnDir={handle_drop}
                                onDragOverDir={handle_dragover_dir}
                                onDragEnd={handle_drag_end}/>
                </div>
                {/* 底部切换：md 文件可以在大纲与目录之间切，其他文件没有大纲，不显示 */}
                {is_md && (
                    <div className={"studio-nav-switch"}>
                        <ActionButton
                            icon={outline_on ? "folder" : "list"}
                            title={outline_on ? t("文件目录") : t("大纲")}
                            onClick={() => set_nav_content_all(outline_on ? "folder" : "outline")}/>
                    </div>
                )}
            </div>
            {show_nav && <div className={"studio__divider"} ref={studioDividerRef} onPointerDown={handlePointerDown}
                 onPointerUp={handlePointerup}/>}
            {drag &&
                <div
                    className="shell__overlay" onPointerUp={handlePointerup}
                />
            }
            {/* md 文件走 md 编辑器（含工具栏、右键菜单、大纲、主题、源码模式），
                .draw/.excalidraw 走内嵌画板，.mind 走思维导图，
                其他文件走 Ace 文本编辑器。
                md 编辑器嵌进来自带 md-editor-context 外壳，因此这里不再包 studio-editor 的内边距。 */}
            {is_md
                ? <div className={"studio-editor studio-editor--md"} key={edit_file_path}>
                    <React.Suspense fallback={null}>
                        <MdEditor pane={{
                            path: edit_file_path,
                            url: fileHttp.getDownloadUrl(edit_file_path),
                            name: edit_filename.name,
                            on_dirty: set_have_update,
                            on_outline: (items, active) => {
                                set_outline_items(items);
                                set_outline_active(active);
                            },
                            register: (api) => {
                                md_api.current = api;
                                // md 内容异步渲染，滚动高度要等布局稳定才够，轮询重试直到落位
                                const saved = get_view_state("md", edit_file_path);
                                if (!saved?.scroll) {
                                    return;
                                }
                                const target = saved.scroll as number;
                                let tries = 0;
                                const tick = () => {
                                    if (++tries > 40) {
                                        return;
                                    }
                                    api.set_scroll(target);
                                    if (api.get_scroll() !== target) {
                                        window.setTimeout(tick, 50);
                                    }
                                };
                                window.setTimeout(tick, 50);
                            },
                        }}/>
                    </React.Suspense>
                </div>
                : is_draw
                ? <div className={"studio-editor studio-editor--draw"} key={edit_file_path}>
                    <React.Suspense fallback={null}>
                        <ExcalidrawInline
                            reset_key={edit_file_path}
                            view_state={get_view_state("draw", edit_file_path)}
                            url={fileHttp.getDownloadUrl(edit_file_path)}
                            save_path={edit_file_path}
                            on_dirty={set_have_update}
                            on_saved={() => set_have_update(false)}
                            register={(handle) => {
                                excalidraw_api.current = handle;
                            }}
                        />
                    </React.Suspense>
                </div>
                : is_mind
                ? <div className={"studio-editor studio-editor--mind"} key={edit_file_path}>
                    <React.Suspense fallback={null}>
                        <MindMapInline
                            reset_key={edit_file_path}
                            view_state={get_view_state("mind", edit_file_path)}
                            url={fileHttp.getDownloadUrl(edit_file_path)}
                            on_dirty={set_have_update}
                            on_saved={() => set_have_update(false)}
                            register={(handle) => {
                                mind_api.current = handle;
                            }}
                            on_save={async (context: string) => {
                                const rsq = await fileHttp.post(`save`, {
                                    path: edit_file_path.split("/").map(encodeURIComponent).join("/"),
                                    context,
                                });
                                return rsq.code === RCode.Success;
                            }}
                        />
                    </React.Suspense>
                </div>
                : is_timeline
                ? <div className={"studio-editor studio-editor--timeline"} key={edit_file_path}>
                    <React.Suspense fallback={null}>
                        <TimelineInline
                            reset_key={edit_file_path}
                            view_state={get_view_state("timeline", edit_file_path)}
                            url={fileHttp.getDownloadUrl(edit_file_path)}
                            on_dirty={set_have_update}
                            register={(handle) => {
                                timeline_api.current = handle;
                            }}
                            on_save={async (context: string) => {
                                const rsq = await fileHttp.post(`save`, {
                                    path: edit_file_path.split("/").map(encodeURIComponent).join("/"),
                                    context,
                                });
                                return rsq.code === RCode.Success;
                            }}
                        />
                    </React.Suspense>
                </div>
                : is_excel
                ? <div className={"studio-editor studio-editor--excel"} key={edit_file_path}>
                    <React.Suspense fallback={null}>
                        <XlsxPane
                            url={fileHttp.getDownloadUrl(edit_file_path)}
                            save_path={edit_file_path}
                            on_dirty={set_have_update}
                            bind_save={(fn) => {
                                excel_api.current = {save: fn};
                            }}
                            bind_view={(handle) => {
                                const saved = get_view_state("excel", edit_file_path);
                                excel_view_api.current = {
                                    get_view_state: () => {
                                        const s = handle.get_state();
                                        return {
                                            sheet: s.sheet,
                                            scroll_x: s.scroll_left,
                                            scroll_y: s.scroll_top,
                                        } as ViewState;
                                    },
                                };
                                if (saved) {
                                    handle.set_state({
                                        sheet: saved.sheet,
                                        scroll_left: saved.scroll_x,
                                        scroll_top: saved.scroll_y,
                                    });
                                }
                            }}
                        />
                    </React.Suspense>
                </div>
                : is_docx
                ? <div className={"studio-editor studio-editor--office"} key={edit_file_path}>
                    <React.Suspense fallback={null}>
                        <DocxPane
                            url={fileHttp.getDownloadUrl(edit_file_path)}
                            save_path={edit_file_path}
                            on_dirty={set_have_update}
                            bind_save={(fn) => {
                                docx_api.current = {save: fn};
                            }}
                        />
                    </React.Suspense>
                </div>
                : is_csv
                ? <div className={"studio-editor studio-editor--csv"} key={edit_file_path}>
                    <React.Suspense fallback={null}>
                        <CsvPane
                            url={fileHttp.getDownloadUrl(edit_file_path)}
                            save_path={edit_file_path}
                            on_dirty={set_have_update}
                            bind_save={(fn) => {
                                csv_api.current = {save: fn};
                            }}
                        />
                    </React.Suspense>
                </div>
                : is_pptx
                ? <div className={"studio-editor studio-editor--office"} key={edit_file_path}>
                    <React.Suspense fallback={null}>
                        <PptxPane
                            url={fileHttp.getDownloadUrl(edit_file_path)}
                            save_path={edit_file_path}
                            on_dirty={set_have_update}
                            bind_save={(fn) => {
                                pptx_api.current = {save: fn};
                            }}
                        />
                    </React.Suspense>
                </div>
                : is_ebook
                ? <div className={"studio-editor studio-editor--ebook"} key={edit_file_path}>
                    <React.Suspense fallback={null}>
                        <EbookInline
                            url={fileHttp.getDownloadUrl(edit_file_path)}
                            name={edit_filename.name}
                            path={path_join(chat_cwd, edit_file_path)}
                        />
                    </React.Suspense>
                </div>
                : is_image
                ? <div className={"studio-editor studio-editor--image"} key={edit_file_path}>
                    <React.Suspense fallback={null}>
                        <ImageInline url={fileHttp.getDownloadUrl(edit_file_path)}/>
                    </React.Suspense>
                </div>
                : <div className={"studio-editor"} key={edit_file_path}>
                    {edit_filename.name && <React.Suspense fallback={null}>
                        <Ace name={edit_filename.name}
                             on_dirty={set_have_update}
                             view_state={get_view_state("ace", edit_file_path)}
                             on_view_state={(state) => set_view_state("ace", edit_file_path, state)}
                             register={(api) => {
                                 ace_api.current = api;
                             }}
                             save={async (silent?: boolean) => {
                                 const data: saveTxtReq = {context: editor_data.get_editor_value(), path: edit_file_path.split("/").map(encodeURIComponent).join("/")};
                                 const rsq = await fileHttp.post(`save`, data);
                                 if (rsq.code !== RCode.Success && !silent) {
                                     NotyFail(t("保存失败"));
                                 }
                                 return rsq.code === RCode.Success;
                             }}/>
                    </React.Suspense>}
                </div>}

            {/* 右侧 AI 聊天面板：与 Studio 内容并排，Header 由面板自己渲染（内嵌模式）。
                工作目录 = Studio URL 上的目录路径（folder_path）；
                面板据此定位会话并把结果回传记录。 */}
            {chat_open && (
                <React.Fragment>
                    <div className={"studio__divider studio__divider--chat"} ref={chatDividerRef}
                         onPointerDown={handleChatPointerDown}/>
                    <div className={"studio-chat-panel"} style={{width: `${chat_width}em`}}>
                        <React.Suspense fallback={null}>
                            <ChatPanel
                                inline_header={true}
                                sync_url={false}
                                file_cwd_path={chat_cwd}
                                session_id={chat_session_id ?? read_chat_session(chat_cwd)}
                                on_session_change={(id) => {
                                    set_chat_session_id(id);
                                    write_chat_session(chat_cwd, id);
                                }}
                            />
                        </React.Suspense>
                    </div>
                </React.Fragment>
            )}
        </div>
    </div>
}
