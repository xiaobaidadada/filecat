import React, {useContext, useEffect, useMemo, useRef, useState} from 'react';
import {ActionButton} from "../../../meta/component/Button";
import {PromptEnum} from "../prompts/Prompt";
import {FileMenuData, FileMenuDirType} from "../../../../common/FileMenuType";
import {FileTypeEnum} from "../../../../common/file.pojo";
import {useTranslation} from "react-i18next";
import { useAtom } from 'jotai';
import {$stroe} from "../../util/store";
import {useLocation, useNavigate, useSearchParams} from "react-router-dom";
import {use_auth_check} from "../../util/store.util";
import {GlobalContext} from "../../GlobalProvider";
import {getRouterAfter, getRouterPath} from "../../util/WebPath";
import {NotyFail, NotySuccess, NotyWaring} from "../../util/noty";
import {
    create_quick_cmd_items,
    getFileNameByLocation,
    get_abs_path_by_location,
    getFilesByIndexs,
    unsing_switch_grid_view,
    user_click_file,
    use_file_capabilities, useUpdateUrlParams
} from "./FileUtil";
import {fileHttp, gitHttp, userHttp} from "../../util/config";
import {getNextByLoop, webPathJoin} from "../../../../common/ListUtil";
import {Http_controller_router} from "../../../../common/req/http_controller_router";
import {ws} from "../../util/ws";
import {CmdType, WsData} from "../../../../common/frame/WsData";
import {SysPojo} from "../../../../common/req/sys.pojo";
import {
    DirListShowTypeEmum,
    FileListPaginationModeEmum,
    FileListShowTypeEnum,
    fileTypes, user_file_time_show_type,
    UserAuth
} from "../../../../common/req/user.req";
import {removeLastDir} from "../../../project/util/ListUitl";
import {TextLine} from "../../../meta/component/Dashboard";
import {TextTip} from "../../../meta/component/Card";
import {routerConfig} from "../../../../common/RouterConfig";
import {get_select_style} from "../../util/FunUtil";

let dir_info = {} as any;

