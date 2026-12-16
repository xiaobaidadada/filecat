import React, {Suspense, useEffect, useState} from 'react'
import Header from "../../meta/component/Header";
import {CommonBody} from "../../meta/component/Body";
import {NavItem} from "../../meta/component/NavProps";
import {$stroe} from "../util/store";
import {routerConfig} from "../../../common/RouterConfig";
import {useTranslation} from "react-i18next";
import {get_proxy_menuRots, use_auth_check} from "../util/store.util";
import {UserAuth} from "../../../common/req/user.req";
import {Overlay} from "../../meta/component/Dashboard";
import CookieUtils from "../util/cookie";
import { useAtom } from 'jotai';
import {userHttp} from "../util/config";

const FileList = React.lazy(() => import("./file/FileList"))
const Prompt = React.lazy(() => import("./prompts/Prompt"))
const ImageEditor = React.lazy(() => import("./file/component/image/ImageEditor"))
const ToolBox = React.lazy(() => import("./toolbox/ToolBox"))
const Proxy = React.lazy(() => import("./proxy/Proxy"))
const SysInfo = React.lazy(() => import("./sys/SysInfo"))
const FileEditor = React.lazy(() => import("./file/component/FileEditor"))
const Preview = React.lazy(() => import("./file/component/Preview"))
const MarkDown = React.lazy(() => import("./file/component/MarkDown"))
const MdEditor = React.lazy(() => import("./file/component/md_editor/MdEditor"))
const ExcalidrawEditor = React.lazy(() => import("./file/component/ExcalidrawEditor"))
const MindEditor = React.lazy(() => import("./file/component/MindEditor"))
const TimelineEditor = React.lazy(() => import("./file/component/TimelineEditor"))
const XlsxEditor = React.lazy(() => import("./file/component/office/XlsxEditor"))
const CsvEditorFull = React.lazy(() => import("./file/component/csv_editor/CsvEditorFull"))
const DocxEditor = React.lazy(() => import("./file/component/office/DocxEditor"))
const PptxEditor = React.lazy(() => import("./file/component/office/PptxEditor"))
const EbookReader = React.lazy(() => import("./file/component/ebook/EbookReader"))
const PlainEditor = React.lazy(() => import("./file/component/plain/PlainEditor"))
const StudioLazy = React.lazy(() => import("./file/component/studio/StudioLazy"))
const Net = React.lazy(() => import("./net/Net"))
const TcpProxy = React.lazy(() => import("./net/tcp_proxy/TcpProxy"))
const Settings = React.lazy(() => import("./setting/Setting"))
// const NavIndex = React.lazy(() => import("./navindex/NavIndex"))
const FileLog = React.lazy(() => import("./file/component/LogViewer"))
const ChatPage =   React.lazy(()=> import('./aichat/page/AiAgentChatPage'))
const Share = React.lazy(()=> import('./file/component/share/Share'))
const ShareListSetting = React.lazy(()=> import('./file/component/share/ShareListSetting'))
const AIAgentChatSetting = React.lazy(()=> import('./aichat/AIAgentChatSetting'))
const AIRebotSetting = React.lazy(()=> import('./aichat/./AIRobotSetting'))
const FileShell = React.lazy(() => import("./shell/FileShell"));
const SqliteQuery = React.lazy(() => import("./file/component/./DbQuery"));
const SqlPresetSetting = React.lazy(() => import("./file/component/./SqlPresetSetting"));
const GitStudio = React.lazy(() => import("./file/component/git/GitStudio"));
import {FileTaskProgress} from "./file/component/FileTaskProgress";
const DockerSetting = React.lazy(() => import("./sys/DockerSetting"));
const MdEditorSettingPage = React.lazy(() => import("./setting/MdEditorSettingPage"));
const MdThemeEditorPage = React.lazy(() => import("./setting/MdThemeEditorPage"));

