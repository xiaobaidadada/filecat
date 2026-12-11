import {FileTree, FileTreeList, FileTypeEnum} from "../../../../../../../common/file.pojo";
import {PickerFolder} from "./PickerFolder";
import React, {useCallback, useMemo, useRef, useState} from "react";
import {SearchInput} from "../../../../../../meta/component/SearchInput";

/** 递归按名称过滤树。只过滤已加载的数据；节点自身命中或其子孙命中都保留。 */
function filter_tree(list: FileTree[], keyword: string): FileTree[] {
    const result: FileTree[] = [];
    for (const item of list) {
        if (item.name.toLowerCase().includes(keyword)) {
            result.push(item);
            continue;
        }
        if (item.children && item.children.length > 0) {
            const children = filter_tree(item.children, keyword);
            if (children.length > 0) {
                result.push({...item, children});
            }
        }
    }
    return result;
}

/** 目录选择器用的树：每个节点自己持有展开状态，不含拖拽与重命名。 */
export function FolderTree(props: {
    list: FileTreeList,
    pre_path: string,
    active_path?: string,
    click?: (pojo: FileTree, set_children: (list: FileTree[]) => void, pre_path: string) => Promise<void>,
    onSelect?: (pojo: FileTree, set_children: (list: FileTree[]) => void, pre_path: string) => void,
    handleContextMenu?: (event, name, path, isDir, toggleExpansion) => void,
    fatherNowToggleExpansion?: () => void,
    expand_paths?: string[],
}) {
    const [keyword, set_keyword] = useState("");
    const loaded_ref = useRef<Record<string, FileTree[]>>({});
    const [, force_update] = useState(0);

    const on_children_loaded = useCallback((pre_path: string, list: FileTree[]) => {
        loaded_ref.current[pre_path] = list;
        force_update(v => v + 1);
    }, []);

    const full_tree = useMemo(() => {
        const attach = (items: FileTree[], prefix: string): FileTree[] => {
            return items.map((item) => {
                if (item.type !== FileTypeEnum.folder) return item;
                const p = `${prefix}${item.name}/`;
                const loaded = loaded_ref.current[p];
                const children = loaded ?? item.children;
                return children ? {...item, children: attach(children, p)} : item;
            });
        };
        return attach(props.list ?? [], props.pre_path);
    }, [props.list, props.pre_path, keyword]);

    const search_expand_paths = useMemo(() => {
        if (!keyword) return props.expand_paths;
        const paths: string[] = [...(props.expand_paths ?? [])];
        const walk = (items: FileTree[], prefix: string) => {
            for (const item of items) {
                const p = `${prefix}${item.name}${item.type === FileTypeEnum.folder ? "/" : ""}`;
                if (item.type === FileTypeEnum.folder) {
                    paths.push(p);
                    if (item.children) walk(item.children, p);
                }
            }
        };
        walk(filter_tree(full_tree, keyword), props.pre_path);
        return paths;
    }, [keyword, full_tree, props.pre_path, props.expand_paths]);

    const show_list = useMemo(() => {
        const kw = keyword.trim().toLowerCase();
        if (!kw) return props.list;
        return filter_tree(full_tree, kw);
    }, [keyword, full_tree, props.list]);

    return <>
        <div className={"studio-nav-search"}>
            <SearchInput
                placeholder={"搜索文件"}
                value={keyword}
                onChange={set_keyword}
            />
        </div>
        <div className={"studio-nav-tree"}>
            {keyword.trim() && show_list.length === 0
                ? <div className={"studio-nav-empty"}>没有匹配项</div>
                : show_list.map((value, index) => {
                    return <PickerFolder
                        pre_path={`${props.pre_path}${value.name}${value.type === FileTypeEnum.folder ? "/" : ""}`}
                        key={index} name={value.name} type={value.type}
                        handleContextMenu={props.handleContextMenu}
                        fatherNowToggleExpansion={props.fatherNowToggleExpansion}
                        active_path={props.active_path}
                        expand_paths={search_expand_paths}
                        on_children_loaded={on_children_loaded}
                        children={value.children} click={props.click} onSelect={props.onSelect} size={value.size}/>;
                })}
        </div>
    </>;
}
