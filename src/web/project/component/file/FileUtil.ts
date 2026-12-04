import {getByIndexs, getNextByLoop, sort, webPathJoin} from "../../../../common/ListUtil";
import {getRouterAfter, getRouterPath} from "../../util/WebPath";
import {FileItemData, FileTypeEnum, GetFilePojo} from "../../../../common/file.pojo";
import {DirListShowTypeEmum, fileTypes, SysEnum, UserBaseInfo, ComprehensiveSortKey, ComprehensiveSortRule, COMPREHENSIVE_SORT_DEFAULT} from "../../../../common/req/user.req";
import {QuickCmdItem} from "../../../../common/req/setting.req";
import {PromptEnum} from "../prompts/Prompt";
import {$stroe} from "../../util/store";
import {scanFiles} from "../../util/file";
import {useContext, useEffect, useRef, useState} from "react";
import {NotyFail, NotySuccess} from "../../util/noty";
import {debounce, throttle} from "../../../../common/fun.util";
import {copyToClipboard} from "../../util/FunUtil";
import {fileHttp, set_ai_forward, userHttp} from "../../util/config";
import {Http_controller_router} from "../../../../common/req/http_controller_router";
import {GlobalContext} from "../../GlobalProvider";
import {useNavigate, useSearchParams} from "react-router-dom";
import {getFileFormat} from "../../../../common/FileMenuType";
import {browser_file_pojo} from "../../../../common/req/common.pojo";
import {useAtom} from "jotai/index";
import {useTranslation} from "react-i18next";
import {MAX_SIZE_TXT} from "../../../../common/ValueUtil";
import {path_join} from "pty-shell/dist/path_util";
import {isAbsolutePath} from "../../../../common/path_util.js";
import {get_user_now_pwd} from "../../../../common/DataUtil";
import {routerConfig} from "../../../../common/RouterConfig";
import {Http} from "../../util/http";
import {saveTxtReq} from "../../../../common/req/file.req";
import {editor_data} from "../../util/store.util";
import i18n from "i18next";

export {isAbsolutePath, get_user_now_pwd};

export function getFilesByIndexs(nowFileList, selectedFileList: number[]) {
    const list = []
    if(nowFileList.folders) {
        list.push(...nowFileList.folders);
    }
    if(nowFileList.files) {
        list.push(...nowFileList.files);
    }
    return getByIndexs(list, selectedFileList);
}

export function getFileNameByLocation(fileName) {
    return `${getRouterAfter('file', getRouterPath())}${fileName}`;
}

/** 常见工程/配置文件名，综合排序时优先展示 */
const COMMON_FILE_NAMES = new Set([
    "readme.md", "readme.txt", "readme", "license", "license.md", "license.txt",
    "dockerfile", "docker-compose.yml", "docker-compose.yaml", ".dockerignore",
    "package.json", "package-lock.json", "yarn.lock", "pnpm-lock.yaml",
    "makefile", "cmakelists.txt", "go.mod", "go.sum", "cargo.toml", "cargo.lock",
    "pom.xml", "build.gradle", "requirements.txt", "setup.py", "pyproject.toml",
    "tsconfig.json", "webpack.config.js", "vite.config.ts", ".gitignore",
    ".gitattributes", ".editorconfig", ".env", "robots.txt", "composer.json",
]);


/** 常见工程文件的扩展名 */
const COMMON_FILE_EXTS = new Set([".md", ".yml", ".yaml", ".toml", ".lock"]);

/** mtime 可能是字符串或数字，统一转成时间戳 */
function to_time(value?: string | number): number {
    if (value == null) return 0;
    if (typeof value === "number") return value;
    const n = Number(value);
    if (!Number.isNaN(n)) return n;
    const t = Date.parse(value);
    return Number.isNaN(t) ? 0 : t;
}

/** size 可能是带单位的字符串，能转数字就转，转不了按 0 */
function to_size(value?: any): number {
    if (value == null) return 0;
    if (typeof value === "number") return value;
    const n = Number(value);
    return Number.isNaN(n) ? 0 : n;
}

/**
 * 计算综合排序的分组序号，数字越小越靠前。
 *
 * 按 rules 顺序逐条判断，第一个「命中」的规则决定分组；
 * 大小规则本身不筛选文件，只影响组内顺序，因此不参与这里的分组。
 */
function comprehensive_rank(item: FileItemData, rules: ComprehensiveSortRule[]): number {
    const lower = item.name.toLowerCase();
    const dot = lower.lastIndexOf(".");

    // 已启用的分组规则保留原顺序，序号即优先级
    const enabled = rules.filter(v => v.enable && is_group_rule(v.key));
    for (let i = 0; i < enabled.length; i++) {
        if (match_rule(enabled[i].key, item, lower, dot)) return i;
    }
    // 都不命中时排到最后
    return enabled.length;
}

/** 分组类规则：能判断「文件是否属于这一类」；大小、时间规则不算 */
function is_group_rule(key: ComprehensiveSortKey): boolean {
    return key !== ComprehensiveSortKey.size_asc
        && key !== ComprehensiveSortKey.size_desc
        && key !== ComprehensiveSortKey.recent;
}

