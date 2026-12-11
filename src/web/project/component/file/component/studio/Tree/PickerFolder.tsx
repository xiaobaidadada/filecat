import React, {useEffect, useState} from "react";
import {FileTree, FileTypeEnum} from "../../../../../../../common/file.pojo";
import {getFileFormat} from "../../../../../../../common/FileMenuType";
import {with_tail_slash} from "../../../../../../../common/ListUtil";
import {Icon} from "../../../../../../meta/component/Button";

/** 目录选择器专用节点：自带展开与加载状态，供 RemotePathPicker 之类的只读选择场景使用。 */
export function PickerFolder(props: FileTree & {
    key: any,
    pre_path: string,
    active_path?: string,
    click?: (pojo: FileTree, set_children: (list: FileTree[]) => void, pre_path: string) => Promise<void>,
    onSelect?: (pojo: FileTree, set_children: (list: FileTree[]) => void, pre_path: string) => void,
    handleContextMenu?: (event, name, path, isDir, toggleExpansion) => void
    fatherNowToggleExpansion?: () => void,
    expand_paths?: string[],
    on_children_loaded?: (pre_path: string, list: FileTree[]) => void,
}): React.JSX.Element {
    {
        const [expanded, setExpanded] = useState(() => Boolean(props.expand_paths?.includes(props.pre_path)));
        const [children, setChildren] = useState<FileTree[]>([]);
        const set_children = (list: FileTree[]) => {
            setChildren(list);
            props.on_children_loaded?.(props.pre_path, list);
        }
        const toggleExpansion = async () => {
            if (props.type === "folder") {
                if (!expanded && props.click && !children) {
                    await props.click(props, set_children, props.pre_path);
                }
                setExpanded(!expanded);
                if (props.onSelect) {
                    props.onSelect(props, set_children, props.pre_path);
                }
            } else {
                if (props.click) {
                    await props.click(props, set_children, props.pre_path);
                }
            }
        };
        const nowToggleExpansion = async (exec_fater_nowToggleExpansion = false) => {
            if (props.type === "folder" && !exec_fater_nowToggleExpansion) {
                await props.click?.(props, set_children, props.pre_path);
            } else {
                props.fatherNowToggleExpansion?.();
            }
        };

        useEffect(() => {
            setChildren(props.children);
        }, [props.children]);
        useEffect(() => {
            const want = Boolean(props.expand_paths?.includes(props.pre_path));
            if (want !== expanded) {
                setExpanded(want);
            }
        }, [props.expand_paths]);
        useEffect(() => {
            if (expanded && props.type === "folder" && props.click) {
                props.click(props, set_children, props.pre_path);
            }
        }, [expanded]);
        return (
            <div className={"studio-item"}>
                <div onClick={toggleExpansion} onContextMenu={(event) => {
                    event.stopPropagation()
                    event.nativeEvent.stopImmediatePropagation()
                    props.handleContextMenu?.(event, props.name, props.pre_path, props.type === FileTypeEnum.folder, nowToggleExpansion)
                }}
                     className={`studio-item-title${props.active_path === props.pre_path ? " studio-item-title--active" : ""}`}>
                    <i className={"material-icons studio-item-title-tag"}
                       data-icon={(expanded ? 'arrow_drop_down' : 'arrow_right')}>{props.type == "file" ? "" : (expanded ? 'arrow_drop_down' : 'arrow_right')}</i>
                    <span className={"file-icons"}>
                        <span
                            data-type={getFileFormat(props.name)}
                            data-dir={props.type === "folder"}
                            aria-label={props.name}
                        >
                           <Icon icon={''} aria_label={props.name}/>
                        </span>
                    </span>
                    <span className={"studio-item-name"}>{props.name}</span>
                </div>
                {expanded && children && (
                    <div style={{marginLeft: 20}}>
                        {children.map((child) => (
                            <PickerFolder key={child.name} type={child.type} size={child.size} click={props.click}
                                          onSelect={props.onSelect} name={child.name}
                                          children={child.children}
                                          pre_path={child.type === FileTypeEnum.folder ? with_tail_slash(`${props.pre_path}${child.name}`) : `${props.pre_path}${child.name}`}
                                          handleContextMenu={props.handleContextMenu}
                                          active_path={props.active_path}
                                          expand_paths={props.expand_paths}
                                          fatherNowToggleExpansion={nowToggleExpansion}
                                          on_children_loaded={props.on_children_loaded}
                            />
                        ))}
                    </div>
                )}
            </div>
        );
    }
}
