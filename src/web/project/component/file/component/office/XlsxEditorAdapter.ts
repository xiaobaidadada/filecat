/**
 * @office-kit/xlsx 官方编辑器的框架无关适配层。
 *
 * 产物是独立构建的 ES 模块（xlsx-editor.js + xlsx-site.css），不参与本项目
 * 的 webpack 构建，避免 React 与 Svelte 依赖互相干扰。
 */

/** 编辑器发起的文件操作，全部转交给宿主处理。 */
export interface XlsxEditorHost {
    open: () => void;
    save: () => void;
    saveAs: () => void;
    newWorkbook: () => void;
    print: () => void;
}

/** 适配层对外暴露的实例，方法名与产物保持一致。 */
export interface XlsxEditor {
    /** 挂载完成（或失败、或被销毁）后 resolve。 */
    ready: Promise<void>;
    /** 构造过程中的错误，ready 之后才有意义。 */
    error?: Error;
    load: (bytes: Uint8Array, file_name: string) => Promise<void>;
    toBytes: () => Promise<Uint8Array>;
    /** 换成空白工作簿，结果处于未保存状态。 */
    newWorkbook: (file_name?: string) => Promise<void>;
    isDirty: () => boolean;
    markSaved: () => void;
    destroy: () => void;
}

/** xlsx-editor.js 导出的工厂函数形态。 */
type CreateEditor = (container: HTMLElement, host: XlsxEditorHost, file_name?: string) => XlsxEditor;

import {Global} from "../../../../util/global";

/**
 * 后端静态资源按 path.basename(originalUrl) 查文件（见 main.ts），
 * 所以产物必须放在 dist 根目录，URL 不能带子目录。
 */
const JS_NAME = "xlsx-editor.js";
const CSS_NAME = "xlsx-site.css";

/** 拼上部署前缀，支持 base_url 子路径部署。 */
function asset_url(name: string): string {
    return `${Global.base_url}/${name}`;
}

let module_promise: Promise<CreateEditor> | null = null;

/**
 * 加载编辑器模块，同一页面只会真正拉取一次。
 * 失败时清空缓存，允许调用方重试。
 */
function load_module(): Promise<CreateEditor> {
    if (!module_promise) {
        module_promise = import(/* webpackIgnore: true */ asset_url(JS_NAME)).then((m: {createEditor: CreateEditor}) => {
            if (typeof m.createEditor !== "function") {
                throw new Error("xlsx-editor.js 未导出 createEditor");
            }
            return m.createEditor;
        }).catch((e) => {
            module_promise = null;
            throw e;
        });
    }
    return module_promise;
}

/** 注入样式表，已存在时直接复用。 */
function ensure_css(): Promise<void> {
    const existing = document.querySelector<HTMLLinkElement>(`link[data-xlsx-editor="1"]`);
    if (existing) {
        return existing.dataset.loaded === "1" ? Promise.resolve() : wait_link(existing);
    }
    const link = document.createElement("link");
    link.rel = "stylesheet";
    link.href = asset_url(CSS_NAME);
    link.dataset.xlsxEditor = "1";
    const ready = wait_link(link);
    document.head.appendChild(link);
    return ready;
}

function wait_link(link: HTMLLinkElement): Promise<void> {
    if (link.dataset.loaded === "1") {
        return Promise.resolve();
    }
    return new Promise((resolve, reject) => {
        link.addEventListener("load", () => {
            link.dataset.loaded = "1";
            resolve();
        }, {once: true});
        link.addEventListener("error", () => reject(new Error("xlsx-site.css 加载失败")), {once: true});
    });
}

/**
 * 在指定容器内创建编辑器实例。
 * 容器尺寸由调用方控制，编辑器会铺满容器。
 *
 * 同步返回 handle，内部异步加载模块再挂载。所以调用方拿到 handle 后
 * 可以立刻在 React 的清理函数里 destroy()：加载途中被销毁时不会挂载
 * 任何 DOM，加载完成后被销毁时只保留一份空壳。
 */
export function create_xlsx_editor(container: HTMLElement, host: XlsxEditorHost, file_name?: string): XlsxEditor {
    let destroyed = false;
    let instance: XlsxEditor | null = null;
    let ready_resolve: (() => void) | null = null;

    /** 供调用方等待挂载完成后再 load。 */
    const ready = new Promise<void>((resolve) => {
        ready_resolve = resolve;
    });

    // 编辑器宿主节点独立一层，避免 Svelte 挂载时清空外部已渲染的内容
    const mount_point = document.createElement("div");
    mount_point.className = "xlsx-host__mount";
    container.appendChild(mount_point);

    const handle: XlsxEditor = {
        ready,
        load: async (bytes, name) => {
            await ready;
            if (!instance) {
                throw new Error("编辑器已销毁");
            }
            await instance.load(bytes, name);
        },
        toBytes: async () => {
            await ready;
            if (!instance) {
                throw new Error("编辑器已销毁");
            }
            return instance.toBytes();
        },
        newWorkbook: async (name) => {
            await ready;
            if (!instance) {
                throw new Error("编辑器已销毁");
            }
            await instance.newWorkbook(name);
        },
        isDirty: () => !!instance && instance.isDirty(),
        markSaved: () => instance?.markSaved(),
        destroy: () => {
            destroyed = true;
            if (instance) {
                instance.destroy();
                instance = null;
            }
            mount_point.remove();
            ready_resolve?.();
        },
    };

    void (async () => {
        try {
            const [create_editor] = await Promise.all([load_module(), ensure_css()]);
            // 加载期间组件已卸载：不再挂载，避免残留实例
            if (destroyed) {
                return;
            }
            instance = create_editor(mount_point, host, file_name);
        } catch (e) {
            handle.error = e instanceof Error ? e : new Error(String(e));
        } finally {
            ready_resolve?.();
        }
    })();

    return handle;
}
