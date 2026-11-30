import {Schema, NodeSpec, Node as PmNode} from "prosemirror-model";
import {tableNodes} from "prosemirror-tables";
import {CsvRows} from "./csv_util";

/**
 * CSV 编辑器的文档模型。
 *
 * 只保留表格需要的节点，schema 越窄越好：
 * 单元格里只允许段落和文字，避免用户误输入标题、代码块等 CSV 存不下的结构。
 *
 * 表格节点直接复用 prosemirror-tables 的官方定义，与 md 编辑器是同一套，
 * 因此列宽拖拽、Tab 跳格、选中单元格这些交互开箱即用。
 */

const table_node_specs = tableNodes({
	tableGroup: "block",
	cellContent: "paragraph",
	cellAttributes: {},
}) as Record<string, NodeSpec>;

const nodes: Record<string, NodeSpec> = {
	// 文档下固定一个表格：CSV 只有表格一种结构
	doc: {content: "table"},
	paragraph: {
		content: "text*",
		group: "block",
		parseDOM: [{tag: "p"}],
		toDOM() {
			return ["p", 0];
		},
	},
	text: {group: "inline"},
	...table_node_specs,
};

/** 单元格里没有 mark，CSV 也表达不了富文本。 */
const marks: Record<string, never> = {} as Record<string, never>;

export const csv_schema = new Schema({nodes, marks});

/**
 * 二维数组转 ProseMirror 文档。
 *
 * 首行当作表头（table_header），其余为普通单元格（table_cell），
 * 与「CSV 第一行一般是字段名」的常见约定一致。
 */
export function rows_to_doc(rows: CsvRows): PmNode {
	const {doc, table, table_row, paragraph, table_header, table_cell} = csv_schema.nodes;

	const make_table = (data: CsvRows) => {
		const table_rows = data.map((row, row_index) => {
			const type = row_index === 0 ? table_header : table_cell;
			const cells = row.map((value) =>
				type.create(null, paragraph.create(null, value ? csv_schema.text(value) : undefined)),
			);
			return table_row.create(null, cells);
		});
		return table.create(null, table_rows);
	};

	// EditorState 要的是 doc 节点，不能直接给 table
	if (rows.length === 0) {
		// 空文件给一个 1×1 表格，保证 doc 的 content 约束满足
		return doc.create(null, make_table([[""]]));
	}
	return doc.create(null, make_table(rows));
}

/**
 * ProseMirror 文档转二维数组。
 *
 * 单元格内可能有多个段落（粘贴多行时产生），用 \n 连接后交给
 * stringify_csv 加引号，读回来仍是同一个单元格。
 */
export function doc_to_rows(doc: PmNode): CsvRows {
	const rows: CsvRows = [];
	// doc 下只有一个 table
	const table = doc.firstChild;
	if (!table) {
		return rows;
	}
	table.forEach((row) => {
		if (row.type.name !== "table_row") {
			return;
		}
		const cells: string[] = [];
		row.forEach((cell) => {
			const lines: string[] = [];
			cell.forEach((block) => {
				lines.push(block.textContent);
			});
			cells.push(lines.join("\n"));
		});
		rows.push(cells);
	});
	return rows;
}