export function FileMenu() {
    const {t} = useTranslation();
    let location = useLocation();

    const navigate = useNavigate();
    const {check_user_auth} = use_auth_check();

    const [nowFileList, setNowFileList] = useAtom($stroe.nowFileList);
    // const [fileType, setFileType] = useAtom($stroe.fileShowType);
    const [uploadFiles, setUploadFiles] = useAtom($stroe.uploadFiles);
    const [showPrompt, setShowPrompt] = useAtom($stroe.showPrompt);
    const [selectedFile, setSelectedFile] = useAtom($stroe.selectedFileList);
    const [copyedFileList, setCopyedFileList] = useAtom($stroe.copyedFileList);
    const [cutedFileList, setCutedFileList] = useAtom($stroe.cutedFileList);
    const [selectList, setSelectList] = useAtom($stroe.selectedFileList);
    const [clickList, setClickList] = useAtom($stroe.clickFileList);
    const [shellShow, setShellShow] = useAtom($stroe.fileShellShow);
    /** 文件操作能力：终端等依赖对端 shell 的按钮统一在这里判断 */
    const file_cap = use_file_capabilities();
    // const [windows_width, set_windows_width] = useAtom($stroe.windows_width);

    const [file_paths, setFile_paths] = useAtom($stroe.file_root_list);
    const [file_root_path, setFile_root_path] = useAtom($stroe.file_root_index);
    const [itemWidth, setItemWidth] = useState(undefined);
    const [search, setSearch] = useState("");
    const [workflow_show, set_workflow_show] = useAtom($stroe.workflow_show);
    const [workflow_realtime_show, set_workflow_realtime_show] = useAtom($stroe.workflow_realtime_show);
    const [workflow_show_click, set_workflow_show_click] = useAtom($stroe.work_flow_show);

    const {initUserInfo} = useContext(GlobalContext);
    const [user_base_info, setUser_base_info] = useAtom($stroe.user_base_info);
    const {click_file} = user_click_file();
    const [prompt_card, set_prompt_card] = useAtom($stroe.prompt_card);
    const file_num = useMemo(() => {
        return nowFileList.files.reduce(
            (count, v) => count + (v.type !== FileTypeEnum.folder ? 1 : 0),
            0
        );
    },[nowFileList])
    const folder_num = useMemo(() => {
        return nowFileList.files.reduce(
            (count, v) => count + (v.type === FileTypeEnum.folder ? 1 : 0),
            0
        ) + (nowFileList.folders?.length ?? 0)
    },[nowFileList])

    useEffect(()=>{
        dir_info = {}
    },[location]);
    useEffect(() => {
        return ()=>{
            setShellShow({
                show: false,
                path: ''
            })
        }
    }, []);

    // ===== 右侧 AI 聊天面板（与 Studio 一致：左边文件目录、右边 AI 聊天）=====
    // 开关按钮在 Header 右侧；面板打开状态同步到 url 参数 chat_open，刷新后仍保持
    const [searchParams] = useSearchParams();
    const updateParams = useUpdateUrlParams();
    const chat_open = searchParams.get("chat_open") === "1";
    const set_chat_open = (open: boolean) => updateParams("chat_open", open ? "1" : null);
    // 无 AI 聊天页权限时，自动清掉 url 参数并关闭面板（含直接访问带该参数的链接）。
    // 必须等 user_base_info 加载完成再判断，否则首屏会把已授权用户的参数误删。
    const chat_open_auth = check_user_auth(UserAuth.ai_agent_page);
    useEffect(() => {
        if (!user_base_info?.user_data) return;
        if (chat_open && !chat_open_auth) {
            updateParams("chat_open", null);
        }
    }, [chat_open, chat_open_auth, user_base_info]);

    function shellClick() {
        if (!shellShow.show) {
            setShellShow({
                show: true,
                path: getRouterAfter('file', getRouterPath())
            })
        } else {
            setShellShow({
                show: false,
                path: ''
            })
        }
    }

    function ok(txt) {
        NotySuccess(txt)
    }


    // 文件复制 移动 剪辑 创建  下载 压缩
    async function copy() {
        const files = getFilesByIndexs(nowFileList, selectedFile);
        const abs_list = files.map((file: any) => get_abs_path_by_location(file.name));
        await fileHttp.post('clipboard/set', {path_list: abs_list, is_cut: false});
        setCopyedFileList(abs_list);
        setCutedFileList([]);
        ok('已复制')
    }

    async function cut() {
        const files = getFilesByIndexs(nowFileList, selectedFile);
        const abs_list = files.map((file: any) => get_abs_path_by_location(file.name));
        await fileHttp.post('clipboard/set', {path_list: abs_list, is_cut: true});
        setCutedFileList(abs_list);
        setCopyedFileList([]);
        ok('已剪切')
    }

    function paste() {
        setShowPrompt({show: true, type: PromptEnum.Confirm, overlay: true, data: {}});
    }

    function dirnew() {
        setShowPrompt({
            show: true,
            type: PromptEnum.DirNew,
            overlay: true,
            data: {dir: getRouterAfter('file', getRouterPath())}
        });
    }

    function filenew() {
        setShowPrompt({
            show: true,
            type: PromptEnum.FileNew,
            overlay: true,
            data: {dir: getRouterAfter('file', getRouterPath())}
        });
    }

    function downloadFile() {
        const files = getFilesByIndexs(nowFileList, selectedFile);
        for (let i = 0; i < files.length; i++) {
            files[i] = getFileNameByLocation(files[i].name)
        }
        const url = fileHttp.getDownloadUrl(files);
        window.open(url);
    }

    function updateFile() {
        setShowPrompt({show: true, type: PromptEnum.FileRename, overlay: true, data: {}});
    }

    function compress() {
        const files = getFilesByIndexs(nowFileList, selectedFile);
        for (let i = 0; i < files.length; i++) {
            const file = files[i];
            files[i] = getFileNameByLocation(file.name)
        }
        if (!files || files.length === 0) {
            NotyFail(t("没有选中"));
            return;
        }
        setShowPrompt({show: true, type: PromptEnum.Compress, overlay: true, data: {files}});
    }


    // 多root目录切换
    const baseSwitch = async (v) => {
        setFile_root_path(v);
        await fileHttp.post("base_switch", {root_index: v})
        await initUserInfo();
        navigate("/file/");
        setSelectList([])
        setClickList([])
    }
    const  switchGridView = unsing_switch_grid_view()

    const uploadFile = () => {
        setShowPrompt({
            show: true, type: PromptEnum.UploadFile, overlay: true, data: {
                call: (event) => {

                    let files = (event.currentTarget as HTMLInputElement)?.files;
                    if (!files) return;

                    let folder_upload = !!files[0].webkitRelativePath;

                    const uploadFiles: any = [];
                    const dirs = new Set(); // 文件夹需要提前创建
                    for (let i = 0; i < files.length; i++) {
                        const file = files[i];
                        const fullPath = folder_upload ? file.webkitRelativePath : `${file.webkitRelativePath}${file.name}`;
                        file['fullPath'] = fullPath;
                        if (folder_upload) {
                            dirs.add(removeLastDir(fullPath));
                        }
                        uploadFiles.push(file);
                        // uploadFiles.push({
                        //     file,
                        //     name: file.name,
                        //     size: file.size,
                        //     isDir: false,
                        //     fullPath,
                        // });
                    }
                    const list = [];
                    if (folder_upload) {
                        // @ts-ignore
                        for (const file of dirs) {
                            list.push({
                                isDir: true,
                                fullPath: file,
                                name: file
                            })
                        }
                    }
                    list.push(...uploadFiles);
                    setUploadFiles(list);
                    setShowPrompt({show: true, type: PromptEnum.FilesUpload, overlay: false, data: {}});
                }
            }
        });
    }

    const update_dir_info = (show_info) => {
        set_prompt_card({
            open: true, title: t("信息"), context_div: (
                <div style={{maxWidth: "25rem"}}>
                    <TextLine left={t("挂载位置磁盘")} right={show_info?.total_size}/>
                    <TextLine left={`${t("磁盘剩余")}`} right={show_info?.left_size}/>
                    <TextLine left={`${t("文件系统")}`} right={show_info?.fs_type}/>
                    <TextLine left={`${t("文件夹数")}`} right={folder_num}/>
                    <TextLine left={`${t("文件数")}`} right={file_num}/>
                    <TextLine left={`${t("当前位置")}`} right={<TextTip context={show_info?.now_absolute_path}/>}/>
                </div>
            ),
            cancel:()=>{
                ws.removeMsg(CmdType.file_info);
            }
        })
    }
    // 文件夹信息
    const folder_info = async () => {
        let show_info;
        if (!dir_info.now_absolute_path) {
            ws.addMsg(CmdType.file_info, (wsData: WsData<SysPojo>) => {
                const pojo = wsData.context;
                if (show_info) {
                    dir_info = {...dir_info, ...pojo};
                    // 排除第一次
                    ws.removeMsg(CmdType.file_info);
                    update_dir_info(dir_info);
                }
            })
            const result = await ws.sendData(CmdType.file_info, {
                type: FileTypeEnum.folder,
                path: getRouterAfter('file', getRouterPath())
            });
            show_info = result.context;
            dir_info = show_info;
            update_dir_info(dir_info);
        }
        update_dir_info(dir_info);
    }
    const file_share = ()=>{
        navigate(`${routerConfig.share_list_setting_page}`);
    }
    return  <React.Fragment>
        {selectedFile.length > 0 && <ActionButton icon={"delete"} title={t("删除")} onClick={() => {
            setShowPrompt({show: true, type: PromptEnum.FilesDelete, overlay: true, data: {}})
        }}/>}
        {selectedFile.length > 0 && <ActionButton icon={"content_copy"} title={t("复制")} onClick={copy}/>}
        {selectedFile.length > 0 && <ActionButton icon={"content_cut"} title={t("剪切")} onClick={cut}/>}
        {(copyedFileList.length > 0 || cutedFileList.length > 0) &&
            <ActionButton onClick={paste} icon={"content_paste"} title={t("粘贴到此处")}
                          tip={copyedFileList.length + cutedFileList.length}/>}
        {selectedFile.length > 0 && <ActionButton icon={"download"} title={t("下载")} onClick={downloadFile}/>}
        {selectedFile.length > 0 && <ActionButton icon={"folder_zip"} title={t("压缩")} onClick={compress}/>}
        {selectedFile.length === 1 &&
            <ActionButton icon={"rename"} title={t("重命名")} onClick={updateFile}/>}
        {workflow_show_click && <ActionButton icon={"playlist_play"} title={"workflow"} onClick={() => {
            set_workflow_show(!workflow_show)
        }}/>}
        {/* 终端依赖真实 shell，只有本地和内网穿透挂载（已开转发）才有 */}
        {file_cap.can_terminal && <ActionButton icon={"terminal"} title={"shell"} onClick={shellClick}/>}
        {check_user_auth(UserAuth.share_file) && <ActionButton icon={"share"} title={t("文件分享")} onClick={file_share}/>}
        {check_user_auth(UserAuth.ai_agent_page) && file_cap.ai_chat_available && (
            <ActionButton icon={"question_answer"} title={t("AI 聊天")} selected={chat_open}
                          onClick={() => set_chat_open(!chat_open)}/>
        )}
        <ActionButton icon={"grid_view"} title={t("切换样式")} onClick={switchGridView}/>
        <ActionButton icon={"create_new_folder"} title={t("创建文件夹")} onClick={dirnew}/>
        <ActionButton icon={"note_add"} title={t("创建文本文件")} onClick={filenew}/>
        <ActionButton icon="upload_file" title={t("上传")} onClick={uploadFile}/>
        <ActionButton icon={"info"} title={t("信息")} onClick={folder_info}/>
        <ActionButton icon={"more_vert"} title={t("切换目录")} onClick={(event) => {
            const pojo = new FileMenuData();
            pojo.x = event.clientX;
            pojo.y = event.clientY;
            pojo.type = FileTypeEnum.directory;
            pojo.items = file_paths;
            pojo.item_pre_value = file_root_path
            pojo.textClick = async (v: { type: FileMenuDirType, index?: number, rel?: string }) => {
                if (v.type === FileMenuDirType.add) {
                    // 添加
                    navigate(`${routerConfig.setting_private_env_setting}`);
                    setShowPrompt({data: undefined, overlay: false, type: "", show: false});
                    NotyWaring(t('请配置 文件夹路径'))
                    return;
                }
                setShowPrompt({data: undefined, overlay: false, type: "", show: false});
                // 点击子目录：根目录不切换，直接进到该子目录的路径
                if (v.type === FileMenuDirType.child) {
                    // await baseSwitch(v.index);
                    navigate(webPathJoin(routerConfig.file, v.rel));
                    return;
                }
                baseSwitch(v.index);
            }
            setShowPrompt({show: true, type: PromptEnum.FileMenu, overlay: false, data: pojo});
        }}/>
    </React.Fragment>
}



