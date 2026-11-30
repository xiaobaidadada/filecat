import React, {useRef, useState} from "react";
import {useAtom} from "jotai";
import {useTranslation} from "react-i18next";
import {$stroe} from "../../../../util/store";
import OfficeEditorShell from "../office/OfficeEditorShell";
import CsvPane from "./CsvPane";
import {get_save_path} from "../office/office_util";

/** CSV 编辑器：占满全屏，读取文本后交给表格，保存时写回 */
export default function CsvEditorFull() {
	const {t} = useTranslation();
	const [editor, set_editor] = useAtom($stroe.csv_editor);
	const [dirty, set_dirty] = useState(false);
	const [saving, set_saving] = useState(false);
	const save_ref = useRef<(ok_text: string) => Promise<boolean>>();

	const close = () => {
		const fn = editor.close;
		set_editor({});
		fn?.();
	};

	// 自动保存在 CsvPane 内部统一处理，这里只管手动保存
	const on_save = async (silent = false) => {
		if (!save_ref.current) {
			return false;
		}
		set_saving(true);
		try {
			// 自动保存时不弹成功提示
			return await save_ref.current(silent ? "" : t("保存成功"));
		} finally {
			set_saving(false);
		}
	};

	return (
		<OfficeEditorShell
			name={editor.name}
			dirty={dirty}
			loading={false}
			error={""}
			saving={saving}
			on_save={on_save}
			on_close={close}
		>
			{editor.url && (
				<CsvPane
					url={editor.url}
					save_path={get_save_path(editor.name ?? "")}
					on_dirty={set_dirty}
					bind_save={(fn) => (save_ref.current = fn)}
				/>
			)}
		</OfficeEditorShell>
	);
}