/** 判断单个文件是否命中某条分组规则 */
function match_rule(key: ComprehensiveSortKey, item: FileItemData, lower: string, dot: number): boolean {
    switch (key) {
        case ComprehensiveSortKey.hidden:
            return item.name.startsWith(".");
        case ComprehensiveSortKey.common:
            return COMMON_FILE_NAMES.has(lower) || (dot > 0 && COMMON_FILE_EXTS.has(lower.slice(dot)));
        case ComprehensiveSortKey.ext:
            // 有后缀就算命中，让同后缀的文件聚在一起
            return dot > 0 && dot < lower.length - 1;
        default:
            return false;
    }
}

/**
 * 按 rules 顺序取第一条生效的大小规则，返回比较方向；没有则返回 0。
 * 方向为 1 表示小的在前，-1 表示大的在前。
 */
function size_direction(rules: ComprehensiveSortRule[]): number {
    for (const rule of rules) {
        if (!rule.enable) continue;
        if (rule.key === ComprehensiveSortKey.size_asc) return 1;
        if (rule.key === ComprehensiveSortKey.size_desc) return -1;
    }
    return 0;
}

/**
 * 取第一条生效的排序信号（大小或时间），排在前面时整份列表不再分组。
 *
 * 返回 "size" 表示先按大小排，"time" 表示先按修改时间排，null 表示不提前。
 */
function first_sort_signal(rules: ComprehensiveSortRule[]): "size" | "time" | null {
    for (const rule of rules) {
        if (!rule.enable) continue;
        // 遇到分组规则说明用户希望先分组，后续排序信号只在组内生效
        if (is_group_rule(rule.key)) return null;
        if (rule.key === ComprehensiveSortKey.size_asc
            || rule.key === ComprehensiveSortKey.size_desc) return "size";
        if (rule.key === ComprehensiveSortKey.recent) return "time";
    }
    return null;
}

/** 时间排序是否启用（启用后组内按修改时间从新到旧） */
function time_enabled(rules: ComprehensiveSortRule[]): boolean {
    return rules.some(v => v.enable && v.key === ComprehensiveSortKey.recent);
}

/** 按名称比较，用本地化规则让中文按拼音、英文按字母 */
function compare_name(a: FileItemData, b: FileItemData): number {
    return a.name.localeCompare(b.name, undefined, {numeric: true, sensitivity: "base"});
}

/** 取后缀，没有后缀返回空串 */
function ext_of(name: string): string {
    const dot = name.lastIndexOf(".");
    return dot > 0 ? name.slice(dot + 1).toLowerCase() : "";
}

/** 比较两个文件的大小，dir 为比较方向 */
function compare_size(a: FileItemData, b: FileItemData, dir: number): number {
    return (to_size(a.size) - to_size(b.size)) * dir;
}

export function file_sort(data: GetFilePojo, type: DirListShowTypeEmum, sort_rules?: ComprehensiveSortRule[]) {
    // 排序一下
    switch (type) {
        case DirListShowTypeEmum.size_max_min:
        case DirListShowTypeEmum.size_min_max:
            // 从大到小排序
        {
            const asc = type === DirListShowTypeEmum.size_min_max;
            sort(data.files, v => v.size, asc);
            sort(data.folders, v => v.size, asc);
        }
            break;
        case DirListShowTypeEmum.time_minx_max:
        case DirListShowTypeEmum.time_max_min: {
            const asc = type === DirListShowTypeEmum.time_minx_max;
            sort(data.files, v => v.mtime, asc);
            sort(data.folders, v => v.mtime, asc);
        }
            break;
        case DirListShowTypeEmum.name:
            sort(data.folders, v => v.name);
            break;
        case DirListShowTypeEmum.comprehensive: {
            const rules = sort_rules ?? COMPREHENSIVE_SORT_DEFAULT;
            // 后缀排序开启时才按后缀二次分组，否则同组内仍按名字
            const ext_enabled = rules.some(v => v.enable && v.key === ComprehensiveSortKey.ext);
            const size_dir = size_direction(rules);
            const by_time = time_enabled(rules);
            // 第一条排序信号排在分组规则之前时，整份列表直接按它排，不再分组
            const signal = first_sort_signal(rules);
            const compare = (a: FileItemData, b: FileItemData) => {
                if (signal === "size") {
                    const by_size = compare_size(a, b, size_dir);
                    if (by_size !== 0) return by_size;
                    return compare_name(a, b);
                }
                if (signal === "time") {
                    const by_time_val = to_time(b.mtime) - to_time(a.mtime);
                    if (by_time_val !== 0) return by_time_val;
                    return compare_name(a, b);
                }
                const diff = comprehensive_rank(a, rules) - comprehensive_rank(b, rules);
                if (diff !== 0) return diff;
                // 分组之后，同一组内先按修改时间从新到旧
                if (by_time) {
                    const by_time_val = to_time(b.mtime) - to_time(a.mtime);
                    if (by_time_val !== 0) return by_time_val;
                }
                // 再按大小规则排序
                if (size_dir !== 0) {
                    const by_size = compare_size(a, b, size_dir);
                    if (by_size !== 0) return by_size;
                }
                if (ext_enabled) {
                    const by_ext = ext_of(a.name).localeCompare(ext_of(b.name));
                    if (by_ext !== 0) return by_ext;
                }
                return compare_name(a, b);
            };
            if (data.files) data.files.sort(compare);
            if (data.folders) data.folders.sort(compare);
        }
            break;
        default:
            break;
    }
}

