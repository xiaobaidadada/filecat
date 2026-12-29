import React, {ReactNode} from 'react';
import {FileItemData, FileTypeEnum} from "../../../../../common/file.pojo";
import { useAtom } from 'jotai'; 
import {getByList} from "../../../../../common/ListUtil";
import {$stroe} from "../../../util/store";
import {fileHttp, userHttp} from "../../../util/config";
import {FileListPaginationModeEmum, UserData} from "../../../../../common/req/user.req";
import {RCode} from "../../../../../common/Result.pojo";
import {NotyFail, NotySuccess} from "../../../util/noty";
import {getRouterAfter, getRouterPath} from "../../../util/WebPath";
import {useNavigate} from "react-router-dom";
import {getFileNameByLocation, getFilesByIndexs} from "../FileUtil";
import {Icon} from "../../../../meta/component/Button";
import {useTranslation} from "react-i18next";
import {join_url} from "../../../../../common/StringUtil";
import {Global} from "../../../util/global";
import {routerConfig} from "../../../../../common/RouterConfig";
import {copyToClipboard} from "../../../util/FunUtil";
import {DEFAULT_COLOR} from "../../setting/mount/mount_common";


export function BaseFileItem(props: FileItemData & {
    extraAttr?: any,
    index?: number;
    click: (index: number, name: string) => void,
    itemWidth?: string,
    children?: React.ReactNode,
    draggable_handle?: (to:string) => any, // 拖拽文件到另一个地方
    // 本目录内存在开启了状态检测的挂载时，所有挂载项都不再使用标识色
    disable_mount_color?: boolean,
}) {
    const [selectList, setSelectList] = useAtom($stroe.selectedFileList);
    const [nowFileList, setNowFileList] = useAtom($stroe.nowFileList);

    const [showPrompt, setShowPrompt] = useAtom($stroe.confirm);
    const [user_base_info, setUser_base_info] = useAtom($stroe.user_base_info);
    const {t} = useTranslation();

    async function click(index: number) {
        if (props.click) {
            props.click(index, props.name);
        }
    }

    const copy_share_url = (e: React.MouseEvent, share_id: string) => {
        e.stopPropagation();
        const url = join_url(`${window.location.origin}${Global.base_url}`, `${routerConfig.share}/${share_id}`);
        if (copyToClipboard(url)) {
            NotySuccess(t("复制成功"));
        }
    }

    const handleronDrop = (e, index) => {
        // console.log(index)
        const dataTransfer = e.dataTransfer;

        // 检查是否有文件类型的数据项
        let hasFiles = false;
        for (let i = 0; i < dataTransfer.items.length; i++) {
            if (dataTransfer.items[i].kind === 'file') {
                hasFiles = true;
                break;
            }
        }
        if (hasFiles) {
            return;
        }
        let file_item:FileItemData
        if(user_base_info?.user_data?.file_list_pagination_mode === FileListPaginationModeEmum.pagination) {
            // 分页模式
            file_item = nowFileList.files[index]
            if(nowFileList.files[index]?.type !== FileTypeEnum.folder) {
                return; // 拖拽到的不是文件夹而是文件
            }
        } else {
            file_item = nowFileList.folders[index]
            if (nowFileList.folders.length <= index) {
                return;
            }
        }

        // 禁止把文件夹移动到自己里面：拖拽源中包含目标文件夹本身时直接拒绝
        // （同一目录下父子层级不可能同级显示，因此只需判断"目标是否为拖拽源之一"即可）
        const dragItems = getFilesByIndexs(nowFileList, selectList);
        if (dragItems.some(v => v?.name === file_item?.name)) {
            NotyFail(t("mv_self"))
            return;
        }

        setShowPrompt({
            open: true,
            title: `确定将文件移动并覆盖到${file_item?.name}吗?`,
            // sub_title: ``,
            handle: async () => {
                await props.draggable_handle(file_item?.name);
            }
        })
    }
    const handleDragStart = (event, index) => {
        if(!selectList.find(v=>v===index))
        setSelectList([...selectList, index]);
    };
    const style = {
    "--filewidth": props.itemWidth ?? "33%"
    }
    if (props.disable_mount_color !== true && props.mount_color) {
        style["--mount-color"] = props.mount_color
    }
    // 开启状态检测且有结果时，云朵图标用状态色覆盖挂载标识色
    if (props.mount) {
        if (props.mount_status === undefined || props.mount_status === true ) {
            style["--mount-color"] =  DEFAULT_COLOR
        } else {
            style["--mount-color"] = "var(--textSecondary)"
        }
    }
    const itemClassName = props.mount ? "item mount-item" : "item";
    return (<div {...props.extraAttr} onClick={() => {
        click(props.index)
    }} className={itemClassName} role="button"
                 data-type={props.isLink?"invalid_link":props.type}
                 data-dir={!props.type || props.type === FileTypeEnum.folder}
                 data-mount={props.mount ? "true" : undefined}
                 aria-selected={getByList(selectList, props.index) !== null}
                 aria-label={props.name}
                 style={style}
                 onDragStart={(event) => handleDragStart(event, props.index)}
                 onDrop={(event) => handleronDrop(event, props.index)}
                 draggable = {props.draggable_handle !== undefined}
    >
        {props.icon === undefined &&
            <div >
                {(props.type === FileTypeEnum.image && props.path != undefined && !user_base_info?.user_data?.not_pre_show_image) ? (
                        <img loading="lazy" src={fileHttp.getDownloadUrl(props.path,{mtime:props.mtime,cache:1})} alt={props.name}/>) :
                    <Icon icon={''} />
                }
            </div>
        }
        {props.icon !== undefined &&
            <div className={"rotating-div"}>
                <span className="material-icons">{props.icon}</span>
            </div>
        }

        {/*分享按钮，绝对定位相对 .item，方块/画廊模式浮在图标上方，列表模式作为普通元素*/}
        {props.share_list && props.share_list.length > 0 &&
            <p className={"file-share-bar"}>
                {props.share_list.map(item => <span key={item.id} className={"material-icons file-share-btn"}
                                                   title={item.note}
                                                   onClick={(e) => copy_share_url(e, item.id)}>share</span>)}
            </p>
        }

        <div>
            <p className="name">
                <span>{props.name}</span>
                {props.mount_readonly && <span className="mount-readonly-tag">{t("只读")}</span>}
            </p>
            <p className="size">{props.size ? props.size : <>&mdash;</>}</p>
            {/*<p>34MB</p>*/}
            <p className="show_mtime">{props.show_mtime}</p>
        </div>
        {props.children}
    </div>)
}