export function use_handleContextMenu() {
    /** 文件操作能力：判断当前挂载类型是否支持 Git 等功能 */
    const file_cap = use_file_capabilities();
    const [user_base_info, setUser_base_info] = useAtom($stroe.user_base_info);
    const {t} = useTranslation();
    const {check_user_auth} = use_auth_check();
    const [router_jump, set_router_jump] = useAtom($stroe.router_jump);
    const navigate = useNavigate();
    const {initUserInfo} = useContext(GlobalContext);

    const [nowFileList, setNowFileList] = useAtom($stroe.nowFileList);
    const [showPrompt, setShowPrompt] = useAtom($stroe.showPrompt);
    const [shellShow, setShellShow] = useAtom($stroe.fileShellShow);
    const [blankSearchMode, setBlankSearchMode] = useAtom($stroe.blank_search_mode);

    return (event) =>{
        event.preventDefault();
        event.stopPropagation(); // 阻止事件冒泡 阻止向父标签传递事件
        const pojo = new FileMenuData();
        pojo.x = event.clientX;
        pojo.y = event.clientY;
        pojo.type = FileTypeEnum.directory;
        const time_sort = [
            {
                r: (<span
                    style={
                        get_select_style(user_base_info.user_data.dir_show_type === DirListShowTypeEmum.time_minx_max)
                }>{t("时间逆序")}</span>),
                v: DirListShowTypeEmum.time_minx_max
            },
            {
                r: (<span
                    style={
                        get_select_style(user_base_info.user_data.dir_show_type === DirListShowTypeEmum.time_max_min)
                   }>{t("时间顺序")}</span>),
                v: DirListShowTypeEmum.time_max_min
            }
        ]
        const size_sort = [
            {
                r: (<span
                    style={
                        get_select_style(user_base_info.user_data.dir_show_type === DirListShowTypeEmum.size_min_max)
                }>{t("大小顺序")}</span>),
                v: DirListShowTypeEmum.size_min_max
            },
            {
                r: (<span
                    style={
                        get_select_style(user_base_info.user_data.dir_show_type === DirListShowTypeEmum.size_max_min)
                }>{t("大小逆序")}</span>),
                v: DirListShowTypeEmum.size_max_min
            }
        ]
        const pagination_mode = [
            {
                r: (<span
                    style={
                        get_select_style((!user_base_info.user_data.file_list_pagination_mode || user_base_info.user_data.file_list_pagination_mode === FileListPaginationModeEmum.all))
                }>{t("全部加载文件")}</span>),
                v: FileListPaginationModeEmum.all
            },
            {
                r: (<span
                    style={
                        get_select_style(user_base_info.user_data.file_list_pagination_mode === FileListPaginationModeEmum.pagination )
                 }>{t("scrll_l")}</span>),
                v: FileListPaginationModeEmum.pagination
            }
        ];
        const time_show_mode = [
            {
                r: (<span
                    style={
                        get_select_style((!user_base_info.user_data.file_time_show_type || user_base_info.user_data.file_time_show_type === user_file_time_show_type.current))
                  }>{t("最近时间")}</span>),
                v: user_file_time_show_type.current
            },
            {
                r: (<span
                    style={
                        get_select_style(user_base_info.user_data.file_time_show_type === user_file_time_show_type.time)
                    }>{t("准确时间")}</span>),
                v: user_file_time_show_type.time
            }
        ];
        const common_handle_item = {
            r: t("文件列表展示"),
            items:[
                {
                    r: t("文件排序"),
                    v: "",
                    items: [
                        {
                            r: (<span
                                style={get_select_style(user_base_info.user_data.dir_show_type === DirListShowTypeEmum.defualt)}>{t("系统默认")}</span>),
                            v: DirListShowTypeEmum.defualt
                        },
                        {
                            r: (<span
                                style={get_select_style(user_base_info.user_data.dir_show_type === DirListShowTypeEmum.name)}>{t("名字")}</span>),
                            v: DirListShowTypeEmum.name
                        },
                        {
                            r: (<span
                                style={get_select_style(user_base_info.user_data.dir_show_type === DirListShowTypeEmum.comprehensive)}>{t("综合排序")}</span>),
                            v: DirListShowTypeEmum.comprehensive,
                            items: [
                                {
                                    r: t("自定义优先级"),
                                    v: "comprehensive_sort_setting"
                                }
                            ]
                        },
                        {
                            r: (<span
                                style={get_select_style(user_base_info.user_data.dir_show_type === DirListShowTypeEmum.time_minx_max || user_base_info.user_data.dir_show_type === DirListShowTypeEmum.time_max_min)}
                            >{t("修改时间")}</span>), v: false, items: time_sort
                        },
                        {
                            r: (<span
                                style={
                                    get_select_style(user_base_info.user_data.dir_show_type === DirListShowTypeEmum.size_min_max || user_base_info.user_data.dir_show_type === DirListShowTypeEmum.size_max_min)
                                }
                            >{t("文件大小")}</span>), v: false, items: size_sort
                        },
                    ]
                },
                {
                    r: t("文件加载方式"),
                    v: "",
                    items: pagination_mode
                },
                {
                    r: t("时间展示"),
                    v: "",
                    items: time_show_mode
                },
                {
                    r: (<span>{t("file_list_stat_info")}</span>),
                    v: "",
                    items: [
                        {
                            r: (<span
                                style={get_select_style(user_base_info.user_data.file_list_stat !== false)}
                            >{t("开启")}</span>),
                            v: "file_list_stat_on"
                        },
                        {
                            r: (<span
                                style={get_select_style(user_base_info.user_data.file_list_stat === false)}
                            >{t("关闭")}</span>),
                            v: "file_list_stat_off"
                        },
                    ]
                },
                {
                    r: t("缩放调整"),
                    v: "zoom_adjust"
                },
                {
                    r: (<span
                        style={
                            get_select_style(blankSearchMode)
                        }>{t("srchbln")}</span>),
                    v: "blank_search_mode"
                },
            ]
        }
        const list: any[] = [
            {
                r: t("创建文件"),
                v: "",
                items: [
                    // 直接创建空文件（值为空后缀），其余按格式创建并写入初始内容
                    {r: t("empty"), v: "new_file_"},
                    {r: `excalidraw${t("格式")}`, v: "new_file_.draw"},
                    {r: t("思维导图"), v: "new_file_.mind"},
                    {r: t("时间线"), v: "new_file_.timeline"},
                    {r: `workflow${t("格式")}`, v: "new_file_.act"},
                    {r: `url${t("格式")}`, v: "new_file_.url"},
                    {r: `Word${t("文档")}`, v: "new_file_.docx"},
                    {r: `Excel${t("表格")}`, v: "new_file_.xlsx"},
                    {r: `PPT${t("演示文稿")}`, v: "new_file_.pptx"},
                    {r: `SQLite${t("数据库")}`, v: "new_file_.sqlite"},
                ]
            },
            common_handle_item,
            // {r: t("以配置表方式打开目录"), v: "gcfg_dir_config"}
        ];
        // 只有本地目录挂载、以及「转发到对端」的内网穿透挂载才支持 Git；
        // 其它网盘驱动没有本地实体，右键不出现该入口
        if (file_cap.git_available && nowFileList?.folders?.find(v => v.name === '.git')) {
            list.push({r: t("查看Git提交"), v: "git_page"})
        }
        // Studio 模式打开当前目录：与文件右键的 studio 入口同一个页面，
        // 只是这里没有具体文件名，直接把当前目录当工作目录传过去
        list.push({r: t("o_stdo"), v: "studio_page"})
        if (check_user_auth(UserAuth.http_proxy)) {
            list.push({r: t("dl_here"), v: "http_resource"})
        }
        if (user_base_info?.user_data?.quick_cmd) {
            // const cmd = {
            //     r: t("快捷命令"),
            //     v: "",
            //     items:[]
            // }
            create_quick_cmd_items([...user_base_info.user_data.quick_cmd], list);
            // list.push(cmd);
        }
        pojo.items = list;
        pojo.textClick = async (v) => {
            console.log(v)
            if (v === false) return;
            // 右键空白处创建文件：直接创建空文件，其余格式创建后写入初始内容
            if (typeof v === "string" && v.startsWith("new_file_")) {
                const format = v.slice("new_file_".length);
                setShowPrompt({
                    show: true,
                    type: PromptEnum.FileNew,
                    overlay: true,
                    // format 预选格式，由 FileNew 弹窗读取
                    data: {dir: getRouterAfter('file', getRouterPath()), format}
                });
                return;
            }
            if (v === "gcfg_dir_config") {
                // 以配置表方式打开当前目录
                const dirPath = getRouterAfter('file', getRouterPath());
                setShowPrompt({data: undefined, overlay: false, type: "", show: false});
                navigate(`${routerConfig.gcfg_page}/${encodeURIComponent(dirPath)}`);
                return;
            } else if (v === "git_page") {
                // 打开Git管理页面：和其它预览一样走 /file 的 preview 参数
                const dirPath = getRouterAfter('file', getRouterPath());
                setShowPrompt({data: undefined, overlay: false, type: "", show: false});
                navigate(`${routerConfig.file}?preview_file_name=${encodeURIComponent(dirPath)}&preview_mode=git`);
                return;
            } else if (v === "studio_page") {
                // Studio 模式打开当前目录：URL 格式与文件右键一致，
                // 传的是 /file/<相对路径>，Studio 内部再剥掉 /file 前缀
                const dirPath = getRouterAfter('file', getRouterPath());
                setShowPrompt({data: undefined, overlay: false, type: "", show: false});
                navigate(`${routerConfig.studio_page}/${encodeURIComponent(`/file/${dirPath}`)}`);
                return;
            } else if (v === "http_resource") {
                const result = await ws.sendData(CmdType.file_info, {
                    // type: "",
                    path: getRouterAfter('file', getRouterPath())
                });
                set_router_jump({http_download_map_path: result.context.now_absolute_path});
                setShowPrompt({data: undefined, overlay: false, type: "", show: false});
                navigate("/proxy/http/");
                return;
            } else if (v === "zoom_adjust") {
                setShowPrompt({data: undefined, overlay: false, type: "", show: false});
                setTimeout(() => {
                    setShowPrompt({show: true, type: PromptEnum.ZoomAdjust, overlay: false, data: {}});
                }, 0);
                return;
            } else if (v === "comprehensive_sort_setting") {
                // 先关掉当前菜单，再打开优先级设置弹窗；不加延时会被菜单的关闭逻辑一起关掉
                setShowPrompt({data: undefined, overlay: false, type: "", show: false});
                setTimeout(() => {
                    setShowPrompt({show: true, type: PromptEnum.ComprehensiveSort, overlay: false, data: {}});
                }, 0);
                return;
            } else if (typeof v === "object" && v.tag === "quick_cmd") {
                let cmd = v.cmd;
                if (cmd) {
                    if (!cmd.endsWith("\r")) {
                        cmd += "\r";
                        setShellShow({
                            show: true,
                            path: getRouterAfter('file', getRouterPath()),
                            cmd: cmd
                        })
                    }
                }

            } else if(v === "blank_search_mode") {
                setBlankSearchMode(!blankSearchMode);
                setShowPrompt({data: undefined, overlay: false, type: "", show: false});
                return;
            } else if(v=== FileListPaginationModeEmum.all || v===FileListPaginationModeEmum.pagination) {
                await userHttp.post(Http_controller_router.user_save_private_attr, {
                    file_list_pagination_mode: v,
                });
            } else if(v === user_file_time_show_type.current || v === user_file_time_show_type.time) {
                await userHttp.post(Http_controller_router.user_save_private_attr, {
                    file_time_show_type: v,
                });
            } else if(v === "file_list_stat_on" || v === "file_list_stat_off") {
                await userHttp.post(Http_controller_router.user_save_private_attr, {
                    file_list_stat: v !== "file_list_stat_off",
                });
            } else if(v === DirListShowTypeEmum.defualt ||
                v === DirListShowTypeEmum.name ||
                v === DirListShowTypeEmum.comprehensive ||
                v === DirListShowTypeEmum.size_max_min ||
                v === DirListShowTypeEmum.size_min_max ||
                v === DirListShowTypeEmum.time_max_min ||
                v === DirListShowTypeEmum.time_minx_max) {
                await userHttp.post(Http_controller_router.user_save_private_attr, {
                    dir_show_type: v,
                });
            } else
            {
                return
            }
            await initUserInfo();
            setShowPrompt({data: undefined, overlay: false, type: "", show: false});
            navigate(getRouterPath());
        }
        setShowPrompt({show: true, type: PromptEnum.FileMenu, overlay: false, data: pojo});
    }
}
