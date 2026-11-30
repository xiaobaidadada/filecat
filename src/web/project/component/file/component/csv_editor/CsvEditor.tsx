import React, {useCallback, useEffect, useRef, useState} from "react";
import {EditorState, TextSelection, AllSelection, Transaction} from "prosemirror-state";
import {ResolvedPos} from "prosemirror-model";
import {EditorView} from "prosemirror-view";
import {keymap} from "prosemirror-keymap";
import {history, redo, undo} from "prosemirror-history";
import {baseKeymap} from "prosemirror-commands";
import {
	addColumnAfter,
	addColumnBefore,
	addRowAfter,
	addRowBefore,
	columnResizing,
	deleteColumn,
	deleteRow,
	deleteTable,
	goToNextCell,
	mergeCells,
	splitCell,
	tableEditing,
	toggleHeader,
} from "prosemirror-tables";
import {csv_schema, rows_to_doc, doc_to_rows} from "./csv_schema";
import {parse_csv, stringify_csv} from "./csv_util";
import {MenuSelect} from "../../../../../meta/component/Dashboard";
import {useTranslation} from "react-i18next";
import "prosemirror-view/style/prosemirror.css";
import "prosemirror-tables/style/tables.css";

export interface CsvEditorHandle {
	/** 取当前表格内容序列化成的 CSV 文本 */
	to_csv: () => string;
	/** 内容是否相对上次保存有改动 */
	is_dirty: () => boolean;
	/** 保存成功后调用，清掉脏标记 */
	mark_saved: () => void;
}

interface Props {
	/** 打开时的 CSV 原文 */
	value: string;
	/** 脏状态变化，外部据此决定是否显示保存按钮 */
	on_dirty?: (dirty: boolean) => void;
	/** 把操作句柄交给外部，用于保存 */
	bind_handle?: (handle: CsvEditorHandle) => void;
}

/**
 * CSV 表格编辑器。
 *
 * 表格能力完全来自 prosemirror-tables（与 md 编辑器同一套），
 * 列宽拖拽、Tab 跳格、选中单元格、右键增删行列的交互完全一致。
 * CSV 与文档模型之间的转换在 csv_schema.ts，这里只做挂载与交互。
 */
