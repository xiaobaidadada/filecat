/**
 * 各类新建文件的内置初始内容。
 *
 * 创建文件的接口只接收类型，内容统一在这里生成，前端不需要传输任何内容。
 */

import path from "path";
import fs from "fs";
import {blank_office_bytes} from "../../../common/office/blank_office";

/** 支持新建的文件类型，值是扩展名；empty 表示纯空文件 */
export enum new_file_type {
    empty = "",
    draw = ".draw",
    mind = ".mind",
    timeline = ".timeline",
    act = ".act",
    url = ".url",
    docx = ".docx",
    xlsx = ".xlsx",
    pptx = ".pptx",
    sqlite = ".sqlite",
}

let workflow_tpl: string | null = null;

/** 读取 workflow 模板，读不到就返回空内容而不是抛错 */
function workflow_template(): string {
    if (workflow_tpl !== null) {
        return workflow_tpl;
    }
    try {
        const tpl_path = path.join(__dirname, "../../../common/template/workflow.yml");
        workflow_tpl = fs.readFileSync(tpl_path, "utf8");
    } catch (e) {
        console.error("[新建文件] 读取 workflow 模板失败", e);
        workflow_tpl = "";
    }
    return workflow_tpl;
}

/** 空思维导图的初始结构，打开即可编辑 */
function mind_doc(): string {
    return JSON.stringify({
        version: 1,
        root: {id: "root", text: "中心主题", children: []},
    });
}

/** 空时间轴的初始文档，结构与前端 timeline_util 保持一致 */
function timeline_doc(): string {
    return JSON.stringify({
        version: 2,
        layout: {
            direction: "vertical",
            node_style: "circle",
            alternate: false,
            axis_color: "#4a90d9",
            line_style: "solid",
            show_connector: true,
            card_style: "card",
        },
        phases: [],
    }, null, 2);
}

/**
 * 按类型生成文件内容。
 *
 * @param type 文件类型
 * @param site_url .url 类型写入的地址
 * @returns 文本内容；Office / SQLite 等二进制返回 Buffer
 */
export function new_file_content(type: string, site_url: string): Buffer | string {
    if (type === new_file_type.draw) {
        return "{}";
    }
    if (type === new_file_type.mind) {
        return mind_doc();
    }
    if (type === new_file_type.timeline) {
        return timeline_doc();
    }
    if (type === new_file_type.act) {
        return workflow_template();
    }
    if (type === new_file_type.url) {
        return site_url;
    }
    if (type === new_file_type.sqlite) {
        // SQLite 惰性初始化，0 字节就是合法空库，首次建表时自动生成页结构
        return "";
    }
    const office = blank_office_bytes(type);
    if (office) {
        return Buffer.from(office);
    }
    // 空文件，也用于其它未知类型
    return "";
}