export function create_quick_cmd_items(quick_cmd: QuickCmdItem[], its: any[]) {
    const index_map = {}
    const left_map = {}
    for (let i = 0; i < quick_cmd.length; i++) {
        const it = quick_cmd[i];
        const ok = {
            r: it.note,
            items: [],
            v: {
                tag: "quick_cmd",
                cmd: it.cmd,
            }
        }
        // 看看是否属于某个子集
        if (it.father_index != null) {
            left_map[it.father_index] = ok
            const v = index_map[it.father_index]
            if (v) {
                v.items.push(ok);
            }
            continue
        }
        its.push(ok);
        if (it.index != null) {
            index_map[it.index] = ok;
            // 有自己的子集
            if (left_map[it.index] != null) {
                ok.items.push(left_map[it.index]);
            }
        }
    }
}

export type file_show_item = {
    name: string
    type?: FileTypeEnum
}

// 获取操作拖动文件上传 的函数方法
export function using_drop_file_upload(inputRef:any,call_fun_type:PromptEnum) {
    const [showPrompt, setShowPrompt] = useAtom($stroe.showPrompt);
    const [uploadFiles, setUploadFiles] = useAtom($stroe.uploadFiles);
    const [user_base_info, setUser_base_info] = useAtom($stroe.user_base_info);

    const drop = async (event) => {
        event.preventDefault();
        event.stopPropagation();
        let dt = event.dataTransfer;
        // console.log(dt)
        let el = event.target;
        // console.log(el,dt)
        if (dt.files.length <= 0) return;
        for (let i = 0; i < 5; i++) {
            if (el !== null && !el.classList.contains("item")) {
                el = el.parentElement;
            }
        }
        // 文件名不会包含绝对路径
        let files:browser_file_pojo[] = await scanFiles(dt,user_base_info?.user_data?.upload_file_ignore_list);
        setUploadFiles(files);
        setShowPrompt({show: true, type: call_fun_type, overlay: false, data: {}});
    }
    const dragover = (event) => {
        event.preventDefault();
    }
    if(inputRef) {
        useEffect(() => {
            const element = inputRef.current;
            const doc = element.ownerDocument;
            doc.addEventListener("dragover", dragover);
            doc.addEventListener("drop", drop);
            return () => {
                doc.removeEventListener("dragover", dragover);
                doc.removeEventListener("drop", drop);
            }
        }, []);
    }

    return {drop, dragover};
}

// 多选文件快捷键
export function using_file_quick_keyboard(file_list, folder_list,inputRef) {
    const [selectList, setSelectList] = useAtom($stroe.selectedFileList);
    const [enterKey, setEnterKey] = useAtom($stroe.enterKey);
    const [isFocused, setIsFocused] = useState(false);

    useEffect(() => {
        const el = inputRef.current;
        if (!el) return;

        const handleMouseEnter = () => setIsFocused(true);
        const handleMouseLeave = () => setIsFocused(false);

        el.addEventListener("mouseenter", handleMouseEnter);
        el.addEventListener("mouseleave", handleMouseLeave);

        return () => {
            el.removeEventListener("mouseenter", handleMouseEnter);
            el.removeEventListener("mouseleave", handleMouseLeave);
        };
    }, []);

    useEffect(() => {
        const handleKeyDown = (event) => {
            if (!isFocused) {
                return;
            }
            // macOS 用 Command(metaKey) 多选，Windows/Linux 用 Ctrl
            if (!(event.ctrlKey || event.metaKey)) {
                if (event.key === 'Escape') {
                    setSelectList([])
                } else if (event.key === 'Shift') {
                    setEnterKey("shift")
                }
                return;
            }
            if (event.key === 'a' || event.key === 'A') {
                const len = file_list?.length ?? 0;
                const len2 = folder_list?.length ?? 0;
                const list = [];
                for (let i = 0; i < len + len2; i++) {
                    list.push(i);
                }
                setSelectList(list)
            } else {
                setEnterKey("ctrl")
            }
        };
        const handleKeyUp = (event) => {
            if (!(event.ctrlKey || event.metaKey)) {
                setEnterKey("");
            }
        };
        // 添加全局键盘事件监听
        window.addEventListener('keydown', handleKeyDown);
        window.addEventListener('keyup', handleKeyUp);
        // 在组件卸载时移除事件监听
        return () => {
            window.removeEventListener('keydown', handleKeyDown);
            window.removeEventListener('keyup', handleKeyUp);
        };
    }, [file_list, folder_list, isFocused]);
}


