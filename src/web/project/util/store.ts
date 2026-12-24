// import {atom, RecoilState, useAtom} from 'recoil';
import { atom } from 'jotai';
import {FileTypeEnum, GetFilePojo} from "../../../common/file.pojo";
import {ai_chat_content_align, DirListShowTypeEmum, UserBaseInfo, UserData} from "../../../common/req/user.req";
import {md_editor_setting_pojo, MD_EDITOR_SETTING_DEFAULT} from "../../../common/req/common.pojo";
import {FileMenuData} from "../../../common/FileMenuType";
import {DiskDevicePojo} from "../../../common/req/sys.pojo";
import {http_download_map} from "../../../common/req/net.pojo";
import {PromptEnum} from "../component/prompts/Prompt";
import {atomWithStorage} from "jotai/utils";

// const localStorageEffect = key => ({setSelf, onSet}) => {
//     const savedValue = localStorage.getItem(key);
//     if (savedValue != null) {
//         setSelf(JSON.parse(savedValue));
//     }
//
//     onSet(newValue => {
//         localStorage.setItem(key, JSON.stringify(newValue));
//     });
// };

const getInitialValue = (key: string, defaultValue: any) => {
    try {
        const item = localStorage.getItem(key);
        return item ? JSON.parse(item) : defaultValue;
    } catch {
        return defaultValue;
    }
};

function sync_atomWithStorage<Value>(key:string,default_value:Value){
    return atomWithStorage<Value>(key,getInitialValue(key,default_value));
}

const default_v:any = null

export class ShowPromptData {
    show: boolean;
    type: PromptEnum|string;
    overlay: boolean;
    /** 各弹窗自己的数据，结构随 type 而变 */
    data: any;
}

export class SqliteQueryContext {
    open: boolean = false;
    path: string = "";
    name: string = "";
    close?: () => any;
}

export class GitQueryContext {
    open: boolean = false;
    /** 仓库目录在服务器的绝对路径 */
    path: string = "";
    /** 顶部显示的目录名 */
    name: string = "";
    close?: () => any;
}

