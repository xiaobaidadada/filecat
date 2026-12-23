import React from "react";
import {FileTree, FileTypeEnum} from "../../../../../../../common/file.pojo";
import {getFileFormat} from "../../../../../../../common/FileMenuType";
import {with_tail_slash} from "../../../../../../../common/ListUtil";
import {Icon} from "../../../../../../meta/component/Button";

/** 一次渲染整棵已加载的树。节点不持有任何状态：展开集合与子项缓存都由外部 tree_state 提供，路径即身份。 */
export function Folder(props: {
    key?: React.Key,
    item: FileTree,
    /** 当前节点完整路径，目录带尾斜杠 */
    path: string,
    /** 层级深度，用于缩进（缩进用 padding 而不是嵌套 margin，高亮背景才能盖满整行） */
    depth: number,
    active_path?: string,
    expanded: Record<string, boolean>,
    loaded: Record<string, FileTree[]>,
    /** 拖动经过的目录路径，用于高亮放置目标 */
    drag_over: string,
    onToggle: (item: FileTree, path: string) => void,
    onOpen: (item: FileTree, path: string) => void,
    onContextMenu: (event, name: string, path: string, isDir: boolean, item: FileTree) => void,
    onDragStart: (event, item: FileTree, path: string) => void,
    onDropOnDir: (target_dir: string) => void,
    onDragOverDir: (target_dir: string) => void,
    onDragEnd: () => void,
}): React.JSX.Element {
    const is_dir = props.item.type === FileTypeEnum.folder;
    const is_open = is_dir && props.expanded[props.path] === true;
    const child_list = props.loaded[props.path];
    const is_drop_target = is_dir && props.drag_over === props.path;

    return <div className={"studio-item" + (is_drop_target ? " studio-item--drop" : "")}>
        <div className={`studio-item-title${props.active_path === props.path ? " studio-item-title--active" : ""}`}
             style={{paddingLeft: props.depth * 20}}
             draggable={true}
             onDragStart={(e) => props.onDragStart(e, props.item, props.path)}
             onDragEnd={props.onDragEnd}
             onDragOver={(e) => {
                 if (!is_dir) return;
                 e.preventDefault();
                 e.stopPropagation();
                 e.dataTransfer.dropEffect = "move";
                 props.onDragOverDir(props.path);
             }}
             onDragLeave={(e) => {
                 if (!is_dir) return;
                 props.onDragOverDir("");
             }}
             onDrop={(e) => {
                 if (!is_dir) return;
                 e.preventDefault();
                 e.stopPropagation();
                 props.onDropOnDir(props.path);
             }}
             onClick={() => {
                 if (is_dir) {
                     props.onToggle(props.item, props.path);
                 } else {
                     props.onOpen(props.item, props.path);
                 }
             }}
             onContextMenu={(event) => {
                 event.stopPropagation();
                 event.nativeEvent.stopImmediatePropagation();
                 props.onContextMenu(event, props.item.name, props.path, is_dir, props.item);
             }}>
            <i className={"material-icons studio-item-title-tag"}
               data-icon={is_dir ? (is_open ? 'arrow_drop_down' : 'arrow_right') : ''}>
                {is_dir ? (is_open ? 'arrow_drop_down' : 'arrow_right') : ''}
            </i>
            <span className={"file-icons"}>
                <span
                    data-type={getFileFormat(props.item.name)}
                    data-dir={is_dir}
                    aria-label={props.item.name}
                >
                   <Icon icon={''} aria_label={props.item.name}/>
                </span>
            </span>
            <span className={"studio-item-name"}>{props.item.name}</span>
        </div>
        {is_open && child_list && (
            <>
                {child_list.map((child) => {
                    const child_path = child.type === FileTypeEnum.folder
                        ? with_tail_slash(`${props.path}${child.name}`)
                        : `${props.path}${child.name}`;
                    return <Folder key={child_path} item={child} path={child_path}
                                   depth={props.depth + 1}
                                   active_path={props.active_path}
                                   expanded={props.expanded}
                                   loaded={props.loaded}
                                   drag_over={props.drag_over}
                                   onToggle={props.onToggle}
                                   onOpen={props.onOpen}
                                   onContextMenu={props.onContextMenu}
                                   onDragStart={props.onDragStart}
                                   onDropOnDir={props.onDropOnDir}
                                   onDragOverDir={props.onDragOverDir}
                                   onDragEnd={props.onDragEnd}/>;
                })}
            </>
        )}
    </div>;
}