// 为dvi ref 添加滚动事件 需要在 useEffect 添加（只添加一次，没有删除事件，自己直接把ref删了就行)
export function using_add_div_wheel_event(ref, bottom: () => void,up: () => void) {
    useEffect(()=>{
        let last_position = 0;

        const handleScroll = () => {
            const element = ref.current;
            if (element) {
                if (last_position < element.scrollTop && element.scrollTop + element.clientHeight + 500 >= element.scrollHeight) {
                    // console.log("滚动到达底部");
                    bottom()
                }
                // 检测是否滚动到顶部
                else if (last_position > element.scrollTop && element.scrollTop - 300 <= 0) {
                    // console.log("滚动到达顶部");
                    up()
                }
                last_position = element.scrollTop;
            }
        };
        ref.current.addEventListener("scroll", debounce(handleScroll));

        const handleWheel = (e: WheelEvent) => {
            const element = ref.current;
            if (element) {
                // 阻止默认滚动行为
                // e.preventDefault();
                // 获取一行的高度
                // 你可以根据实际内容设置
                const scrollAmount = 200; // 可以控制滚动速度
                // 根据滚轮滚动的方向来滚动
                if (e.deltaY > 0) {
                    element.scrollTop += scrollAmount; // 向下滚动一行
                } else {
                    element.scrollTop -= scrollAmount; // 向上滚动一行
                }
            }
        };
        // ref.current.addEventListener("wheel", handleWheel, {passive: false});
        return () => {
            ref?.current?.removeEventListener('scroll', handleScroll);
            // ref.current.removeEventListener('wheel', handleWheel);
        };
    },[]) // 只执行一次 组件周期内
}

/**
 * 根据缩放百分比计算列宽和字号
 * @param percent 缩放百分比 (默认传 100，缩小传 60，放大传 130)
 */
export function getZoomStyleByPercent(percent: number) {
    if(percent == null) [
        percent = 100
    ]
    // 1. 安全边界控制，防止比例过小或过大
    // 转化后的 scale 在 100% 时刚好等于 1
    const scale = Math.max(30, Math.min(200, percent)) / 100;

    // 2. 计算列宽：全新基准 280px * 比例系数
    // 当 percent = 100 时，scale = 1，columnWidth = 280
    const columnWidth = 280 * scale;

    // 3. 计算字号：基准 1 * 比例系数
    // 当 percent = 100 时，scale = 1，fontSize = 1
    const fontSize = 1 * scale;

    return {
        columnWidth,
        fontSize: `${fontSize}em` // 或者是 `${fontSize}rem`
    };
}


const columnWidth = 280;

// 让文件页面的文件可以子适应 （控制 width参数)
export function using_file_page_handle_width_auto() {
    const [itemWidth, setItemWidth] = useState($stroe.file_item_width_atom);
    const [nav_style, set_nav_style] = useAtom($stroe.nav_style);
    const [zoomPercent] = useAtom($stroe.zoom_style_by_percent);

    const handleResize = () => {
        const scale = Math.max(30, Math.min(200, zoomPercent??100)) / 100;// 最大缩放 200 最小缩放30
        const scaledColumnWidth = columnWidth * scale;
        // 用实际承载文件列表的容器宽度来算列数：文件页打开右侧 AI 面板后，
        // main 总宽不变、只是被左右分栏切开，所以必须看列表容器本身的宽度。
        const listEl = document.getElementById("listing") || document.querySelector("main");
        let columns = Math.floor(
            (listEl?.offsetWidth ?? 0) / scaledColumnWidth
        );
        if (columns === 0) columns = 1;
        setItemWidth(`calc(${100 / columns}% - 1em)`)
    };

    useEffect(() => {
        handleResize();
        window.addEventListener('resize', handleResize);
        // 宽度变化不止来自窗口缩放：打开/拖动右侧 AI 面板也会改变列表容器宽度，
        // 这时必须重新计算列数，否则文件项会跟着容器按比例变窄而不是重新排列。
        const listEl = document.getElementById("listing") || document.querySelector("main");
        const observer = listEl ? new ResizeObserver(handleResize) : null;
        if (listEl && observer) {
            observer.observe(listEl);
        }
        return () => {
            window.removeEventListener('resize', handleResize);
            observer?.disconnect();
        }
    }, [nav_style, zoomPercent]);
    return itemWidth
}

export function title_workflow_file_success(it){
    if (it.endsWith('.workflow.yml')) {
        NotySuccess(`${it.slice(0, -13)} done!`);
    } else if (it.endsWith('.act')) {
        NotySuccess(`${it.slice(0, -4)} done!`);
    }
}

export function title_workflow_file_fail(it){
    if (it.endsWith('.workflow.yml')) {
        NotyFail(`${it.slice(0, -13)} failed!`);
    } else if (it.endsWith('.act')) {
        NotyFail(`${it.slice(0, -4)} failed!`);
    }
}

const copy = throttle((text) => {
    copyToClipboard(text)
    NotySuccess(i18n.t("复制成功"));
});

