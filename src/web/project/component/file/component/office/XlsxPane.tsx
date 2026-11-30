import React, {useEffect, useRef, useState} from "react";
import {fetch_bytes, write_back} from "./office_util";
import {create_xlsx_editor, XlsxEditor, XlsxEditorHost} from "./XlsxEditorAdapter";
import {fileHttp} from "../../../../util/config";

interface Props {
    /** 源文件下载地址 */
    url: string;
    /** 文件路径（保存用） */
    save_path: string;
    /** 脏标记变化（用于外部决定是否显示保存按钮） */
    on_dirty?: (dirty: boolean) => void;
    /** 把保存方法交给外部（Studio 的 Header 保存按钮调用） */
    bind_save?: (fn: (ok_text: string) => Promise<boolean>) => void;
    /** 把视图状态读写交给外部 */
    bind_view?: (handle: {
        get_state: () => {sheet: number, scroll_left: number, scroll_top: number};
        set_state: (s: {sheet?: number, scroll_left?: number, scroll_top?: number}) => void;
    }) => void;
}

/**
 * xlsx 表格内容：读取字节 → 官方编辑器；保存时写回。
 * 只负责内容与文件读写，外壳由调用方提供（全屏编辑器 / Studio 内嵌各用各的）。
 */
export default function XlsxPane(props: Props) {
    const {url, save_path: raw_save_path, on_dirty, bind_save} = props;
    // Studio 传入的路径可能以 / 开头（如 /a.xlsx），而写回接口要的是相对用户根目录的路径
    const save_path = raw_save_path.startsWith("/") ? raw_save_path.slice(1) : raw_save_path;
    // Studio 拼的 url 用的是带前导 / 的路径，下载接口会 404，这里按 save_path 重新生成
    const download_url = save_path ? fileHttp.getDownloadUrl(encodeURIComponent(save_path)) : url;

    const [error, set_error] = useState("");
    const [ready, set_ready] = useState(false);
    const host_ref = useRef<HTMLDivElement>(null);
    const editor_ref = useRef<XlsxEditor | null>(null);
    // 每次加载递增，用于丢弃过期的异步结果
    const load_seq_ref = useRef(0);

    // 保存：从编辑器取字节再写回，成功后清掉脏标记
    useEffect(() => {
        bind_save?.(async (ok_text: string) => {
            const editor = editor_ref.current;
            if (!editor) {
                return false;
            }
            const out = await editor.toBytes();
            const ok = await write_back(save_path, out, ok_text);
            if (ok) {
                editor.markSaved();
                on_dirty?.(false);
            }
            return ok;
        });
    }, [save_path, bind_save, on_dirty]);

    // 创建编辑器并按 url 加载，url 变化时重新加载
    useEffect(() => {
        if (!url) {
            return;
        }
        const host = host_ref.current;
        if (!host) {
            return;
        }
        let alive = true;
        const seq = ++load_seq_ref.current;

        set_error("");
        set_ready(false);
        on_dirty?.(false);

        const editor_host: XlsxEditorHost = {
            // 文件由调用方决定，编辑器内的「打开」不可用
            open: () => undefined,
            save: () => {
                void (async () => {
                    const e = editor_ref.current;
                    if (!e) {
                        return;
                    }
                    const out = await e.toBytes();
                    if (await write_back(save_path, out, "")) {
                        e.markSaved();
                        on_dirty?.(false);
                    }
                })();
            },
            saveAs: () => undefined,
            // 新建空白工作簿：换掉文档并标脏，保存时仍写回当前 save_path
            newWorkbook: () => {
                void (async () => {
                    const e = editor_ref.current;
                    if (!e) {
                        return;
                    }
                    await e.newWorkbook(file_name_of(save_path));
                    on_dirty?.(true);
                })();
            },
            print: () => window.print(),
        };

        const editor = create_xlsx_editor(host, editor_host, file_name_of(save_path));
        editor_ref.current = editor;

        void (async () => {
            try {
                await editor.ready;
                if (!alive || seq !== load_seq_ref.current) {
                    return;
                }
                if (editor.error) {
                    set_error(editor.error.message);
                    return;
                }
                const bytes = await fetch_bytes(download_url);

                if (!alive || seq !== load_seq_ref.current) {
                    return;
                }
                await editor.load(bytes, file_name_of(save_path));
                if (!alive || seq !== load_seq_ref.current) {
                    return;
                }
                set_ready(true);
            } catch (e: any) {
                if (alive && seq === load_seq_ref.current) {
                    set_error(String(e?.message ?? e));
                }
            }
        })();

        return () => {
            alive = false;
            editor_ref.current = null;
            editor.destroy();
        };
    }, [download_url, save_path, on_dirty]);

    if (error) {
        return <div className="office-editor__tip office-editor__tip--error">{error}</div>;
    }
    return (
        <div className="xlsx-host" ref={host_ref}>
            {!ready && <div className="office-editor__tip">读取中…</div>}
        </div>
    );
}

/** 从保存路径里取文件名，用于编辑器标题栏 */
function file_name_of(path: string): string {
    const i = path.lastIndexOf("/");
    return i < 0 ? path : path.slice(i + 1);
}
