import React from 'react';
import {FileItemData, FileTypeEnum} from "../../../../common/file.pojo";
import { useAtom } from 'jotai'; 
import {$stroe} from "../../util/store";
import {useLocation, useNavigate} from "react-router-dom";
import {getByList, getMaxByList, getNewDeleteByList, webPathJoin} from "../../../../common/ListUtil";
import {fileHttp} from "../../util/config";
import {getRouterAfter, getRouterPath} from "../../util/WebPath";
import {BaseFileItem} from "./component/BaseFileItem";
import {RCode} from "../../../../common/Result.pojo";
import {PromptEnum} from "../prompts/Prompt";
import {FileMenuData, getFileFormat} from "../../../../common/FileMenuType";
import {useTranslation} from "react-i18next";
import {getFileNameByLocation, getFilesByIndexs, get_open_mode_by_type, use_click_double, use_click_folder, use_file_open, user_click_file} from "./FileUtil";
import {conflict_item, conflict_resolve} from "../../../../common/req/file.req";
import {ConflictPrompt} from "../prompts/ConflictPrompt";
import {new_task_id} from "./component/FileTaskProgress";
import {NotyFail} from "../../util/noty";


export function FileItem(props: FileItemData & { index?: number, itemWidth?: string, disable_mount_color?: boolean }) {
    const [selectList, setSelectList] = useAtom($stroe.selectedFileList);
    const [nowFileList, setNowFileList] = useAtom($stroe.nowFileList);
    const [confirm, set_confirm] = useAtom($stroe.confirm);
    const [file_page, set_file_page] = useAtom($stroe.file_page);

    const [enterKey, setEnterKey] = useAtom($stroe.enterKey);
    const {click_file} = user_click_file();
    const file_open = use_file_open();
    const {t} = useTranslation();

    const navigate = useNavigate();
    let location = useLocation();
    const click_folder = use_click_folder()
    // const match = useMatch('/:pre/file/*');
    // 双击判断：同一 index 在 700ms 内连点两次视为双击（复用通用 hook，消除闭包/竞态问题）
    const {clickDouble} = use_click_double();
    const clickHandler =  (index, name) => {
        const isDouble = clickDouble(index, async () => {
            if (props.type === FileTypeEnum.folder) {
                // 双击文件夹进入
                click_folder(name);
            } else {
               await click_file({
                    name, size: props.origin_size, opt_shell: true, mtime: props.mtime,
                    close: () => file_open(null),
                    // 大文件确认后才真正打开，这里统一写 url，刷新才能恢复
                    on_opened: () => {
                        // .url 文件已在 click_file 里完成跳转，不该把 preview_mode 写进 url
                        if (props.type === FileTypeEnum.url) return;
                        file_open({name, mode: get_open_mode_by_type(props.type)});
                    },
                });
            }
        });
        if (isDouble) return;

        // 单击：选中逻辑
        const select = getByList(selectList, index);
        if (select !== null) {
            // @ts-ignore 取消选择
            setSelectList(getNewDeleteByList(selectList, index))
        } else {
            if (enterKey === "ctrl") {
                // @ts-ignore 选中
                setSelectList([...selectList, index])
            } else if (enterKey === "shift") {
                const {max, min} = getMaxByList(selectList);
                const list: number[] = [];
                if (index >= max) {
                    for (let i = max; i <= index; i++) {
                        list.push(i);
                    }
                } else {
                    for (let i = min; i >= index; i--) {
                        list.push(i);
                    }
                }
                setSelectList(list);
            } else {
                setSelectList([index])
            }
        }
    }

    // 右键功能
    const [showPrompt, setShowPrompt] = useAtom($stroe.showPrompt);


    const handleContextMenu = (event, name, isDir, size) => {
        event.preventDefault();
        event.stopPropagation(); // 阻止事件冒泡
        const pojo = new FileMenuData();
        pojo.path = webPathJoin(getRouterPath(), name)
        pojo.filename = name;
        pojo.x = event.clientX;
        pojo.y = event.clientY;
        pojo.type = isDir ? FileTypeEnum.folder : getFileFormat(name);
        pojo.size = size;
        // 检测：如果右键点击的文件已经在选中列表中，则标记"使用选中列表"
        // 这样在删除等操作时，会删除所有选中的文件，而不仅仅是右键点击的文件
        pojo.useSelectedList = selectList.includes(props.index);
        pojo.share_list = props.share_list;
        setShowPrompt({show: true, type: PromptEnum.FileMenu, overlay: false, data: pojo});
    };
    const draggable_handle = async ( to: string) => {
        const files = getFilesByIndexs(nowFileList, selectList);
        const up_files = files.map(file=>getFileNameByLocation(file.name));
        const to_path = `${getRouterAfter('file',getRouterPath())}/${to}`;

        /** 真正执行移动，每个文件带自己的策略 */
        const do_move = async (per_file_conflict: Record<string, conflict_resolve>) => {
            const rsp = await fileHttp.post('cut', {
                files: up_files,
                to: to_path,
                per_file_conflict,
                task_id: new_task_id(),
            });
            if (rsp.code !== RCode.Success) {
                NotyFail(rsp.message);
                return;
            }
            setSelectList([])
            set_confirm({open:false,handle:null});
            navigate(getRouterPath())
        }

        // 拖拽也走和粘贴一致的流程：先查冲突，有冲突再让用户决定
        const rsp = await fileHttp.post('check/conflict', {files: up_files, to: to_path});
        if (rsp.code === RCode.Success && Array.isArray(rsp.data) && rsp.data.length > 0) {
            // ConflictPrompt 自己维护策略，确认时把结果回写到 latest
            const latest: { items: conflict_item[] } = {items: rsp.data};
            set_confirm({
                open: true,
                title: t("解决冲突"),
                context_div: <ConflictPrompt conflict={rsp.data}
                                             on_change={(items) => { latest.items = items; }}/>,
                handle: async () => {
                    const per_file_conflict: Record<string, conflict_resolve> = {};
                    for (const it of latest.items) {
                        per_file_conflict[it.key] = it.resolve;
                    }
                    await do_move(per_file_conflict);
                }
            })
            return;
        }
        await do_move({});
    }

    return <BaseFileItem extraAttr={{
        onContextMenu: (event) => {
            handleContextMenu(event, props.name, props.type === FileTypeEnum.folder, props.origin_size)
        }
    }} draggable_handle={draggable_handle} name={props.name} index={props.index} mtime={props.mtime} size={props.size} type={props.type}
                         isLink={props.isLink} path={props.path} icon={props.icon} show_mtime={props.show_mtime}
                         mount={props.mount} mount_driver={props.mount_driver} mount_color={props.mount_color}
                         mount_readonly={props.mount_readonly} mount_status={props.mount_status} share_list={props.share_list}
                         disable_mount_color={props.disable_mount_color}
                         click={clickHandler} itemWidth={props.itemWidth}>
    </BaseFileItem>
}
