import React, {useEffect, useMemo, useRef, useState} from "react";
import {Dashboard, FullScreenDiv} from "../../../../../meta/component/Dashboard";
import {CardFull} from "../../../../../meta/component/Card";
import { useAtom } from 'jotai'; 
import {$stroe} from "../../../../util/store";
import {
    FileListLoad_file_folder_for_file_share,
    FileListLoad_file_folder_for_local, FileListLoad_file_folder_for_local_by_page
} from "../../FileListLoad";
import {ActionButton, ButtonText, Icon} from "../../../../../meta/component/Button";
import {getFileFormat} from "../../../../../../common/FileMenuType";
import {FileTypeEnum} from "../../../../../../common/file.pojo";
import {RouteBreadcrumbs} from "../../../../../meta/component/RouteBreadcrumbs";
import {getRouterAfter, getRouterPath, remove_router_tail} from "../../../../util/WebPath";
import {routerConfig} from "../../../../../../common/RouterConfig";
import {fileHttp} from "../../../../util/config";
import {RCode} from "../../../../../../common/Result.pojo";
import {InputText} from "../../../../../meta/component/Input";
import {useTranslation} from "react-i18next";
import {NotyFail, NotySuccess} from "../../../../util/noty";
import {FileItemData} from "../../../../../../common/file.pojo";
import {HeaderPortal} from "../../../../../meta/component/HeaderPortal";
import {
    getFileNameByLocation,
    getFilesByIndexs,
    unsing_switch_grid_view,
    use_share_preview, user_click_file,
    useUpdateUrlParams
} from "../../FileUtil";
import {workflow_dir_name} from "../../../../../../common/req/file.req";
import { getShortTime } from "../../../../util/common_util";
import { formatFileSize } from "../../../../../../common/ValueUtil";
import {copyToClipboard} from "../../../../util/FunUtil";
import {DirListShowTypeEmum} from "../../../../../../common/req/user.req";
import {getNextByLoop} from "../../../../../../common/ListUtil";
import {useSearchParams} from "react-router-dom";

type FileItem = FileItemData

type ShareData = {
    is_dir: boolean;
    // 当前浏览到分享根目录下的哪一层（相对路径，根目录为空串）
    dir?: string;
    name?: string;
    size?: number;
    show_mtime?: string;
    items?: FileItem[];
};

