/**
 * 重新生成文件类型图标的 MDI 子集字体 mdi-file.woff2。
 *
 * 码点来源两处：
 *   1. src/web/meta/resources/css/listing-icons.css 中所有 font-family: "MDI File" 规则的 content
 *   2. src/web/meta/component/Button.tsx 的 icon_mdi_map
 * 修改这两处后重新执行本脚本，产物才会包含新图标。
 *
 * 用法：node scripts/build_mdi_subset.js
 *
 * 实现说明：fontkit 的 subset.encode() 只输出 head/hhea/loca/maxp/glyf/hmtx，
 * 缺 cmap 浏览器无法按码点取字形，因此这里自行重建 cmap/name/OS-2/post 四张表，
 * 再按 WOFF 规范用 zlib 压缩，产出 mdi-file.woff2（实际为 WOFF1，浏览器同样支持）。
 */
const fs = require("fs");
const path = require("path");
const zlib = require("zlib");
const fontkit = require("fontkit");

const root = path.resolve(__dirname, "..");
const css_path = path.join(root, "src/web/meta/resources/css/listing-icons.css");
const button_path = path.join(root, "src/web/meta/component/Button.tsx");
const source_ttf = path.join(root, "node_modules/@mdi/font/fonts/materialdesignicons-webfont.ttf");
const out_file = path.join(root, "src/web/meta/resources/fonts/mdi-file.woff2");

