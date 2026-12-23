import {FileTree, FileTreeList, FileTypeEnum} from "../../../../../../../common/file.pojo";
import {Folder} from "./Folder";
import React, {useMemo, useState} from "react";
import {SearchInput} from "../../../../../../meta/component/SearchInput";
import {with_tail_slash} from "../../../../../../../common/ListUtil";

/** 递归按名称过滤树。保留自身命中或子孙命中的节点（目录要留着才能看到匹配的子孙）。 */
function filter_tree(list: FileTree[], keyword: string, prefix: string, loaded: Record<string, FileTree[]>): FileTree[] {
    const result: FileTree[] = [];
    for (const item of list) {
        if (item.name.toLowerCase().includes(keyword)) {
            result.push(item);
            continue;
        }
        if (item.type === FileTypeEnum.folder) {
            const child_path = with_tail_slash(`${prefix}${item.name}`);
            const children = loaded[child_path];
            if (children && children.length > 0) {
                const matched = filter_tree(children, keyword, child_path, loaded);
                if (matched.length > 0) {
                    result.push({...item, children: matched});
                }
            }
        }
    }
    return result;
}

/** 搜索命中的目录全部展开，否则匹配项藏在折叠目录里看不到 */
function collect_dir_paths(list: FileTree[], prefix: string, out: Record<string, boolean>) {
    for (const item of list) {
        if (item.type !== FileTypeEnum.folder) continue;
        const p = with_tail_slash(`${prefix}${item.name}`);
        out[p] = true;
        if (item.children) collect_dir_paths(item.children, p, out);
    }
}

export function FolderTree(props: {
    /** studio 根目录，目录路径都从这里开始拼 */
    pre_path: string,
    root: FileTree[],
    expanded: Record<string, boolean>,
    loaded: Record<string, FileTree[]>,
    active_path?: string,
    drag_over: string,
    onToggle: (item: FileTree, path: string) => void,
    onOpen: (item: FileTree, path: string) => void,
    onContextMenu: (event, name: string, path: string, isDir: boolean, item: FileTree) => void,
    onDragStart: (event, item: FileTree, path: string) => void,
    onDropOnDir: (target_dir: string) => void,
    onDragOverDir: (target_dir: string) => void,
    onDragEnd: () => void,
}) {
    const [keyword, set_keyword] = useState("");
    const kw = keyword.trim().toLowerCase();

    const show = useMemo(() => {
        if (!kw) {
            return {list: props.root, expanded: props.expanded};
        }
        const filtered = filter_tree(props.root, kw, props.pre_path, props.loaded);
        const expand_map: Record<string, boolean> = {...props.expanded};
        collect_dir_paths(filtered, props.pre_path, expand_map);
        return {list: filtered, expanded: expand_map};
    }, [kw, props.root, props.loaded, props.expanded, props.pre_path]);

    return <>
        <div className={"studio-nav-search"}>
            <SearchInput
                placeholder={"搜索文件"}
                value={keyword}
                onChange={set_keyword}
            />
        </div>
        <div className={"studio-nav-tree"}>
            {kw && show.list.length === 0
                ? <div className={"studio-nav-empty"}>没有匹配项</div>
                : show.list.map((value) => {
                    const path = value.type === FileTypeEnum.folder
                        ? with_tail_slash(`${props.pre_path}${value.name}`)
                        : `${props.pre_path}${value.name}`;
                    return <Folder key={path} item={value} path={path} depth={0}
                                   active_path={props.active_path}
                                   expanded={show.expanded}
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
        </div>
    </>;
}
