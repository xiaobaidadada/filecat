/**
 * Word 官方编辑器的框架无关适配层。
 *
 * 产物是独立构建的 ES 模块（docx-editor.js + word-kit-site.css），不参与本项目
 * 的 webpack 构建，避免 Svelte 与 React 依赖冲突。两者都在首次打开时才加载，
 * 且多个实例共享同一次模块请求和同一个 <link>。
 */

/** 编辑器回传给宿主的文件操作，由 React 侧接管。 */
export interface DocxEditorHost {
    open(): void;
    save(): void;
    newDocument(): void;
}

/** 产物 createEditor 返回的实例。 */
interface DocxEditorInstance {
    load(bytes: Uint8Array, file_name: string): Promise<void>;
    toBytes(): Promise<Uint8Array>;
    newDocument(file_name?: string): Promise<void>;
    isDirty(): boolean;
    markSaved(): void;
    destroy(): void;
}

/** 适配层对外暴露的实例。 */
export interface DocxEditor extends DocxEditorInstance {
    /** 挂载完成（或失败、或被销毁）后 resolve。 */
    ready: Promise<void>;
    /** 构造过程中的错误，ready 之后才有意义。 */
    error?: Error;
}

/** 产物模块的导出。 */
interface ProductModule {
    createEditor(container: HTMLElement, host: DocxEditorHost, file_name?: string): DocxEditorInstance;
}

const JS_NAME = "docx-editor.js";
const CSS_NAME = "word-kit-site.css";

/** 模块加载只做一次，失败后清掉缓存放行重试。 */
let module_promise: Promise<ProductModule["createEditor"]> | null = null;

function load_module(): Promise<ProductModule["createEditor"]> {
    if (!module_promise) {
        module_promise = import(/* webpackIgnore: true */ asset_url(JS_NAME))
            .then((mod: ProductModule) => {
                if (typeof mod.createEditor !== "function") {
                    throw new Error("docx 编辑器产物未导出 createEditor");
                }
                return mod.createEditor;
            })
            .catch((e) => {
                module_promise = null;
                throw e;
            });
    }
    return module_promise;
}

/** 样式只插入一个 <link>，并等它真正生效再挂载，避免首帧无样式。 */
function ensure_css(): Promise<void> {
    const existing = document.querySelector<HTMLLinkElement>('link[data-docx-editor="1"]');
    if (existing) {
        return existing.dataset.loaded === "1" ? Promise.resolve() : wait_link(existing);
    }
    const link = document.createElement("link");
    link.rel = "stylesheet";
    link.href = asset_url(CSS_NAME);
    link.dataset.docxEditor = "1";
    const ready = wait_link(link);
    document.head.appendChild(link);
    return ready;
}

function wait_link(link: HTMLLinkElement): Promise<void> {
    if (link.dataset.loaded === "1") {
        return Promise.resolve();
    }
    return new Promise<void>((resolve, reject) => {
        link.addEventListener(
            "load",
            () => {
                link.dataset.loaded = "1";
                resolve();
            },
            { once: true },
        );
        link.addEventListener("error", () => reject(new Error(`样式加载失败: ${link.href}`)), { once: true });
    });
}

/** 产物地址带上全局 base_url，子路径部署时也能取到文件。 */
function asset_url(name: string): string {
    const base = (window as unknown as { Global?: { base_url?: string } }).Global?.base_url ?? "";
    return `${base}/${name}`;
}

/**
 * 在指定容器内创建编辑器实例。
 * 容器尺寸由调用方控制，编辑器会铺满容器。
 *
 * 同步返回 handle，内部异步加载模块再挂载，因此 React 的清理函数可以立刻
 * destroy()：加载途中被销毁时不会挂载任何 DOM。
 */
export function create_docx_editor(container: HTMLElement, host: DocxEditorHost, file_name?: string): DocxEditor {
    let destroyed = false;
    let instance: DocxEditorInstance | null = null;
    let ready_resolve: (() => void) | null = null;

    const ready = new Promise<void>((resolve) => {
        ready_resolve = resolve;
    });

    // 编辑器宿主节点独立一层，避免 Svelte 挂载时清空外部已渲染的内容
    const mount_point = document.createElement("div");
    mount_point.className = "docx-host__mount";
    container.appendChild(mount_point);

    const handle: DocxEditor = {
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
        newDocument: async (name) => {
            await ready;
            if (!instance) {
                throw new Error("编辑器已销毁");
            }
            await instance.newDocument(name);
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