export default function CsvEditor(props: Props) {
	const {value, on_dirty, bind_handle} = props;
	const {t} = useTranslation();
	const host_ref = useRef<HTMLDivElement>(null);
	const view_ref = useRef<EditorView | null>(null);
	const saved_ref = useRef<string>(value);
	const [menu, set_menu] = useState<{x: number; y: number} | null>(null);

	// 回调存 ref，避免父组件每次渲染都重建编辑器
	const on_dirty_ref = useRef(on_dirty);
	const bind_handle_ref = useRef(bind_handle);
	on_dirty_ref.current = on_dirty;
	bind_handle_ref.current = bind_handle;

	useEffect(() => {
		const host = host_ref.current;
		if (!host) {
			return;
		}

		const view = new EditorView(host, {
			state: EditorState.create({
				doc: rows_to_doc(parse_csv(value)),
				plugins: [
					history(),
					// Tab / Shift+Tab 在单元格间移动，走到最后一格自动新建一行
					keymap({Tab: goToNextCell(1), "Shift-Tab": goToNextCell(-1)}),
					// Ctrl+A 在单元格内只选当前格内容，否则 ProseMirror 会全选整个文档，
					// 输入后整张表被一个单元格替换掉
					keymap({"Mod-a": select_cell_text}),
					keymap({"Mod-z": undo, "Mod-y": redo, "Shift-Mod-z": redo}),
					keymap(baseKeymap),
					columnResizing(),
					tableEditing({allowTableNodeSelection: true}),
				],
			}),
			editable: () => true,
			dispatchTransaction(tr) {
				const next = view.state.apply(tr);
				view.updateState(next);
				if (tr.docChanged) {
					on_dirty_ref.current?.(current_csv(view) !== saved_ref.current);
				}
			},
		});

		view_ref.current = view;
		bind_handle_ref.current?.({
			to_csv: () => current_csv(view),
			is_dirty: () => current_csv(view) !== saved_ref.current,
			mark_saved: () => {
				saved_ref.current = current_csv(view);
			},
		});

		return () => {
			view.destroy();
			view_ref.current = null;
		};
		// value 只作首次挂载的初始内容，切换文件由父组件重建组件
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, []);

	// 单元格内右键：只有点在表格里才弹菜单，点表格外交给浏览器
	const on_context_menu = useCallback((e: React.MouseEvent) => {
		const view = view_ref.current;
		if (!view) {
			return;
		}
		const pos = view.posAtCoords({left: e.clientX, top: e.clientY});
		// 只有点在表格内才接管右键，表格外保持浏览器默认菜单
		if (!pos) {
			return;
		}
		const $pos = view.state.doc.resolve(pos.pos);
		if (find_table_pos($pos) == null) {
			return;
		}
		e.preventDefault();
		set_menu({x: e.clientX, y: e.clientY});
	}, []);

	const run = useCallback((cmd: (state, dispatch) => boolean) => {
		const view = view_ref.current;
		if (!view) {
			return;
		}
		cmd(view.state, view.dispatch);
		view.focus();
		set_menu(null);
	}, []);

	const items = [
		{r: t("在下方插入行"), v: "row_after", cmd: addRowAfter},
		{r: t("在上方插入行"), v: "row_before", cmd: addRowBefore},
		{r: t("删除当前行"), v: "row_del", cmd: deleteRow},
		{r: t("在右侧插入列"), v: "col_after", cmd: addColumnAfter},
		{r: t("在左侧插入列"), v: "col_before", cmd: addColumnBefore},
		{r: t("删除当前列"), v: "col_del", cmd: deleteColumn},
		{r: t("合并单元格"), v: "merge", cmd: mergeCells},
		{r: t("拆分单元格"), v: "split", cmd: splitCell},
		{r: t("切换表头行"), v: "header", cmd: toggleHeader("row")},
		{r: t("删除表格"), v: "table_del", cmd: deleteTable},
	];

	return (
		<div className="csv-editor" onContextMenu={on_context_menu}>
			<div className="csv-editor__mount" ref={host_ref} />
			{menu && (
				<>
					<div className="csv-editor__overlay" onMouseDown={() => set_menu(null)} />
					<MenuSelect
						x={menu.x}
						y={menu.y}
						items={items.map(({r, v}) => ({r, v}))}
						click={(v) => {
							const hit = items.find((it) => it.v === v);
							if (hit) {
								run(hit.cmd);
							}
						}}
					/>
				</>
			)}
		</div>
	);
}

/** 从编辑器当前状态取 CSV 文本 */
function current_csv(view: EditorView): string {
	return stringify_csv(doc_to_rows(view.state.doc));
}

/**
 * 从光标位置向上找最近的表格节点位置，找不到返回 null。
 * prosemirror-tables 的 isInTable 只接受 state（要读表格相关的 plugin state），
 * 这里只需要判断「光标是否落在 table 里」，按节点层级找更直接。
 */
function find_table_pos($pos: ResolvedPos): number | null {
	for (let depth = $pos.depth; depth > 0; depth--) {
		if ($pos.node(depth).type.name === "table") {
			return $pos.before(depth);
		}
	}
	return null;
}

/**
 * Ctrl+A：光标在单元格内时只选中该格内容，避免全选把整张表替换掉。
 * 不在表格内时退回默认的全选文档。
 */
function select_cell_text(state: EditorState, dispatch?: (tr: Transaction) => void): boolean {
	const { $from } = state.selection;
	// 找到最近的单元格节点
	for (let depth = $from.depth; depth > 0; depth--) {
		const node = $from.node(depth);
		if (node.type.name === "table_cell" || node.type.name === "table_header") {
			const start = $from.start(depth);
			const end = $from.end(depth);
			if (dispatch) {
				dispatch(state.tr.setSelection(TextSelection.create(state.doc, start, end)));
			}
			return true;
		}
	}
	if (dispatch) {
		dispatch(state.tr.setSelection(new AllSelection(state.doc)));
	}
	return true;
}
