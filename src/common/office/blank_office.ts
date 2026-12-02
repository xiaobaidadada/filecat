/**
 * 生成空白 Office 文件（docx / xlsx / pptx）的字节内容。
 *
 * 这三种格式都是 OOXML 包（zip + XML），空内容无法被 Office 打开，
 * 因此这里构造最小可用的初始文档。仅包含打开所需的最少部件，
 * 不带样式、主题等可选内容。
 *
 * 只用 Uint8Array 与 TextEncoder，避免依赖 Node 的 Buffer。
 */

const TEXT_ENCODER = new TextEncoder();

const NS_CONTENT_TYPES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
<Default Extension="xml" ContentType="application/xml"/>
{OVERRIDES}
</Types>`;

const PACKAGE_RELS = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="{TARGET}"/>
</Relationships>`;

let CRC_TABLE: Uint32Array | null = null;

/** 计算 zip 条目所需的 crc32 */
function crc32(buf: Uint8Array): number {
    let table = CRC_TABLE;
    if (!table) {
        table = CRC_TABLE = new Uint32Array(256);
        for (let i = 0; i < 256; i++) {
            let c = i;
            for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
            table[i] = c >>> 0;
        }
    }
    let crc = 0xffffffff;
    for (let i = 0; i < buf.length; i++) crc = table[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
    return (crc ^ 0xffffffff) >>> 0;
}

/** 把多个 Uint8Array 拼成一个 */
function concat_bytes(list: Uint8Array[]): Uint8Array {
    let total = 0;
    for (const b of list) total += b.length;
    const out = new Uint8Array(total);
    let offset = 0;
    for (const b of list) {
        out.set(b, offset);
        offset += b.length;
    }
    return out;
}

function write_u16(value: number): Uint8Array {
    const b = new Uint8Array(2);
    new DataView(b.buffer).setUint16(0, value, true);
    return b;
}

function write_u32(value: number): Uint8Array {
    const b = new Uint8Array(4);
    new DataView(b.buffer).setUint32(0, value >>> 0, true);
    return b;
}

/**
 * 以 store（不压缩）方式打包成 zip。
 *
 * OOXML 允许条目不压缩，省掉引入压缩库的代价。
 */
function pack_zip(files: [string, string][]): Uint8Array {
    const locals: Uint8Array[] = [];
    const centrals: Uint8Array[] = [];
    let offset = 0;

    for (const [name, content] of files) {
        const name_buf = TEXT_ENCODER.encode(name);
        const data_buf = TEXT_ENCODER.encode(content);
        const crc = crc32(data_buf);

        const local = concat_bytes([
            write_u32(0x04034b50), write_u16(20), write_u16(0), write_u16(0),
            write_u16(0), write_u16(0), write_u32(crc),
            write_u32(data_buf.length), write_u32(data_buf.length),
            write_u16(name_buf.length), write_u16(0),
        ]);
        locals.push(local, name_buf, data_buf);

        const central = concat_bytes([
            write_u32(0x02014b50), write_u16(20), write_u16(20), write_u16(0), write_u16(0),
            write_u16(0), write_u16(0), write_u32(crc),
            write_u32(data_buf.length), write_u32(data_buf.length),
            write_u16(name_buf.length), write_u16(0), write_u16(0), write_u16(0), write_u16(0),
            write_u32(0), write_u32(offset),
        ]);
        centrals.push(central, name_buf);

        offset += local.length + name_buf.length + data_buf.length;
    }

    const central_buf = concat_bytes(centrals);
    const end = concat_bytes([
        write_u32(0x06054b50), write_u16(0), write_u16(0),
        write_u16(files.length), write_u16(files.length),
        write_u32(central_buf.length), write_u32(offset), write_u16(0),
    ]);

    return concat_bytes([...locals, central_buf, end]);
}

function blank_docx(): Uint8Array {
    const document = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p/><w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1800" w:bottom="1440" w:left="1800" w:header="851" w:footer="992" w:gutter="0"/></w:sectPr></w:body></w:document>`;
    const ct = NS_CONTENT_TYPES.replace("{OVERRIDES}",
        `<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>`);
    return pack_zip([
        ["[Content_Types].xml", ct],
        ["_rels/.rels", PACKAGE_RELS.replace("{TARGET}", "word/document.xml")],
        ["word/document.xml", document],
    ]);
}

function blank_xlsx(): Uint8Array {
    const workbook = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Sheet1" sheetId="1" r:id="rId1"/></sheets></workbook>`;
    const workbook_rels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`;
    const sheet = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData/></worksheet>`;
    const ct = NS_CONTENT_TYPES.replace("{OVERRIDES}",
        `<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`);
    return pack_zip([
        ["[Content_Types].xml", ct],
        ["_rels/.rels", PACKAGE_RELS.replace("{TARGET}", "xl/workbook.xml")],
        ["xl/workbook.xml", workbook],
        ["xl/_rels/workbook.xml.rels", workbook_rels],
        ["xl/worksheets/sheet1.xml", sheet],
    ]);
}

function blank_pptx(): Uint8Array {
    const presentation = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:presentation xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:sldIdLst><p:sldId id="256" r:id="rId1"/></p:sldIdLst><p:sldSz cx="9144000" cy="6858000"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>`;
    const pres_rels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide1.xml"/></Relationships>`;
    const slide = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr></p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>`;
    const ct = NS_CONTENT_TYPES.replace("{OVERRIDES}",
        `<Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/>
<Override PartName="/ppt/slides/slide1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>`);
    return pack_zip([
        ["[Content_Types].xml", ct],
        ["_rels/.rels", PACKAGE_RELS.replace("{TARGET}", "ppt/presentation.xml")],
        ["ppt/presentation.xml", presentation],
        ["ppt/_rels/presentation.xml.rels", pres_rels],
        ["ppt/slides/slide1.xml", slide],
    ]);
}

/**
 * 按扩展名取空白 Office 文件的字节，非 Office 扩展名返回 null。
 */
export function blank_office_bytes(ext: string): Uint8Array | null {
    if (ext === ".docx") return blank_docx();
    if (ext === ".xlsx") return blank_xlsx();
    if (ext === ".pptx") return blank_pptx();
    return null;
}
