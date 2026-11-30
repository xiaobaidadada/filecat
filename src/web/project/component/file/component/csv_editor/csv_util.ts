/**
 * CSV 解析与序列化。
 *
 * 只按 RFC 4180 处理引号、逗号、换行，不猜分隔符也不猜编码：
 * 分隔符固定逗号，编码固定 UTF-8（与项目其他编辑器一致）。
 */

/** 解析结果：二维字符串数组，已去掉行尾的完全空行。 */
export type CsvRows = string[][];

/**
 * 把 CSV 文本解析成二维数组。
 *
 * 规则：
 * - 字段被双引号包住时，内部的逗号、换行、双引号都是内容
 * - 双引号内的 "" 表示一个真正的双引号
 * - CRLF / LF / CR 都当行分隔
 */
export function parse_csv(text: string): CsvRows {
	// 去掉 BOM，否则首格会带一个不可见字符
	let s = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
	const rows: CsvRows = [];
	let row: string[] = [];
	let field = "";
	let in_quotes = false;
	let i = 0;

	while (i < s.length) {
		const ch = s[i];

		if (in_quotes) {
			if (ch === '"') {
				// "" 是一个转义的双引号
				if (s[i + 1] === '"') {
					field += '"';
					i += 2;
					continue;
				}
				in_quotes = false;
				i++;
				continue;
			}
			field += ch;
			i++;
			continue;
		}

		if (ch === '"') {
			in_quotes = true;
			i++;
			continue;
		}

		if (ch === ",") {
			row.push(field);
			field = "";
			i++;
			continue;
		}

		if (ch === "\r" || ch === "\n") {
			row.push(field);
			rows.push(row);
			row = [];
			field = "";
			// CRLF 当作一个分隔
			i += ch === "\r" && s[i + 1] === "\n" ? 2 : 1;
			continue;
		}

		field += ch;
		i++;
	}

	// 最后一行没有换行结尾时补上
	if (field !== "" || row.length > 0) {
		row.push(field);
		rows.push(row);
	}

	return trim_trailing_empty_rows(rows);
}

/** 去掉末尾的完全空行（只有一个空字段），避免保存时凭空多出空行。 */
function trim_trailing_empty_rows(rows: CsvRows): CsvRows {
	let end = rows.length;
	while (end > 0 && rows[end - 1].length === 1 && rows[end - 1][0] === "") {
		end--;
	}
	return end === rows.length ? rows : rows.slice(0, end);
}

/**
 * 二维数组转 CSV 文本。
 *
 * 只有含逗号、双引号、换行的字段才加引号，其余原样输出，
 * 保证「原样保存」的文件读进来再写出去不产生无谓的引号。
 */
export function stringify_csv(rows: CsvRows): string {
	return rows.map((row) => row.map(escape_field).join(",")).join("\n");
}

function escape_field(value: string): string {
	if (!/[",\r\n]/.test(value)) {
		return value;
	}
	return `"${value.replace(/"/g, '""')}"`;
}

/** 把各行补齐到同样的列数，保证转成表格时是个规整的矩形。 */
export function normalize_rows(rows: CsvRows): CsvRows {
	const width = rows.reduce((max, row) => Math.max(max, row.length), 0);
	if (width === 0) {
		return [];
	}
	return rows.map((row) => {
		if (row.length === width) {
			return row;
		}
		const filled = row.slice();
		while (filled.length < width) {
			filled.push("");
		}
		return filled;
	});
}