export function using_add_md__copy_button(){
    useEffect(() => {
        // 使用事件委托，避免重复绑定问题
        const handleCopyClick = (event: Event) => {
            const target = event.target as HTMLElement;
            if (target.classList.contains('copy-btn')) {
                const code = target.getAttribute('data-code');
                if (code) {
                    copy(code);
                }
            }
        };

        // 添加全局事件监听
        document.addEventListener('click', handleCopyClick);

        // 清理事件绑定
        return () => {
            document.removeEventListener('click', handleCopyClick);
        };
    }, []);
}

export function unsing_switch_grid_view (is_local = false) {
    const [user_base_info, setUser_base_info] = useAtom($stroe.user_base_info);
    const {initUserInfo} = useContext(GlobalContext);

    return async () => {
        const type = getNextByLoop(fileTypes, user_base_info?.user_data?.file_list_show_type ?? '');
        if (is_local) {
            setUser_base_info(prev => ({
                ...prev,
                user_data: {
                    ...prev?.user_data,
                    file_list_show_type: type,
                }
            }));
            return;
        }
        await userHttp.post(Http_controller_router.user_save_private_attr, {type});
        initUserInfo();
    }
}

// 更新 url 的参数 配合 const [searchParams] = useSearchParams() 可以及时得到有没有更新
export function useUpdateUrlParams() {
    const [searchParams, setSearchParams] = useSearchParams();

    return (key: string|string[]|Record<string, string|undefined|null>, value?: string|undefined|null) => {
        const newParams = new URLSearchParams(searchParams);
        if (typeof key === "string") {
            if (value === undefined || value === null) {
                newParams.delete(key);
            } else {
                newParams.set(key, value);
            }
        } else if (Array.isArray(key)) {
            // 批量删除
            for (const k of key) {
                newParams.delete(k);
            }
        } else {
            // 批量设置（值为 undefined/null 表示删除）
            for (const [k, v] of Object.entries(key)) {
                if (v === undefined || v === null) {
                    newParams.delete(k);
                } else {
                    newParams.set(k, v);
                }
            }
        }
        setSearchParams(newParams);
    };
}

// 可以直接预览的文件类型，分享与文件页共用
const preview_file_type_list = ["text",
    FileTypeEnum.md,
    FileTypeEnum.excalidraw,
    FileTypeEnum.mind,
    FileTypeEnum.timeline,
    FileTypeEnum.excel,
    FileTypeEnum.csv,
    FileTypeEnum.docx,
    FileTypeEnum.pptx,
    FileTypeEnum.ebook,
    FileTypeEnum.pdf,
    FileTypeEnum.image,
    FileTypeEnum.media
]
// 判断该文件名是否可预览
export function is_preview_file(name: string) {
    return preview_file_type_list.includes(getFileFormat(name) as string);
}

// 按文件类型推断双击时的打开方式，写入 url 与 url 恢复共用同一套映射
export function get_open_mode_by_type(type: FileTypeEnum | undefined): open_mode | undefined {
    if (type === FileTypeEnum.md) return "md";
    if (type === FileTypeEnum.text || type === FileTypeEnum.workflow_act) return "text";
    if (type === FileTypeEnum.excalidraw ) return "excalidraw";
    // 思维导图直接进 Studio 打开
    if (type === FileTypeEnum.mind) return "mind";
    // 时间轴直接进 Studio 打开
    if (type === FileTypeEnum.timeline) return "timeline";
    // 表格文件有独立编辑器
    if (type === FileTypeEnum.excel) return "excel";
    // CSV 用表格编辑器打开
    if (type === FileTypeEnum.csv) return "csv";
    // Word 文档有独立编辑器
    if (type === FileTypeEnum.docx) return "docx";
    // 演示文稿有独立编辑器
    if (type === FileTypeEnum.pptx) return "pptx";
    // 电子书有独立阅读器
    if (type === FileTypeEnum.ebook) return "ebook";
    if (type === FileTypeEnum.pdf || type === FileTypeEnum.image || type === FileTypeEnum.media) return "preview";
    // 数据库文件进 SQL 查询页
    if (type === FileTypeEnum.database) return "sqlite";
    // .url 文件内容是一个网址，双击就是跳转，不需要任何编辑器
    if (type === FileTypeEnum.url) return "open";
    // 匹配不到任何打开方式，交给调用方提示
    return undefined;
}

// 检测 并执行 能不能预览
export function use_share_preview() {
    const updateParams = useUpdateUrlParams();
    return (name:string)=>{
        if(is_preview_file(name)) {
            updateParams('share_preview_file_name',name)
            return true;
        }
        return false;
    }
}

// 打开文件的方式（写入 url 参数，刷新后据此恢复）
export type open_mode = "text" | "md" | "image_edit" | "log" | "preview" | "excalidraw" | "mind" | "timeline" | "excel" | "csv" | "docx" | "pptx" | "ebook" | "sqlite" | "plain" | "open";

export interface file_open_param {
    name: string;
    mode: open_mode;
    // 日志查看器的编码与换行方式
    log_enc?: string;
    log_wrap?: 'wrap' | 'nowrap';
}