function Layout() {
    const {t} = useTranslation();
    const [image_editor, set_image_editor] = useAtom($stroe.image_editor);
    const [excalidraw_editor, set_excalidraw_editor] = useAtom($stroe.excalidraw_editor);
    const [mind_editor, set_mind_editor] = useAtom($stroe.mind_editor);
    const [timeline_editor, set_timeline_editor] = useAtom($stroe.timeline_editor);
    const [excel_editor] = useAtom($stroe.excel_editor);
    const [csv_editor] = useAtom($stroe.csv_editor);
    const [docx_editor] = useAtom($stroe.docx_editor);
    const [pptx_editor] = useAtom($stroe.pptx_editor);
    const [ebook_reader] = useAtom($stroe.ebook_reader);
    const [plain_editor] = useAtom($stroe.plain_editor);
    const [md_editor, set_md_editor] = useAtom($stroe.md_editor);
    const [custom_fun_opt, set_custom_fun_opt] = useAtom($stroe.custom_fun_opt);
    // const [nav_style, set_nav_style] = useAtom($stroe.nav_style);
    const [user_base_info, setUser_base_info] = useAtom($stroe.user_base_info);
    const {check_user_auth} = use_auth_check();
    const have_proxy_menuRots= get_proxy_menuRots()

    async function logout() {
        try { await userHttp.post('logout'); } catch {}
        localStorage.setItem('token', '')
    }

    const seconds: NavItem[] = []
    // if (check_user_auth(UserAuth.nav_net_tag)) {
    //     seconds.push({icon: "favorite", name: t("网址导航"), rto: `${routerConfig.navindex}`, component: <NavIndex/>})
    // }
    if (check_user_auth(UserAuth.all_sys)) {
        seconds.push({icon: "computer", name: t("系统"), rto: `${routerConfig.info}`, component: <SysInfo/>})
    }
    if (have_proxy_menuRots) {
        seconds.push({icon: "cell_tower", name: t("远程代理"), rto: `${routerConfig.proxy}`, component: <Proxy />})
    }
    // @ts-ignore
    seconds.push(...[
        {icon: "home_repair_service", name: t("工具箱"), rto: `${routerConfig.toolbox}`, component: <ToolBox/>}
    ])

    let three: NavItem[] = [
        {icon: "settings", name: t("设置"), rto: `${routerConfig.setting}`, component: <Settings/>},
        {icon: "logout", name: t("退出登录"), clickFun: logout, rto: "/"},
        // {component:(<div>测试</div>)}
    ]
    if (check_user_auth(UserAuth.vir_net) || check_user_auth(UserAuth.ddns) ) {
        three = [
            {icon: "language", name: t("系统网络"), rto: `${routerConfig.net}`, component: <Net/>},
            ...three
        ];
    }
    if (check_user_auth(UserAuth.tcp_proxy)) {
        three = [
            {icon: "lan-connect", name: t("内网穿透"), rto: `${routerConfig.net_proxy}`, component: <TcpProxy/>},
            ...three
        ];
    }
    const main_list:NavItem[] = [
            {icon: "folder", name: t("文件"), rto: `${routerConfig.file}`, component: <FileList/>},
        ]
    if (check_user_auth(UserAuth.ai_agent_page)) {
        main_list.push({icon: "question_answer", name: t("AI"), rto: `${routerConfig.aichat}`, component: <ChatPage />})
    }
    const MainNavList: NavItem[][] = [
        main_list,
        seconds,
        three
    ]
    // 隐藏路由（没有左侧按钮的页面，如 Studio / GitStudio / 各种设置子页）。
    // 这些组件必须缓存住 JSX 元素引用：否则 Layout 每次重渲染都会生成新的 element，
    // 传给 <Route element> 后 react-router 会判定为“不同元素”而卸载重挂载，
    // 导致 Studio 等页面里已加载/已打开的状态被清空（例如折叠左侧文件树就丢内容）。
    const hidden_navList : NavItem[][] = React.useMemo(() => [
        [
            { rto: `${routerConfig.share}`, component: <Share />},
            { rto: `${routerConfig.share_list_setting_page}`, component: <ShareListSetting />},
            { rto: `${routerConfig.ai_agent_setting_page}`, component: <AIAgentChatSetting />},
            { rto: `${routerConfig.ai_rebot_setting_page}`, component: <AIRebotSetting />},
            { rto: `${routerConfig.sql_preset_setting_page}`, component: <SqlPresetSetting />},
            { rto: `${routerConfig.studio_page}`, component: <StudioLazy />},
            { rto: `${routerConfig.docker_setting_page}`, component: <DockerSetting />},
            { rto: `${routerConfig.md_editor_setting_page}`, component: <MdEditorSettingPage />},
            { rto: `${routerConfig.md_theme_editor_page}`, component: <MdThemeEditorPage />}
        ]
    ], [])
    if(user_base_info.sys_env?.show_login_user_info) {
        MainNavList[MainNavList.length-1].push({name:user_base_info.user_data.note??user_base_info.user_data.username,icon:"person",rto:'/setting/private_env_setting'})
    }
    if(CookieUtils.has('tcp_client_num_id')) {
        MainNavList[MainNavList.length-1].push({name:t('代理退出'),icon:"cookie",clickFun:()=>{
                CookieUtils.delete('tcp_client_num_id')
                window.location.reload();
            }})
    }
    if (custom_fun_opt) {
        // @ts-ignore
        MainNavList[MainNavList.length - 1].push(custom_fun_opt);
    }
    if (!user_base_info.sys_env?.hide_version) {
        MainNavList[MainNavList.length - 1].push({
            dom: <span className={"credits"}><a href={"https://github.com/xiaobaidadada/filecat"} target="_blank"> {`FileCat version : ${process.env.version}`}</a></span>
        });
    }
    // const pcCollapsed = nav_style?.pc_collapsed ?? false;

    return (
        <React.Fragment>
            {/*全局显示*/}
            <Suspense fallback={<div></div>}>
                <FileLog/>
            </Suspense>
            <Suspense fallback={<div></div>}>
                <Prompt></Prompt>
            </Suspense>
            <Suspense fallback={<div></div>}>
                <FileEditor/>
            </Suspense>
            <Suspense fallback={<div></div>}>
                <Preview/>
            </Suspense>
            <Suspense fallback={<div></div>}>
                <MarkDown/>
            </Suspense>
            <Suspense fallback={<div></div>}>
                <FileShell/>
            </Suspense>
            {image_editor.path !== undefined && <Suspense fallback={<div></div>}><ImageEditor/></Suspense>}
                    {excalidraw_editor.url !== undefined && <Suspense fallback={<div></div>}>
                        <ExcalidrawEditor/>
                    </Suspense>}
                    {(mind_editor.url !== undefined || mind_editor.code_source !== undefined) && <Suspense fallback={<div></div>}>
                        <MindEditor/>
                    </Suspense>}
                    {timeline_editor.url !== undefined && <Suspense fallback={<div></div>}>
                        <TimelineEditor/>
                    </Suspense>}
                    {excel_editor.url !== undefined && <Suspense fallback={<div></div>}>
                        <XlsxEditor/>
                    </Suspense>}
                    {csv_editor.url !== undefined && <Suspense fallback={<div></div>}>
                        <CsvEditorFull/>
                    </Suspense>}
                    {docx_editor.url !== undefined && <Suspense fallback={<div></div>}>
                        <DocxEditor/>
                    </Suspense>}
                    {pptx_editor.url !== undefined && <Suspense fallback={<div></div>}>
                        <PptxEditor/>
                    </Suspense>}
                    {ebook_reader.url !== undefined && <Suspense fallback={<div></div>}>
                        <EbookReader/>
                    </Suspense>}
                    {plain_editor.open && <Suspense fallback={<div></div>}>
                        <PlainEditor/>
                    </Suspense>}
                    <Suspense fallback={<div></div>}>
                        <SqliteQuery/>
                    </Suspense>
                    <Suspense fallback={<div></div>}>
                        <GitStudio/>
                    </Suspense>
            {md_editor.url !== undefined && <Suspense fallback={<div></div>}>
                <MdEditor/>
            </Suspense>}
            {/*网页顶部菜单栏 | 不管什么位置都是位于顶部*/}
            {/* permanent_logo：Layout 是常驻组件，全站唯一的 logo <img> 由这里的 Header 渲染，
                页面内的 Header 不渲染 logo（它们改用 <HeaderPortal> 注入工具栏内容），
                因此切换页面时 img 不会被重建 */}
            <Header permanent_logo={true}/>
            {/* 批量文件操作进度浮层：复制/移动/删除，进度由 WS 推送 */}
            <FileTaskProgress/>
            <CommonBody
                navList={MainNavList}
                hidden_navList={hidden_navList}
                // nav_is_mobile={mobileOpen}
                // nav_is_collapsed={pcCollapsed}
            />
        </React.Fragment>
    )
        ;
}

export default Layout;
