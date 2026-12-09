import React, {useEffect, useState} from "react";
import {FileTree, FileTypeEnum} from "../../../../../../../common/file.pojo";
import {getFileFormat} from "../../../../../../../common/FileMenuType";
import {with_tail_slash} from "../../../../../../../common/ListUtil";
import {Icon} from "../../../../../../meta/component/Button";

export function Folder(props: FileTree & {
    key: any,
    pre_path: string,
    /** 当前打开文件的完整路径，与本节点 pre_path 相等时高亮该行 */
    active_path?: string,
    click?: (pojo: FileTree, set_children: (list: FileTree[]) => void, pre_path: string) => Promise<void>,
    /** 仅「选中」不负责展开，用于目录选择器等场景 */
    onSelect?: (pojo: FileTree, set_children: (list: FileTree[]) => void, pre_path: string) => void,
    handleContextMenu?: (event, name, path, isDir, toggleExpansion) => void
    fatherNowToggleExpansion?:()=>void,
    /** 重建后需要恢复展开的目录路径 */
    expand_paths?: string[],
    /** 子项加载完成后的上报，FolderTree 用它建立「路径 → 子项」缓存，供前端搜索使用 */
    on_children_loaded?: (pre_path: string, list: FileTree[]) => void,
}): React.JSX.Element {
    {
        // 这里的pre_path 是以/结尾的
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
                // 目录选择器这类场景需要「点已展开的节点也算选中」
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
                await props.click(props, set_children, props.pre_path);
            } else {
                if(props.fatherNowToggleExpansion) {
                    props.fatherNowToggleExpansion();
                }
            }
        };

        useEffect(() => {
            setChildren(props.children);
        }, [props.children]);
        // 搜索时 expand_paths 会动态变化（把命中的目录自动展开），
        // 但 expanded 原本只在初始化时读一次，这里同步一次。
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
                    if (props.handleContextMenu) {
                        props.handleContextMenu(event, props.name, props.pre_path, props.type === FileTypeEnum.folder, nowToggleExpansion)
                    }
                }}
                     className={`studio-item-title${props.active_path === props.pre_path ? " studio-item-title--active" : ""}`}>
                    <i className={"material-icons studio-item-title-tag"} data-icon={(expanded ? 'arrow_drop_down' : 'arrow_right')}>{props.type == "file" ? "" : (expanded ? 'arrow_drop_down' : 'arrow_right')}</i>
                    {/*<i className={"material-icons"}*/}
                    {/*   aria-label={props.name}*/}
                    {/*   file-type={props.type}>{props.type === "folder" ? "folder" : "text_snippet"}</i>*/}
                    <span className={"file-icons"}>
                        <span
                            data-type={getFileFormat(props.name)}
                            data-dir={props.type === "folder"}
                            aria-label={props.name}
                        >
                           <Icon icon={''} aria_label={props.name} />
                        </span>
                    </span>

                    <span className={"studio-item-name"}>{props.name}</span>
                </div>
                {expanded && children && (
                    <div style={{marginLeft: 20}}>
                        {children.map((child, index) => (
                            <React.Fragment key={index}>
                                {<Folder type={child.type} size={child.size} click={props.click} onSelect={props.onSelect} name={child.name} key={index}
                                         children={child.children} pre_path={child.type === FileTypeEnum.folder ? with_tail_slash(`${props.pre_path}${child.name}`) : `${props.pre_path}${child.name}`}
                                         handleContextMenu={props.handleContextMenu}
                                         active_path={props.active_path}
                                         expand_paths={props.expand_paths}
                                         fatherNowToggleExpansion={nowToggleExpansion}
                                         on_children_loaded={props.on_children_loaded}
                                />}
                            </React.Fragment>
                        ))}
                    </div>
                )}
            </div>
        );
    }
}