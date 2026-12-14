import {FileTree, FileTypeEnum} from "../../../../../../../common/file.pojo";
import {with_tail_slash} from "../../../../../../../common/ListUtil";

/** 目录路径统一以 / 结尾，作为展开集合与子项缓存的 key */
export function dir_key(path: string): string {
    return with_tail_slash(path.replace(/\\/g, "/"));
}

/** 去掉尾斜杠，便于做前缀比较 */
export function trim_slash(path: string): string {
    return path.replace(/\/+$/, "");
}

/** child 是否就是 base 或位于 base 之下 */
export function is_under(child: string, base: string): boolean {
    const c = trim_slash(child);
    const b = trim_slash(base);
    if (!b) return true;
    return c === b || c.startsWith(b + "/");
}

/** 把 target 中位于 old_base 之下的部分搬到 new_base 之下 */
export function move_path(target: string, old_base: string, new_base: string): string {
    const sub = trim_slash(target).slice(trim_slash(old_base).length);
    return trim_slash(new_base) + sub;
}

export interface tree_state {
    /** 根目录下的条目 */
    root: FileTree[];
    /** 已展开目录的路径集合（目录路径带尾斜杠） */
    expanded: Record<string, boolean>;
    /** 已加载子项：目录路径 → 子项列表 */
    loaded: Record<string, FileTree[]>;
}

export const empty_tree_state: tree_state = {root: [], expanded: {}, loaded: {}};

export type tree_action =
    | { type: "root", list: FileTree[], root_dir?: string }
    | { type: "children", path: string, list: FileTree[] }
    | { type: "expand", path: string, open: boolean }
    // 路径整体搬移：重命名与拖动移动共用
    | { type: "move", old_base: string, new_base: string }
    | { type: "reset" };

/** 把某个目录及其所有子孙的 key 从 old_base 搬到 new_base */
function move_keys<T>(map: Record<string, T>, old_base: string, new_base: string): Record<string, T> {
    const next: Record<string, T> = {};
    for (const key of Object.keys(map)) {
        if (is_under(key, old_base)) {
            next[dir_key(move_path(key, old_base, new_base))] = map[key];
        } else {
            next[key] = map[key];
        }
    }
    return next;
}

export function tree_reducer(state: tree_state, action: tree_action): tree_state {
    switch (action.type) {
        case "root":
            // 根目录本身也画成一棵树节点，展开后就是第一层内容
            if (action.root_dir) {
                return {
                    ...state, root: [{
                        name: action.root_dir,
                        type: "folder",
                        children: action.list,
                        size: 0,
                    } as FileTree],
                };
            }
            return {...state, root: action.list};
        case "children": {
            const key = dir_key(action.path);
            return {...state, loaded: {...state.loaded, [key]: action.list}};
        }
        case "expand": {
            const key = dir_key(action.path);
            const expanded = {...state.expanded};
            if (action.open) {
                expanded[key] = true;
            } else {
                delete expanded[key];
            }
            return {...state, expanded};
        }
        case "move": {
            // 路径是唯一身份，搬移后展开集合与已加载缓存跟着换 key，不需要重建整棵树
            return {
                ...state,
                expanded: move_keys(state.expanded, action.old_base, action.new_base),
                loaded: move_keys(state.loaded, action.old_base, action.new_base),
            };
        }
        case "reset":
            return empty_tree_state;
        default:
            return state;
    }
}

/** 取某个目录下已加载的子项；根目录用 root */
export function children_of(state: tree_state, path: string): FileTree[] | undefined {
    if (!trim_slash(path)) return state.root;
    return state.loaded[dir_key(path)];
}

export function is_expanded(state: tree_state, path: string): boolean {
    return Boolean(state.expanded[dir_key(path)]);
}

export function file_path_of(parent_dir: string, item: FileTree): string {
    if (item.type === FileTypeEnum.folder) {
        return dir_key(`${parent_dir}${item.name}`);
    }
    return `${parent_dir}${item.name}`;
}