// 更新文件页的打开参数（传 null 清除），使刷新页面能恢复打开的文件与打开方式
export function use_file_open() {
    const updateParams = useUpdateUrlParams();
    return (param: file_open_param | null) => {
        if (!param) {
            updateParams(['preview_file_name', 'preview_mode', 'preview_log_enc', 'preview_log_wrap']);
            return;
        }
        updateParams({
            preview_file_name: param.name,
            preview_mode: param.mode,
            preview_log_enc: param.log_enc,
            preview_log_wrap: param.log_wrap,
        });
    }
}


export function use_click_double(interval: number = 500) {
    const lastClickRef = useRef<{ index: number, time: number } | null>(null);

    // 每次调用记录本次点击；interval 内同一 index 再次点击时执行 onDouble 并返回 true
    const clickDouble = (index: number, onDouble?: () => void): boolean => {
        const now = Date.now();
        const last = lastClickRef.current;

        // 判断双击：同一个 index 且间隔 ≤ interval
        const isDoubleClick = last !== null && last.index === index && now - last.time <= interval;

        // 用 ref 实时写入本次记录，无闭包问题
        lastClickRef.current = { index, time: now };

        if (isDoubleClick) {
            // 双击后清空记录，防止进入新目录后残留误判
            lastClickRef.current = null;
            onDouble?.();
            return true;
        }
        return false;
    };

    return { clickDouble };
}

export function use_click_folder() {
    const navigate = useNavigate();
    const [selectList, setSelectList] = useAtom($stroe.selectedFileList);
    const [clickList, setClickList] = useAtom($stroe.clickFileList);
    const [nowFileList, setNowFileList] = useAtom($stroe.nowFileList);

    return (name:string)=>{
        setSelectList([])
        setClickList([])
        setNowFileList({files: [], folders: []});
        navigate(webPathJoin(getRouterPath(), name))
        // 不在此手动重置分页：分页由 FileList 里的 pre_file_path 目录切换检测统一重置为第一页，
        // 避免 navigate(改 location) 与 set_file_page(改 file_page) 分别触发两次加载请求
    }
}