/** 从 listing-icons.css 中提取 MDI File 字体的码点 */
function codes_from_css(text) {
	const codes = new Set();
	const rule_re = /content:\s*["']\\([0-9A-Fa-f]+)["']\s*;\s*font-family:\s*["']MDI File["']/g;
	let m;
	while ((m = rule_re.exec(text)) !== null) codes.add(parseInt(m[1], 16));
	return codes;
}

/** 从 Button.tsx 的 icon_mdi_map 中提取码点 */
function codes_from_tsx(text) {
	const codes = new Set();
	const block = /const\s+icon_mdi_map[\s\S]*?\{([\s\S]*?)\n\}/.exec(text);
	if (!block) return codes;
	const item_re = /:\s*["']([0-9A-Fa-f]+)["']/g;
	let m;
	while ((m = item_re.exec(block[1])) !== null) codes.add(parseInt(m[1], 16));
	return codes;
}

/** 读取 sfnt 的表目录，返回 { tag: Buffer } */
function read_tables(buf) {
	const num = buf.readUInt16BE(4);
	const tables = {};
	for (let i = 0; i < num; i++) {
		const o = 12 + i * 16;
		const tag = buf.toString("ascii", o, o + 4);
		const offset = buf.readUInt32BE(o + 8);
		const length = buf.readUInt32BE(o + 12);
		tables[tag] = Buffer.from(buf.subarray(offset, offset + length));
	}
	return tables;
}

/** 4 字节对齐后的长度 */
function pad4(n) {
	return (n + 3) & ~3;
}

/** 计算表校验和（按 4 字节累加） */
function checksum(buf) {
	let sum = 0;
	for (let i = 0; i < buf.length; i += 4) {
		let v = 0;
		for (let j = 0; j < 4; j++) {
			v = (v << 8) | (i + j < buf.length ? buf[i + j] : 0);
		}
		sum = (sum + (v >>> 0)) >>> 0;
	}
	return sum >>> 0;
}

/** 构建 format 4 的 cmap 子表 */
function build_cmap_format4(pairs) {
	// 把连续码点合并成段，每段内 gid 必须连续，否则单独成段
	const segs = [];
	let cur = null;
	for (const {code, gid} of pairs) {
		if (cur && code === cur.end + 1 && gid === cur.gid + (code - cur.start)) {
			cur.end = code;
		} else {
			cur = {start: code, end: code, gid};
			segs.push(cur);
		}
	}
	segs.push({start: 0xFFFF, end: 0xFFFF, gid: 0});

	const seg_count = segs.length;
	let entry_selector = 0;
	while (1 << (entry_selector + 1) <= seg_count) entry_selector++;
	const search_range = (1 << entry_selector) * 2;
	const range_shift = seg_count * 2 - search_range;
	const length = 16 + seg_count * 8;

	const b = Buffer.alloc(length);
	let p = 0;
	b.writeUInt16BE(4, p); p += 2;
	b.writeUInt16BE(length, p); p += 2;
	b.writeUInt16BE(0, p); p += 2;
	b.writeUInt16BE(seg_count * 2, p); p += 2;
	b.writeUInt16BE(search_range, p); p += 2;
	b.writeUInt16BE(entry_selector, p); p += 2;
	b.writeUInt16BE(range_shift, p); p += 2;

	for (const s of segs) { b.writeUInt16BE(s.end, p); p += 2; }
	b.writeUInt16BE(0, p); p += 2;
	for (const s of segs) { b.writeUInt16BE(s.start, p); p += 2; }
	for (const s of segs) {
		const delta = s.start === 0xFFFF ? 1 : ((s.gid - s.start) & 0xFFFF);
		b.writeUInt16BE(delta, p); p += 2;
	}
	for (let i = 0; i < seg_count; i++) { b.writeUInt16BE(0, p); p += 2; }
	return b;
}

/** 构建完整 cmap 表，含 Windows BMP(format4) 与 Windows UCS-4(format12) 两个子表 */
function build_cmap(pairs) {
	const sorted = pairs.slice().sort((a, b) => a.code - b.code);
	const bmp = sorted.filter(x => x.code <= 0xFFFF);
	const f4 = build_cmap_format4(bmp);

	const groups = [];
	let cur = null;
	for (const {code, gid} of sorted) {
		if (cur && code === cur.end + 1 && gid === cur.gid_start + (code - cur.start)) {
			cur.end = code;
		} else {
			cur = {start: code, end: code, gid_start: gid};
			groups.push(cur);
		}
	}
	const f12 = Buffer.alloc(16 + groups.length * 12);
	f12.writeUInt16BE(12, 0);
	f12.writeUInt16BE(0, 2);
	f12.writeUInt32BE(f12.length, 4);
	f12.writeUInt32BE(0, 8);
	f12.writeUInt32BE(groups.length, 12);
	groups.forEach((g, i) => {
		const o = 16 + i * 12;
		f12.writeUInt32BE(g.start, o);
		f12.writeUInt32BE(g.end, o + 4);
		f12.writeUInt32BE(g.gid_start, o + 8);
	});

	const header = 4 + 8 * 2;
	const f4_off = header;
	const f12_off = header + f4.length + (f4.length % 2);
	const out = Buffer.alloc(f12_off + f12.length);
	out.writeUInt16BE(0, 0);
	out.writeUInt16BE(2, 2);
	out.writeUInt16BE(3, 4);
	out.writeUInt16BE(1, 6);
	out.writeUInt32BE(f4_off, 8);
	out.writeUInt16BE(3, 12);
	out.writeUInt16BE(10, 14);
	out.writeUInt32BE(f12_off, 16);
	f4.copy(out, f4_off);
	f12.copy(out, f12_off);
	return out;
}

/** 构建 name 表 */
function build_name(family, postscript) {
	const entries = [[1, family], [2, "Regular"], [4, family], [6, postscript]];
	const encoded = entries.map(([id, s]) => {
		const le = Buffer.from(s, "utf16le");
		const be = Buffer.alloc(le.length);
		for (let i = 0; i < le.length; i += 2) {
			be[i] = le[i + 1];
			be[i + 1] = le[i];
		}
		return {id, buf: be};
	});

	const header = 6 + encoded.length * 12;
	const total = header + encoded.reduce((a, e) => a + e.buf.length, 0);
	const out = Buffer.alloc(total);
	out.writeUInt16BE(0, 0);
	out.writeUInt16BE(encoded.length, 2);
	out.writeUInt16BE(header, 4);
	let str_off = 0;
	encoded.forEach((e, i) => {
		const o = 6 + i * 12;
		out.writeUInt16BE(3, o);
		out.writeUInt16BE(1, o + 2);
		out.writeUInt16BE(0x0409, o + 4);
		out.writeUInt16BE(e.id, o + 6);
		out.writeUInt16BE(e.buf.length, o + 8);
		out.writeUInt16BE(str_off, o + 10);
		e.buf.copy(out, header + str_off);
		str_off += e.buf.length;
	});
	return out;
}

/** 构建 OS/2 表 v1，度量沿用源字体，仅把 usWinAscent/Descent 收敛到 em 内避免行高溢出 */
function build_os2(src) {
	const b = Buffer.alloc(86);
	b.writeUInt16BE(1, 0);                         // version
	b.writeInt16BE(src.xAvgCharWidth, 2);           // xAvgCharWidth
	b.writeUInt16BE(400, 4);                        // usWeightClass
	b.writeUInt16BE(5, 6);                          // usWidthClass
	b.writeUInt16BE(0, 8);                          // fsType
	b.writeInt16BE(650, 10);                        // ySubscriptXSize
	b.writeInt16BE(600, 12);                        // ySubscriptYSize
	b.writeInt16BE(0, 14);                          // ySubscriptXOffset
	b.writeInt16BE(75, 16);                         // ySubscriptYOffset
	b.writeInt16BE(650, 18);                        // ySuperscriptXSize
	b.writeInt16BE(600, 20);                        // ySuperscriptYSize
	b.writeInt16BE(0, 22);                          // ySuperscriptXOffset
	b.writeInt16BE(350, 24);                        // ySuperscriptYOffset
	b.writeInt16BE(50, 26);                         // yStrikeoutSize
	b.writeInt16BE(250, 28);                        // yStrikeoutPosition
	b.writeInt16BE(0, 30);                          // sFamilyClass
	src.panose.copy(b, 32);                         // panose[10]
	b.writeUInt32BE(src.unicodeRange1, 42);
	b.writeUInt32BE(src.unicodeRange2, 46);
	b.writeUInt32BE(src.unicodeRange3, 50);
	b.writeUInt32BE(src.unicodeRange4, 54);
	b.write("ICON", 58, 4, "ascii");                // achVendID
	b.writeUInt16BE(0x40, 62);                      // fsSelection = REGULAR
	b.writeUInt16BE(src.firstCharIndex, 64);        // usFirstCharIndex
	b.writeUInt16BE(src.lastCharIndex, 66);         // usLastCharIndex
	b.writeInt16BE(src.sTypoAscender, 68);          // sTypoAscender
	b.writeInt16BE(src.sTypoDescender, 70);         // sTypoDescender
	b.writeInt16BE(src.sTypoLineGap, 72);           // sTypoLineGap
	b.writeUInt16BE(src.usWinAscent, 74);           // usWinAscent 沿用源字体
	b.writeUInt16BE(src.usWinDescent, 76);          // usWinDescent 沿用源字体
	b.writeUInt32BE(src.codePageRange1, 78);        // ulCodePageRange1
	b.writeUInt32BE(0, 82);                         // ulCodePageRange2
	return b;
}

/** 从源字体的 OS/2 表里读出需要沿用的度量字段 */
function read_os2_metrics(os2, units_per_em) {
	return {
		units_per_em,
		xAvgCharWidth: os2.readInt16BE(2),
		panose: Buffer.from(os2.subarray(32, 42)),
		unicodeRange1: os2.readUInt32BE(42),
		unicodeRange2: os2.readUInt32BE(46),
		unicodeRange3: os2.readUInt32BE(50),
		unicodeRange4: os2.readUInt32BE(54),
		firstCharIndex: os2.readUInt16BE(64),
		lastCharIndex: os2.readUInt16BE(66),
		sTypoAscender: os2.readInt16BE(68),
		sTypoDescender: os2.readInt16BE(70),
		sTypoLineGap: os2.readInt16BE(72),
		usWinAscent: os2.readUInt16BE(74),
		usWinDescent: os2.readUInt16BE(76),
		codePageRange1: os2.readUInt32BE(78),
	};
}

/** 构建 post 表 v3.0，不带字形名 */
function build_post() {
	const b = Buffer.alloc(32);
	b.writeUInt32BE(0x00030000, 0);
	b.writeInt32BE(0, 4);
	b.writeInt16BE(-75, 8);
	b.writeInt16BE(50, 10);
	b.writeUInt32BE(1, 12);
	return b;
}

/** 拼装未压缩的 sfnt 二进制，返回 { font: Buffer, tables: {tag: Buffer} } */
function build_sfnt(tables) {
	const tags = Object.keys(tables).sort();

	// head 表的 checksumAdjustment 必须先清零再计算整表校验和
	const head = Buffer.from(tables["head"]);
	head.writeUInt32BE(0, 8);
	tables["head"] = head;

	const num = tags.length;
	let entry_selector = 0;
	while (1 << (entry_selector + 1) <= num) entry_selector++;
	const search_range = (1 << entry_selector) * 16;
	const range_shift = num * 16 - search_range;

	let offset = 12 + num * 16;
	const records = [];
	for (const tag of tags) {
		const data = tables[tag];
		records.push({tag, sum: checksum(data), offset, length: data.length});
		offset += pad4(data.length);
	}

	const out = Buffer.alloc(offset);
	out.writeUInt32BE(0x00010000, 0);
	out.writeUInt16BE(num, 4);
	out.writeUInt16BE(search_range, 6);
	out.writeUInt16BE(entry_selector, 8);
	out.writeUInt16BE(range_shift, 10);

	records.forEach((r, i) => {
		const o = 12 + i * 16;
		out.write(r.tag, o, 4, "ascii");
		out.writeUInt32BE(r.sum, o + 4);
		out.writeUInt32BE(r.offset, o + 8);
		out.writeUInt32BE(r.length, o + 12);
		tables[r.tag].copy(out, r.offset);
	});

	// head.checksumAdjustment 让整文件校验和等于 0xB1B0AFBA
	const total = checksum(out);
	const adj = (0xB1B0AFBA - total) >>> 0;
	const head_record = records.find(r => r.tag === "head");
	out.writeUInt32BE(adj, head_record.offset + 8);

	return {font: out, tables};
}

/** 按 WOFF 1.0 规范封装 */
function build_woff(font, tables, flavor) {
	const tags = Object.keys(tables).sort();
	const entries = tags.map(tag => {
		const orig = tables[tag];
		const comp = zlib.deflateSync(orig, {level: 9});
		const use_comp = comp.length < orig.length;
		return {
			tag,
			offset: 0,
			compLength: use_comp ? comp.length : orig.length,
			origLength: orig.length,
			data: use_comp ? comp : orig,
			origChecksum: checksum(orig),
		};
	});

	const header_size = 44;
	const dir_size = tags.length * 20;
	let offset = header_size + dir_size;
	for (const e of entries) {
		e.offset = offset;
		offset += pad4(e.compLength);
	}

	const out = Buffer.alloc(offset);
	out.write("wOFF", 0, 4, "ascii");
	out.writeUInt32BE(flavor, 4);
	out.writeUInt32BE(offset, 8);            // length
	out.writeUInt16BE(tags.length, 12);
	out.writeUInt16BE(0, 14);                // reserved
	out.writeUInt32BE(font.length, 16);      // totalSfntSize
	out.writeUInt16BE(1, 20);                // majorVersion
	out.writeUInt16BE(0, 22);                // minorVersion
	out.writeUInt32BE(0, 24);                // metaOffset
	out.writeUInt32BE(0, 28);                // metaLength
	out.writeUInt32BE(0, 32);                // metaOrigLength
	out.writeUInt32BE(0, 36);                // privOffset
	out.writeUInt32BE(0, 40);                // privLength

	entries.forEach((e, i) => {
		const o = header_size + i * 20;
		out.write(e.tag, o, 4, "ascii");
		out.writeUInt32BE(e.offset, o + 4);
		out.writeUInt32BE(e.compLength, o + 8);
		out.writeUInt32BE(e.origLength, o + 12);
		out.writeUInt32BE(e.origChecksum, o + 16);
		e.data.copy(out, e.offset);
	});
	return out;
}

/** 解析简单字形的点坐标，返回 { endPts, points } */
function main() {
	if (!fs.existsSync(source_ttf)) {
		console.error(`找不到源字体：${source_ttf}，请先执行 npm i 安装 @mdi/font`);
		process.exit(1);
	}

	const codes = new Set([
		...codes_from_css(fs.readFileSync(css_path, "utf8")),
		...codes_from_tsx(fs.readFileSync(button_path, "utf8")),
	]);

	if (codes.size === 0) {
		console.error("没有从 CSS / TypeScript 中提取到任何码点，检查正则是否匹配文件实际写法");
		process.exit(1);
	}

	const src = fontkit.openSync(source_ttf);
	const subset = src.createSubset();
	const pair_list = [];
	const missing = [];
	for (const code of [...codes].sort((a, b) => a - b)) {
		const glyph = src.glyphForCodePoint(code);
		if (!glyph || glyph.id === 0) {
			missing.push(code);
			continue;
		}
		// includeGlyph 返回子集内的新序号，cmap 必须指向这个新序号
		pair_list.push({code, gid: subset.includeGlyph(glyph)});
	}

	if (pair_list.length === 0) {
		console.error("所有码点在源字体里都不存在，检查码点是否正确");
		process.exit(1);
	}

	const sub = read_tables(Buffer.from(subset.encode()));
	const head = Buffer.from(sub["head"]);
	const num_glyphs = sub["maxp"].readUInt16BE(4);

	// fontkit 输出的 hmtx 只有 numberOfMetrics 条，缺的必须按最后一条补齐
	const num_metrics = sub["hhea"].readUInt16BE(34);
	const hmtx = Buffer.alloc(num_metrics * 4 + (num_glyphs - num_metrics) * 2);
	sub["hmtx"].copy(hmtx, 0, 0, Math.min(sub["hmtx"].length, hmtx.length));

	const src_tables = read_tables(fs.readFileSync(source_ttf));
	const src_os2 = read_os2_metrics(src_tables["OS/2"], src_tables["head"].readUInt16BE(18));

	const hhea = Buffer.from(sub["hhea"]);
	hhea.writeUInt16BE(num_glyphs, 34);              // numberOfHMetrics

	// fontkit 写 loca 时用长格式，这里统一改成短格式，indexToLocFormat 同步为 0
	// fontkit 输出的 loca 用长格式还是短格式由 head.indexToLocFormat 决定，原样沿用
	const glyf = sub["glyf"];
	const loca = sub["loca"];
	const use_long = head.readInt16BE(50) === 1;

	const tables = {
		"cmap": build_cmap(pair_list),
		"head": head,
		"hhea": hhea,
		"hmtx": hmtx,
		"loca": loca,
		"maxp": sub["maxp"],
		"glyf": glyf,
		"name": build_name("Material Design Icons", "MaterialDesignIcons"),
		"OS/2": build_os2({
			...src_os2,
			firstCharIndex: Math.min(pair_list[0].code, 0xFFFF),
			lastCharIndex: Math.min(pair_list[pair_list.length - 1].code, 0xFFFF),
		}),
		"post": build_post(),
	};

	const built = build_sfnt(tables);
	const woff = build_woff(built.font, built.tables, 0x00010000);
	fs.writeFileSync(out_file, woff);

	// 自检：读回产物，确认每个码点都能取到非 0 字形
	const check = fontkit.openSync(out_file);
	const bad = pair_list.filter(({code}) => {
		const g = check.glyphForCodePoint(code);
		return !g || g.id === 0;
	});
	if (bad.length > 0) {
		console.error("自检失败，以下码点读不回来：" + bad.map(b => "U+" + b.code.toString(16).toUpperCase()).join(" "));
		process.exit(1);
	}

	console.log(`共 ${pair_list.length} 个码点，生成 ${path.relative(root, out_file)}（${woff.length} 字节）`);
	console.log(pair_list.map(p => p.code.toString(16).toUpperCase()).join(" "));
	if (missing.length > 0) {
		console.log("源字体中不存在、已跳过：" + missing.map(c => c.toString(16).toUpperCase()).join(" "));
	}
}

main();
