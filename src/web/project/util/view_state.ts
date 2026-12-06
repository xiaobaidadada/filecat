/**
 * Studio 编辑器的浏览状态缓存（滚动位置、光标、画布缩放/平移等）。
 *
 * 切换文件时编辑器会用 key={edit_file_path} 强制重建，视图状态必然丢失，
 * 这里按「文件路径 + 编辑器类型」把状态存到 localStorage，重建后再还原。
 *
 * 另外还记一份「最近打开的文件路径」，供 Studio 页面刷新后自动重新打开。
 *
 * 只存浏览状态，不存文档内容。
 */

const STORAGE_KEY = 'filecat_studio_view_state';

/** 编辑器类型，用于隔离同路径下不同编辑器的状态 */
export type ViewStateKind = 'ace' | 'draw' | 'mind' | 'timeline' | 'md' | 'excel' | 'docx' | 'pptx';

/** 通用视图状态，各编辑器只填自己关心的字段 */
export type ViewState = {
    /** 滚动位置：Ace 的行列、MD 的 scrollTop、Excel 的滚动偏移等 */
    scroll?: number;
    row?: number;
    column?: number;
    /** 画布类编辑器的缩放与平移 */
    zoom?: number;
    scroll_x?: number;
    scroll_y?: number;
    /** 表格类编辑器的当前 sheet 下标 */
    sheet?: number;
};

type StateMap = Record<string, ViewState>;

/**
 * filecat_studio_view_state 的整体结构。
 * states 是按文件存的浏览状态，last_file 是最近打开的文件路径 —— 二者同一个 key，
 * 但清理时机不同：退出 Studio 要清 states（浏览位置有意义），last_file 得留着供下次刷新恢复。
 */
type Store = {
    states: StateMap;
    last_file?: string;
    nav_content?: string;
};

/** key = `${kind}::${path}`，避免同一路径不同类型编辑器互相覆盖 */
function make_key(kind: ViewStateKind, path: string): string {
    return `${kind}::${path}`;
}

function read_store(): Store {
    try {
        const raw = localStorage.getItem(STORAGE_KEY);
        if (!raw) {
            return {states: {}};
        }
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== 'object') {
            return {states: {}};
        }
        return {
            ...parsed,
            states: parsed.states && typeof parsed.states === 'object' ? parsed.states as StateMap : {},
            last_file: parsed.last_file
        };
    } catch (e) {
        return {states: {}};
    }
}

function write_store(store: Store): void {
    try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(store));
    } catch (e) {
        // localStorage 满或被禁用时静默失败，浏览状态丢失不影响编辑
    }
}

/** 读取某个文件的浏览状态 */
export function get_view_state(kind: ViewStateKind, path: string): ViewState | undefined {
    if (!path) {
        return undefined;
    }
    return read_store().states[make_key(kind, path)];
}

/** 写入某个文件的浏览状态 */
export function set_view_state(kind: ViewStateKind, path: string, state: ViewState): void {
    if (!path) {
        return;
    }
    const store = read_store();
    store.states[make_key(kind, path)] = state;
    write_store(store);
}

/** 清掉某个文件的浏览状态（文件被删除等场景可用） */
export function clear_view_state(kind: ViewStateKind, path: string): void {
    const store = read_store();
    const key = make_key(kind, path);
    if (key in store.states) {
        delete store.states[key];
        write_store(store);
    }
}

/** 清空浏览状态（Studio 退出时调用）。保留 last_file，下次刷新才能恢复上次打开的文件 */
export function clear_all_view_state(): void {
    const store = read_store();
    write_store({states: {}, last_file: store.last_file});
}


export function get_read_store_data() {
    return read_store();
}

/** 记录当前打开的文件路径，传空串表示清除 */
export function set_last_open_file(path: string): void {
    const store = read_store();
    store.last_file = path || undefined;
    write_store(store);
}

export function set_store_nav_content(nav_content?: string): void {
    const store = read_store();
    store.nav_content = nav_content || undefined;
    write_store(store);
}