export const $stroe = {
    // 当前的所有文件
    nowFileList: atom<GetFilePojo>({
        folders: [
            // {name: "文件夹1"}, {name: "文件夹2"}
        ],
        files: [
            // {name: "文件1", type: FileTypeEnum.text}, {name: "文件2", type: FileTypeEnum.text}
        ]
    }),
    // 当前因为各种原因正在运行的文件
    to_running_files: atom<Set<string>>(new Set<string>()),
    // 文件列表刷新信号：自增即触发列表重新拉取（用于挂载变更后立即刷新目录）
    file_list_refresh: atom<number>(0),
    // 挂载功能总开关状态（Header 上的开关显示用）；null 表示尚未从后端加载
    mount_enabled: atom<boolean | null>(null as boolean | null),
    // 避免每开一个 md 文件就请求一次。初值是内置默认配置，未加载完也能正常渲染
    md_editor_setting: atom<md_editor_setting_pojo>({...MD_EDITOR_SETTING_DEFAULT}),
    // 主题内容被编辑后由编辑器重拉并写回这里
    md_theme_css: atom<string>(""),
    // 当前所在目录所属的挂载信息（null 表示不在挂载目录里）；
    // 列表顶部提示条与工具栏按钮显隐都依赖它，故放在 store 里共享
    current_mount: atom<any>(null as any),
    // 按下的键盘按键
    enterKey: atom<string>(""),
    // 选中的文件 下标
    selectedFileList: atom<number[]>([]),
    // 选中要被复制的文件名列表 不是下标，存后端下发的绝对路径数字代号
    copyedFileList: atom<string[]>([]),
    // 剪切
    cutedFileList: atom<string[]>([]),
    // 临时作为单击和双击判断条件 下标
    clickFileList: atom<number[]>([]),
    // 目前只用于 shell远程文件操作，控制当前目录的进退
    shellNowDir: atom<string[]>([]),

    // 上传队列中的文件
    uploadFiles: atom<any[]>([]),
    // 一次上传一个文件，当前文件的上传进度
    nowProgress: atom<{name: string, value: number, index: number}>({
        name: '',
        value: 1,
        index: 0
    }),
    // 通用 prompt 是否显示
    showPrompt: atom<ShowPromptData|undefined>(new ShowPromptData()),
    // 通用确认
    confirm: atom<{open: boolean, handle?: (() => void) | null, title?: string, sub_title?: string, context_div?: any}>({
        open: false,
        handle: null
    }),
    // 通用卡片
    prompt_card: atom<{open: boolean, context_div?: any, main_context_div?: any, title?: string, cancel?: () => any, confirm?: () => any, /** 自定义底部按钮区，传了就不渲染默认的取消/确认 */ bottom_div?: any}>({
        open: false
    }),
    // 编辑器设置
    editorSetting: atom<{menu_list?: any[], model?: string, open?: boolean, fileName?: string, save?: any, opt_shell?: boolean, can_format?: boolean, close?: () => any,not_auto_save?:boolean}>({
        model: 'text',
        open: false,
        fileName: '',
        save: null,
        can_format: false,
        not_auto_save: false
    }),
    windows_width: atom<{width: number, is_mobile: boolean}>({
        width: typeof window !== 'undefined' ? window.innerWidth : 1200,
        is_mobile: typeof window !== 'undefined' ? window.innerWidth <= 736 : false,
    }),
    // shell是否开启 并传递初始目录
    fileShellShow: atom<{show: boolean, path: string, cmd?: string}>({
        show: false,
        path: '',
        cmd: ""
    }),
    // 只是隐藏不消失
    file_shell_hidden: atom<any | undefined>(default_v),
    // 远程shell是否开启
    remoteShellShow: atom<{show: boolean, path: string}>({
        show: false,
        path: ''
    }),
    // docker 的shell是否开启
    dockerShellShow: atom<{type: string, show: boolean, dockerId: string}>({
        type: "",
        show: false,
        dockerId: ""
    }),
    // systemd 的shell是否开启
    systemd_shell_show: atom<{show: boolean, unit_name: string}>({
        show: false,
        unit_name: ""
    }),
    // 日志 文件
    log_viewer: atom<{show: boolean, path?: string, encoding?: string, wrap?: 'wrap' | 'nowrap', close?: () => any}>({
        show: false
    }),
    // ssh工具连接信息
    // 文件根路径主
    file_root_index: sync_atomWithStorage<number | null>("file_root_index", default_v),
    // root根路径
    file_root_list: sync_atomWithStorage<any[]>("file_root_list", []),
    // 用户基本信息
    user_base_info: sync_atomWithStorage<UserBaseInfo|any>("user_base_info", {
        user_data: new UserData(),
        sysSoftWare: {}
    }),
    // 自定义选项
    custom_fun_opt: sync_atomWithStorage<any>("custom_fun_opt", default_v),
    // 头部菜单状态
    header_min: atom<boolean>(false),
    // 文件预览
    file_preview: atom<{open: boolean, type?: FileTypeEnum, name?: string, url?: string, context?: string, close?: () => any}>({
        open: false
    }),
    // 分享页文件时间排序方式
    share_sort_type: atom<any>(DirListShowTypeEmum.time_max_min),
    // md预览
    markdown: atom<{filename?: string, context?: string, close?: () => any}>({}),
    // md 所见即所得编辑器（Typora 风格），与 markdown 预览分离：双击仍是预览，右键菜单进入编辑
    // url: 读取内容的地址；path: 保存时使用的服务端相对路径；name: 显示的文件名
    md_editor: atom<{url?: string, path?: string, name?: string, readonly?: boolean, close?: () => any}>({}),
    // md 编辑器：编辑模式（wysiwyg 所见即所得 / source 源码），用户偏好，持久化
    md_editor_mode: sync_atomWithStorage<"wysiwyg" | "source">("md_editor_mode", "wysiwyg"),
    // md 编辑器：是否展开大纲，用户偏好，持久化
    md_editor_show_outline: sync_atomWithStorage<boolean>("md_editor_show_outline", false),
    // 最近一次打开的 md 编辑器正文。主题编辑页用它做实时预览的样例内容
    // （调主题需要看到各种元素，只有几行的短文档看不出效果）。
    md_editor_last_context: atom<string>(""),    // sqlite 查询页上下文
    sqlite_query_context: atom<SqliteQueryContext>(new SqliteQueryContext()),
    git_query_context: atom<GitQueryContext>(new GitQueryContext()),
    // 编辑器
    studio: atom<{folder_path?: string, name?: string}>({}),
    // 图片编辑器
    image_editor: atom<{path?: string, name?: string, close?: () => any}>({}),
    // excalidraw编辑器
    excalidraw_editor: atom<{url?: string, name?: string, close?: () => any}>({}),
    // 思维导图编辑器（.mind）
    // code_source：从 md 的 ```smm-mind 代码块打开时，直接携带数据（此时不读 url）
    // on_save_code：代码块来源的保存回调，把编辑后的数据写回代码块
    mind_editor: atom<{
        url?: string,
        name?: string,
        close?: () => any,
        code_source?: string,
        on_save_code?: (data: string) => void,
    }>({}),
    // 时间轴编辑器（.timeline）
    timeline_editor: atom<{
        url?: string,
        name?: string,
        close?: () => any,
    }>({}),
    // 表格编辑器（.xlsx）
    excel_editor: atom<{
        url?: string,
        name?: string,
        close?: () => any,
    }>({}),
    // CSV 表格编辑器
    csv_editor: atom<{
        url?: string,
        name?: string,
        close?: () => any,
    }>({}),
    // Word 文档编辑器（.docx）
    docx_editor: atom<{
        url?: string,
        name?: string,
        close?: () => any,
    }>({}),
    // 演示文稿编辑器（.pptx）
    pptx_editor: atom<{
        url?: string,
        name?: string,
        close?: () => any,
    }>({}),
    // 电子书阅读器（epub/mobi/azw3/fb2/cbz）
    ebook_reader: atom<{
        url?: string,
        name?: string,
        // 文件路径，用于后端保存/读取阅读进度（后端会解析并校验）
        path?: string,
        close?: () => any,
    }>({}),
    // 简易文本编辑器：浏览器原生 textarea，只为移动端等无法顺畅用 Ace 的场景
    plain_editor: atom<{
        open?: boolean,
        fileName?: string,
        value?: string,
        save?: (context: string) => Promise<any>,
        close?: () => any,
    }>({}),
    // 磁盘
    disk: atom<{type?: string, data?: DiskDevicePojo}>({
        type: ""
    }),
    // 导航列表当前插入元素
    nav_index_add_item_by_now_list: atom<any>(default_v),
    // workflow
    workflow_show: atom<boolean>(false),
    workflow_realtime_show: atom<{open: boolean, filename?: string}>({open: false}),
    // nav 效果
    nav_style: sync_atomWithStorage<{mobile_open?: boolean, pc_collapsed?: boolean}>("nav_style", {
        mobile_open: false,
        pc_collapsed: false,
    }),
    // router jump 跳转资源
    router_jump: atom<{page_self_router_api_data?: any, http_download_map_path?: string}>({}),
    // 文件夹信息
    folder_info_list_data: atom<number[]>([0, 0]),
    // 用于分页的信息
    file_page: atom<{page_size: number, page_num: number}>({
        page_size: 200,
        page_num: 1
    }),
    // workflow展示
    work_flow_show: atom<boolean>(false),
    // 文件单元的长度
    file_item_width_atom: atom<number>(0),
    // 文件列表缩放
    zoom_style_by_percent: atom<number>(100),
    // ai 聊天记录内容缩放百分比
    ai_chat_zoom: atom<number>(100),
    // ai 聊天内容区最大宽度（em）
    ai_chat_content_max_width: atom<number>(48),
    // ai 聊天内容区对齐方式
    ai_chat_content_align: atom<ai_chat_content_align>("center"),
    // Ace 编辑器字号（px）
    ace_font_size: atom<number>(14),
    // ai 会话列表
    ai_session_collapsed: sync_atomWithStorage<boolean>("ai_session_collapsed", false),
    // ai 后台进程面板
    ai_bg_expanded: sync_atomWithStorage<boolean>("ai_bg_expanded", false),
    // 空白搜索模式
    blank_search_mode: sync_atomWithStorage<boolean>("blank_search_mode", false),
    blank_search_mode_for_temp: atom<boolean>(false),
    // AI 聊天请求类型选择
    ai_request_type: sync_atomWithStorage<string>("ai_request_type", 'completions'),
    // AI 聊天输入框高度（行数 em）
    ai_chat_input_height: sync_atomWithStorage<number>("ai_chat_input_height", 5),

    // 工具箱 Ace 编辑器高度（em），用户拖动后记住
    toolbox_ace_height: sync_atomWithStorage<number>("toolbox_ace_height", 32),
    // Studio 右侧 AI 聊天面板宽度（em）
    studio_chat_width: sync_atomWithStorage<number>("studio_chat_width", 33),
    // Studio 左侧文件树面板宽度（em），用户拖动后记住
    studio_nav_width: sync_atomWithStorage<number>("studio_nav_width", 16),
    // 目录 → 该目录下当前使用的 AI 会话 id。
    // 文件列表 / Studio 内嵌聊天面板都用它记忆「切回某个目录时用哪个会话」，
    // 存的是映射表（key 为目录路径），与单纯记单个会话不是一个语义。
    ai_chat_session_by_cwd: sync_atomWithStorage<Record<string, string>>("ai_chat_session_by_cwd", {}),
    // 最近一次使用的 AI 会话 id：从其它主页面切回 AI 页时优先恢复它
    ai_last_session_id: sync_atomWithStorage<string>("ai_last_session_id", ""),
    // 读取/写入该映射表的通用工具，避免各处重复实现存取逻辑
    get_ai_chat_session: (map: Record<string, string> | undefined, cwd: string): string | undefined =>
        map?.[cwd] || undefined,
};