export const user_click_file = () => {
    // 四个预览
    const [editorSetting, setEditorSetting] = useAtom($stroe.editorSetting);
    const [plain_editor, setPlainEditor] = useAtom($stroe.plain_editor);
    const [file_preview, setFilePreview] = useAtom($stroe.file_preview)
    // const [markdown, set_markdown] = useAtom($stroe.markdown)
    const [md_editor, set_md_editor] = useAtom($stroe.md_editor);

    const [excalidraw_editor, set_excalidraw_editor] = useAtom($stroe.excalidraw_editor);
    const [mind_editor, set_mind_editor] = useAtom($stroe.mind_editor);
    const [timeline_editor, set_timeline_editor] = useAtom($stroe.timeline_editor);
    const [excel_editor, set_excel_editor] = useAtom($stroe.excel_editor);
    const [csv_editor, set_csv_editor] = useAtom($stroe.csv_editor);
    const [docx_editor, set_docx_editor] = useAtom($stroe.docx_editor);
    const [pptx_editor, set_pptx_editor] = useAtom($stroe.pptx_editor);
    const [ebook_reader, set_ebook_reader] = useAtom($stroe.ebook_reader);
    const [image_editor, set_image_editor] = useAtom($stroe.image_editor);
    const [sqlite_query_context, set_sqlite_query_context] = useAtom($stroe.sqlite_query_context);

    const [showPrompt, setShowPrompt] = useAtom($stroe.confirm);
    const [user_base_info, setUser_base_info] = useAtom($stroe.user_base_info);
    const {t} = useTranslation();

    const click_file = async (param: {
        name,
        size?: number,
        ignore_size?: boolean,
        model?: string,
        menu_list?: any[],
        opt_shell?: boolean,
        mtime?: any,
        not_type_tip?: string,
        // 提供自定义的编辑来源 只用于txt文本编辑
        file_path?: string,
        file_url?: string,
        context?: string,
        get_file_fun?: () => Promise<string>,
        save_file_fun?: (text: string) => Promise<void>,
        // 只读打开（如分享模式）：md 编辑器据此隐藏主题切换、不做自动保存
        readonly?: boolean,
        // 强制用指定的编辑器打开，覆盖按扩展名推断的类型
        mode?: open_mode,
        close?: () => any,
        // 大文件确认通过、真正打开后触发（双击入口用它写 url 参数）
        on_opened?: () => any
    }):Promise<boolean> => {
        const ab_dir_path = UserBaseInfo.get_now_dir(user_base_info)

        if (!param.ignore_size && typeof param.size === "number" && param.size > MAX_SIZE_TXT) {
            setShowPrompt({
                open: true,
                title: "提示",
                sub_title: `文件超过20MB了确定要打开吗?`,
                handle: async () => {
                    setShowPrompt({open: false, handle: null});
                    param.ignore_size = true;
                    click_file(param);
                }            })
            return false;
        }
        const {name, context} = param;
        const format = getFileFormat(name);
        const mode = param.mode ?? get_open_mode_by_type(format);
        let dir = getRouterAfter('file', getRouterPath());
        try {
            dir = decodeURIComponent(dir);
        } catch {
        }
        const web_path = `${dir}${name}`;
        const absolute_file_path = param.file_path ?? path_join(ab_dir_path, web_path);
        const file_path_ = param.file_path ?? path_join(ab_dir_path, web_path);
        const url = param.file_url ?? fileHttp.getDownloadUrl(file_path_);
        const type = getFileFormat(name);
        if (mode === "sqlite") {
            set_sqlite_query_context({
                open: true,
                path: absolute_file_path,
                name,
                close: param.close,
            });
            param.on_opened?.();
            return true;
        }
        if (mode === "md") {
            set_md_editor({
                url: url,
                path: web_path,
                name,
                readonly: param.readonly,
                close: param.close,
            });
            param.on_opened?.();
            return true;
        }
        if (mode === "excalidraw") {
            set_excalidraw_editor({url, name, close: param.close});
            param.on_opened?.();
            return true;
        }
        if (mode === "mind") {
            set_mind_editor({url, name, close: param.close});
            param.on_opened?.();
            return true;
        }
        if (mode === "timeline") {
            set_timeline_editor({url, name, close: param.close});
            param.on_opened?.();
            return true;
        }
        if (mode === "excel") {
            set_excel_editor({url, name, close: param.close});
            param.on_opened?.();
            return true;
        }
        if (mode === "csv") {
            set_csv_editor({url, name, close: param.close});
            param.on_opened?.();
            return true;
        }
        if (mode === "docx") {
            set_docx_editor({url, name, close: param.close});
            param.on_opened?.();
            return true;
        }
        if (mode === "pptx") {
            set_pptx_editor({url, name, close: param.close});
            param.on_opened?.();
            return true;
        }
        if (mode === "ebook") {
            set_ebook_reader({url, name, close: param.close});
            param.on_opened?.();
            return true;
        }
        if (mode === "preview") {
            setFilePreview({
                open: true, type, name,
                url: type === FileTypeEnum.image ? fileHttp.add_params(url, {mtime: param.mtime, cache: 1}) : url,
                close: param.close
            });
            param.on_opened?.();
            return true;
        }
        if (mode === "image_edit") {
            set_image_editor({
                path: `${routerConfig.file}/${web_path}`,
                name,
                close: param.close,
            });
            param.on_opened?.();
            return true;
        }
        if (mode === "open") {
            const target_url = (await Http.get(url)).trim();
            if (!target_url) {
                NotyFail(t("不能为空"));
                return false;
            }
            window.open(target_url, '_blank');
            param.on_opened?.();
            return true;
        }
        // 简易文本编辑器：浏览器原生 textarea，移动端输入法兼容性好
        if (mode === "plain") {
            const value = context ? context : await Http.get(url);
            setPlainEditor({
                open: true,
                fileName: name,
                value,
                save: async (context) => {
                    const data: saveTxtReq = {context}
                    const rsq = await fileHttp.post(`save/${file_path_}`, data)
                    if (rsq.code === 0) {
                        editor_data.set_value_temp('')
                    }
                },
                close: param.close
            })
            editor_data.set_value_temp(value)
            param.on_opened?.();
            return true;
        }
        // 文本编辑器：显式指定了 model，或文件类型仅能当纯文本处理
        if (param.model || mode === "text") {
            let value;
            if (context) {
                value = context;
            } else if (param.get_file_fun) {
                value = await param.get_file_fun()
            } else {
                value = await Http.get(url);
            }
            // 特殊格式对待
            let m = param.model;
            if (type === FileTypeEnum.workflow_act) {
                m = "ace/mode/yaml"
            } else if (type === FileTypeEnum.excalidraw || type === FileTypeEnum.mind || type === FileTypeEnum.timeline) {
                m = "ace/mode/json"
            }
            setEditorSetting({
                menu_list: param.menu_list,
                model: m,
                open: true,
                fileName: name,
                save: async (context) => {
                    if (param.save_file_fun) {
                        await param.save_file_fun(context);
                        return;
                    }
                    const data: saveTxtReq = {
                        context
                    }
                    const rsq = await fileHttp.post(`save/${file_path_}`, data)
                    if (rsq.code === 0) {
                        editor_data.set_value_temp('')
                    }
                },
                opt_shell: param.opt_shell,
                close: param.close
            })
            editor_data.set_value_temp(value)
            param.on_opened?.();
            return true;
        }
        NotyFail(param.not_type_tip ?? t("未知类型、请右键点击文件"))
        return false;

    }

    return {click_file};
}


