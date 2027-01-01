import React, {useEffect, useRef, useState} from "react";
import {fileHttp} from "../../../../util/config";
import {Http} from "../../../../util/http";
import {NotyFail, NotySuccess} from "../../../../util/noty";
import {use_editor_auto_save} from "../../../../util/editor_auto_save";
import {EditorAutoSaveEnum} from "../../../../../../common/req/user.req";
import CsvEditor, {CsvEditorHandle} from "./CsvEditor";
import {encode_path} from "../office/office_util";

interface Props {
	/** 文件下载地址 */
	url: string;
	/** 保存路径（相对用户根目录，已解码） */
	save_path: string;
	/** 脏状态变化 */
	on_dirty?: (dirty: boolean) => void;
	/** 把保存方法交给外部 */
	bind_save?: (fn: (ok_text: string) => Promise<boolean>) => void;
}

/**
 * CSV 内容：读取文本 → 表格编辑器；保存时写回文本。
 * 只负责内容与文件读写，外壳由调用方提供（全屏编辑器 / Studio 内嵌各用各的）。
 */
export default function CsvPane(props: Props) {
	const {url, save_path, on_dirty, bind_save} = props;
	const [text, set_text] = useState<string | null>(null);
	const [error, set_error] = useState("");
	const [dirty, set_dirty] = useState(false);
	const handle_ref = useRef<CsvEditorHandle | null>(null);
	const dirty_ref = useRef(false);
	dirty_ref.current = dirty;

	// 保存：手动与自动共用。成功时不弹提示，由调用方决定
	const do_save = async (): Promise<boolean> => {
		const handle = handle_ref.current;
		if (!handle) {
			return false;
		}
		const rsq = await fileHttp.post(`save`, {path: encode_path(save_path), context: handle.to_csv()});
		if (rsq.code !== 0) {
			NotyFail(rsq.message ?? "保存失败");
			return false;
		}
		handle.mark_saved();
		set_dirty(false);
		on_dirty?.(false);
		return true;
	};

	// Studio 内嵌时由这里自动保存；全屏编辑器自己也有 hook，两者不会同时存在
	use_editor_auto_save(EditorAutoSaveEnum.csv, () => dirty_ref.current, () => do_save());

	useEffect(() => {
		let alive = true;
		set_error("");
		set_text(null);
		Http.get_bytes_url(url)
			.then((bytes) => {
				if (!alive) {
					return;
				}
				// CSV 是纯文本，按 UTF-8 解出即可
				set_text(new TextDecoder("utf-8").decode(bytes));
			})
			.catch((e: any) => {
				if (alive) {
					set_error(String(e?.message ?? e));
				}
			});
		return () => {
			alive = false;
		};
	}, [url]);

	useEffect(() => {
		bind_save?.(async (ok_text: string) => {
			const ok = await do_save();
			if (ok && ok_text) {
				NotySuccess(ok_text);
			}
			return ok;
		});
	}, [save_path, bind_save]);

	if (error) {
		return <div className="office-editor__tip office-editor__tip--error">{error}</div>;
	}
	if (text === null) {
		return <div className="office-editor__tip">loading</div>;
	}
	return (
		<CsvEditor
			value={text}
			on_dirty={(d) => {
				set_dirty(d);
				on_dirty?.(d);
			}}
			bind_handle={(h) => {
				handle_ref.current = h;
			}}
		/>
	);
}