export default function Share() {
    const [data, setData] = useState<ShareData | null>(null);
    const share_id = useRef<string>("");
    const share_token = useRef<string>("");
    const [prompt_card, set_prompt_card] = useAtom($stroe.prompt_card);
    const [share_sort_type, setShareSortType] = useAtom($stroe.share_sort_type);
    const {t} = useTranslation();
    const [selectList, setSelectList] = useAtom($stroe.selectedFileList);
    const [clickList, setClickList] = useAtom($stroe.clickFileList);
    const {click_file} = user_click_file();
    const [searchParams] = useSearchParams()
    const updateParams = useUpdateUrlParams();
    const share_review = use_share_preview()

    const  switchGridView = unsing_switch_grid_view(true)

    const display_items = useMemo(() => {
        const items = [...(data?.items ?? [])];
        const get_time = (item: FileItem) => Number(item.mtime ?? 0);
        if (share_sort_type === DirListShowTypeEmum.time_minx_max) {
            items.sort((a, b) => get_time(a) - get_time(b));
        } else if (share_sort_type === DirListShowTypeEmum.time_max_min) {
            items.sort((a, b) => get_time(b) - get_time(a));
        }
        return items;
    }, [data?.items, share_sort_type]);


    const folder_list = useMemo(() => display_items.filter(v => v.type === FileTypeEnum.folder), [display_items]);
    const file_list = useMemo(() => display_items.filter(v => v.type !== FileTypeEnum.folder), [display_items]);

    const get_file = async (dir?: string) => {
        // 层级以 url 参数 dir 为准，刷新页面后仍停留在同一层
        const cur_dir = dir ?? (searchParams.get("dir") ?? "");
        let r;
        try {
            r = await fileHttp.post(`share`, {
                id: share_id.current, token: share_token.current, dir: cur_dir,
            })
        } catch (e) {
            // 路径不存在或越权时后端直接抛错，这里提示并把 url 层级回退
            NotyFail(t("不存在"))
            updateParams('dir', data?.dir || null)
            return
        }
        if (r.code === RCode.Success) {
            const p: ShareData = {
                is_dir: r.data.is_dir,
                dir: r.data.dir ?? "",
            }
            p.items = r.data.files ?? []
            for (const f of p.items) {
                f.origin_size = f.size;
                f.show_mtime = f.mtime ? getShortTime(f.mtime) : "";
                // 文件夹不显示大小，保持为空让组件渲染成 "—"
                if (f.type === FileTypeEnum.folder) {
                    f.size = "";
                } else {
                    f.size = formatFileSize(f.size);
                }
            }
            if (!p.is_dir) {
                const f = r.data.files[0]
                p.name = f.name
                p.size = f.size;
                p.show_mtime = f.show_mtime
            }
            localStorage.setItem(`file_share_token_${share_id.current}`, share_token.current)
            const share_preview_file_name = searchParams.get("share_preview_file_name");
            // 只有当前层级确实有这个文件才走预览，否则正常渲染列表
            // （预览参数残留在 url 上时不会卡住目录浏览）
            const preview_one = share_preview_file_name
                ? (r.data.files ?? []).find(v => v.name === share_preview_file_name)
                : undefined;
            if (preview_one) {
                try {
                    click_file({
                        // 分享场景 path 是相对分享根目录的路径，不能当本地绝对路径用，
                        // 预览所需的下载地址由 file_url 显式提供
                        file_url: fileHttp.getDownloadUrlV2(preview_one.path, "share_download", {
                            share_id: share_id.current,
                            share_token: share_token.current
                        }),
                        name: preview_one.name, size: preview_one.origin_size, opt_shell: true, mtime: preview_one.mtime,
                        not_type_tip: t("未知类型，请下载查看"),
                        // 分享是只读访问，md 编辑器据此隐藏主题切换、不做自动保存
                        readonly: true,
                        close: () => {
                            updateParams('share_preview_file_name', null)
                        }
                    });
                } catch (e) {
                    NotyFail(e?.message || e);
                }
            } else {
                setData(p)
            }
        } else if (r.code === RCode.need_token_share) {
            localStorage.removeItem(`file_share_token_${share_id.current}`);
            NotyFail(`需要正确的访问token`)
            set_prompt_card({
                open: true,
                title: "share file",
                confirm: () => {
                    set_prompt_card({open: false})
                    get_file()
                },
                context_div: (
                    <div className="card-content">
                        <InputText placeholderOut={t("请输入访问token")} value={''}
                                   handleInputChange={(value) => {
                                       share_token.current = value
                                   }}/>
                    </div>
                ),

            })
        }
    }
    /** mock：替换为真实接口 */
    useEffect(() => {

        const id = remove_router_tail(`${getRouterAfter(routerConfig.share, getRouterPath())}`)
        share_id.current = id;
        share_token.current = localStorage.getItem(`file_share_token_${id}`)
        get_file()
        // setTimeout(() => {
        //     setData({
        //         is_dir: true,
        //         name: "shared-folder",
        //         size:"12mb"
        //     });
        // }, 300);
    }, [searchParams]);

    /** 面包屑层级：根节点 + 各级目录名 */
    const breadcrumb_paths = useMemo(() => {
        const segs = (data?.dir ?? "").split("/").filter(Boolean);
        return segs.map((seg, i) => ({
            name: seg,
            value: segs.slice(0, i + 1).join("/"),
        }));
    }, [data?.dir]);

    if (!data) {
        return (
            <FullScreenDiv isFull>
                <div className="common-box common-box-center">Loading...</div>
            </FullScreenDiv>
        );
    }

    const clickBlank = (event) => {
        if (event.target === event.currentTarget) {
            setSelectList([])
            setClickList([])
        }
    }

    /** 面包屑点击：空串回到根目录，否则跳到对应层级 */
    const breadcrumb_click = (value: string) => {
        setSelectList([])
        setClickList([])
        // 层级写进 url，get_file 由 searchParams 的副作用重新触发
        updateParams('dir', value || null);
    }

    /** 进入分享内的子目录 */
    const enter_dir = (dir: string) => {
        const next = data?.dir ? `${data.dir}/${dir}` : dir;
        setSelectList([])
        setClickList([])
        updateParams('dir', next);
    }

    /** 返回上一级目录，根目录时不再动作 */
    const go_parent = () => {
        const cur = data?.dir ?? "";
        if (!cur) return;
        setSelectList([])
        setClickList([])
        updateParams('dir', cur.split("/").slice(0, -1).join("/") || null);
    }

    const switchTimeSort = () => {
        const next = getNextByLoop([
            DirListShowTypeEmum.time_max_min,
            DirListShowTypeEmum.time_minx_max,
            DirListShowTypeEmum.defualt,
        ], share_sort_type) as DirListShowTypeEmum;
        setShareSortType(next);
        setSelectList([])
        setClickList([])
    }

    function downloadFile() {
        const file_paths:string[] = []
        // console.log(data)
        // return
        for (let i = 0; i < selectList.length; i++) {
            const file = display_items[selectList[i]];
            // getDownloadUrlV2 内部会统一编码，这里不要再编一次
            file_paths.push(file.path)
        }
        const url = fileHttp.getDownloadUrlV2(file_paths, "share_download", {
            share_id: share_id.current,
            share_token: share_token.current
        });
        window.open(url);
    }


    return (
        <React.Fragment>
            <HeaderPortal>
                                <>
                                <h2>
                                    Share {data.is_dir ? "Folder" : "File"}
                                </h2>
                            </>
            </HeaderPortal>
            <HeaderPortal position={"right"}>
                                {data.is_dir && <ActionButton icon={"grid_view"} title={t("切换样式")} onClick={switchGridView}/>}
                                {data.is_dir && <ActionButton icon={"schedule"} title={share_sort_type === DirListShowTypeEmum.time_minx_max ? t("时间逆序") : t("时间顺序")} onClick={switchTimeSort}/>}
            </HeaderPortal>
            <Dashboard>
                <FullScreenDiv isFull>
                    <div className={"common-box" + (data.is_dir ? " share-dir-box" : "")}>
                        {
                            !data.is_dir ?
                                <CardFull>
                                    <div style={{
                                        height: "25rem",

                                    }} className="common-box common-box-center">
                                        <div className={"file-icons"}>
                                            <div
                                                data-type={getFileFormat(data.name)}
                                                data-dir={data.is_dir}
                                                aria-label={data.name}
                                            >

                                                <Icon icon={''} style={{fontSize: "10rem", display: "inline-block", lineHeight: 1}} aria_label={data.name} />
                                            </div>
                                        </div>


                                        <div className="">{data.name}</div>

                                        <div className="">
                                            {data.size}
                                        </div>

                                        <div className="">
                                            {data.show_mtime}
                                        </div>

                                        <ButtonText text={"download"} clickFun={() => {
                                            const item = display_items[0];
                                            const url = fileHttp.getDownloadUrlV2(item.path, "share_download", {
                                                share_id: share_id.current,
                                                share_token: share_token.current
                                            });
                                            window.open(url);
                                        }}/>

                                        <ButtonText text={"copy url"} clickFun={() => {
                                            const item = display_items[0];
                                            const url = fileHttp.getDownloadUrlV2(item.path, "share_download", {
                                                share_id: share_id.current,
                                                share_token: share_token.current
                                            });
                                            const f = fileHttp.get_full_url(url)
                                            copyToClipboard(f)
                                            NotySuccess(f)
                                        }}/>

                                        <ButtonText text={"preview"} clickFun={() => {
                                            const item = display_items[0]
                                            // 不支持在线预览的类型给出提示，避免点击后毫无反馈
                                            if (!share_review(item.name)) {
                                                NotyFail(t("未知类型，请下载查看"))
                                            }
                                        }}/>
                                    </div>
                                </CardFull>
                                :
                                (
                                    <div className="file-list-main">
                                        <RouteBreadcrumbs
                                            paths={breadcrumb_paths}
                                            on_click={(v) => breadcrumb_click(v)}
                                            input_path_enter={(v) => {
                                                // 输入的是相对分享根目录的路径，容错首尾斜杠与反斜杠
                                                const next = v.replace(/\\/g, "/").split("/").filter(Boolean).join("/");
                                                breadcrumb_click(next);
                                            }}
                                        />                                        <FileListLoad_file_folder_for_file_share share={
                                            {
                                                share_id: share_id.current,
                                                share_token: share_token.current,
                                                enter_dir,
                                            }
                                        } handleContextMenu={() => {
                                        }} file_list={file_list} folder_list={folder_list} clickBlank={clickBlank}/>
                                    </div>
                                )
                        }
                    </div>
                </FullScreenDiv>
            </Dashboard>
        </React.Fragment>
    );
}