// 前端获取某个文件 在前端当前目录下 在服务器的绝对路径
export function use_get_now_abs_path() {
    const [user_base_info, setUser_base_info] = useAtom($stroe.user_base_info);

    return (filename?: string) => {
        const path = UserBaseInfo.get_now_dir(user_base_info)
        let fp = path_join(path, decodeURIComponent(getRouterAfter('file', getRouterPath())))
        if (user_base_info.sys === SysEnum.win) {
            fp = fp.replaceAll("/", '\\')
        } else if (fp.includes("\\")) {
            fp = fp.replaceAll("\\", '/')
        }
        // 空白处右键没有文件名，此时对应当前目录本身
        return filename ? path_join(fp, filename) : fp
    }
}

/**
 * 文件操作能力判断。
 * 所有「某个按钮该不该显示」的判断统一从这里取，避免各组件各写一套条件。
 *
 * 终端、workflow 这类能力依赖对端存在真实 shell：
 * - 本地目录：随时可用
 * - 内网穿透挂载（tcp_proxy）：只有开了「转发到对端」才可用，此时请求会走穿透隧道
 * - SSH 挂载（sftp）：对端是可登录的主机，直接开一条 ssh shell
 * - 其它网盘挂载：对端没有 shell，一律不可用
 */
export function use_file_capabilities() {
    const [mount] = useAtom($stroe.current_mount);
    const is_mount = Boolean(mount);
    const driver: string = mount?.driver ?? "";
    // 只有开启了转发的内网穿透挂载，请求才会落到对端 FileCat 上
    const remote_exec = is_mount && driver === "tcp_proxy" && Boolean(mount?.forward_to_remote);
    // SSH 挂载：终端直连对端主机的 ssh shell，不经过对端 FileCat
    const ssh_shell = is_mount && driver === "sftp";
    const can_terminal = !is_mount || remote_exec || ssh_shell;
    // Git 需要能落到真实磁盘目录：本地目录挂载可还原源路径，
    // 转发到对端的内网穿透挂载由对端执行，其余网盘没有本地实体
    const git_available = !is_mount || driver === "local" || remote_exec;
    // AI 聊天需要能落到一个真实的服务进程：本地可以，
    // 转发到对端的内网穿透挂载由对端跑，其余网盘没有可执行环境
    const ai_chat_available = !is_mount || remote_exec;
    return {
        /** 当前是否位于挂载目录 */
        is_mount,
        /** 挂载驱动类型；非挂载为空串 */
        driver,
        /** 请求是否在对端执行 */
        remote_exec,
        /** 终端走驱动自己的 ssh shell（SSH 挂载） */
        ssh_shell,
        /** 能否打开终端 */
        can_terminal,
        /** 能否使用 Git 功能 */
        git_available,
        /** 能否使用 AI 聊天 */
        ai_chat_available,
    };
}

/**
 * 让 AI 相关请求跟着当前目录走。
 *
 * 位于「转发到对端」的内网穿透挂载时，AI 的会话、模型、prompt 全部由对端提供：
 * 请求会带上 dir_path 头，后端 ai_forward_middleware 自己判断这个目录落在哪个挂载、
 * 该挂载是否开了转发，前端不需要知道挂载的存在。
 *
 * FileList 传当前目录；Studio 是独立页面，传自己的 folder_path。
 * 不传表示按本机处理。退出时自动还原。
 */
export function use_ai_forward(dir_path?: string) {
    const target = dir_path || null;
    useEffect(() => {
        set_ai_forward(target);
        return () => set_ai_forward(null);
    }, [target]);
}

/**
 * 把本机 URL 路径转换成「对端视角」的相对路径。
 *
 * 开启「转发到对端」时，请求由对端 FileCat 处理，它不认识本机的挂载点，
 * 所以要把 URL 里的挂载点前缀裁掉：
 *   本机 filecat/挂测/filecat-home/test/worflow/
 *   对端 test/worflow/
 * 未开启转发时原样返回。
 */
export function to_remote_dir_path(full_path: string, mount?: any) {
    const remote = mount?.driver === "tcp_proxy" && Boolean(mount?.forward_to_remote);
    const mount_url_path: string = mount?.url_path ?? "";
    if (!remote || !mount_url_path) {
        return full_path;
    }
    // full_path 与 url_path 可能一个编码一个解码，统一解码后再比较前缀
    const decode_safe = (s: string) => {
        try {
            return decodeURIComponent(s);
        } catch {
            return s;
        }
    };
    const prefix = decode_safe(mount_url_path).replace(/\/+$/, "") + "/";
    const decoded_full = decode_safe(full_path);
    if (!decoded_full.startsWith(prefix)) {
        return full_path;
    }
    const rest = decoded_full.slice(prefix.length);
    // 挂载点不是对端根目录时，对端视角要在前面补上它自己的起始目录
    const root_dir = String(mount?.root_dir ?? "").trim().replace(/^\/+|\/+$/g, "");
    if (!root_dir) {
        return rest;
    }
    return rest ? `${root_dir}/${rest}` : `${root_dir}/`;
}

/** 当前 URL 路径的对端视角版本（转发挂载下会去掉挂载点前缀） */
export function use_remote_dir_path() {
    const [mount] = useAtom($stroe.current_mount);
    return to_remote_dir_path(getRouterAfter('file', getRouterPath()), mount);
}
