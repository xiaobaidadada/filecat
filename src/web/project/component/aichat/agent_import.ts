import { ai_agent_Item } from "../../../../common/req/filecat.ai.pojo";

/** 供应商导出/导入使用的 6 个关键字段 */
export interface AgentExchangeItem {
    url: string;
    open: boolean;
    token: string;
    model: string;
    note: string;
    yaml_env: string;
}

/**
 * 取供应商的导出数据，只保留 6 个关键字段。
 */
export function pick_agent_item(item: ai_agent_Item): AgentExchangeItem {
    return {
        url: item.url ?? "",
        open: !!item.open,
        token: item.token ?? "",
        model: item.model ?? "",
        note: item.note ?? "",
        yaml_env: item.yaml_env ?? "",
    };
}

/**
 * 导出为格式化 JSON 文本，单个供应商导出为对象，整体导出为数组。
 */
export function export_agent_items(items: ai_agent_Item[] | ai_agent_Item): string {
    const list = Array.isArray(items) ? items : [items];
    const data = list.map(pick_agent_item);
    return JSON.stringify(Array.isArray(items) ? data : data[0], null, 2);
}

/**
 * 从 url 里推断出备注名，取域名里最有辨识度的一段，如
 * https://maas-api.cn-huabei-1.xf-yun.com/... -> maas-api
 * https://api.deepseek.com/v1/chat/completions -> deepseek
 */
function guess_note(url: string): string {
    const host = url.replace(/^[a-z]+:\/\//i, "").split("/")[0].split(":")[0];
    const parts = host.split(".").filter((v) => v);
    if (parts.length <= 1) return host;
    if (parts.length === 2) return parts[0];
    // 去掉公有后缀（com/cn/net 等）后取倒数第一段
    const common_tlds = ["com", "cn", "net", "org", "io", "ai", "dev", "co", "me", "app"];
    const tail = parts[parts.length - 1];
    const rest = common_tlds.includes(tail) ? parts.slice(0, -1) : parts;
    return rest[rest.length - 1];
}

/**
 * 解析 curl 命令，取出 -H / --header 里的 Authorization 与 -d / --data / --data-raw 里的 model，
 * url 取命令后第一个 http(s) 地址。
 */
export function parse_curl(text: string): AgentExchangeItem | null {
    const source = text.replace(/\\\r?\n/g, " ").trim();
    if (!/^curl\b/i.test(source)) return null;

    const url_match = source.match(/https?:\/\/[^\s'"]+/);
    if (!url_match) return null;

    let token = "";
    let model = "";

    const header_re = /(?:-H|--header)\s+(['"])(Authorization:\s*Bearer\s+[^'"]*)\1/gi;
    let header_match: RegExpExecArray | null;
    while ((header_match = header_re.exec(source)) !== null) {
        token = header_match[2].replace(/^Authorization:\s*Bearer\s+/i, "").trim();
    }

    const data_re = /(?:-d|--data|--data-raw|--data-binary)\s+(['"])([\s\S]*?)\1/g;
    let data_match: RegExpExecArray | null;
    while ((data_match = data_re.exec(source)) !== null) {
        try {
            const body = JSON.parse(data_match[2]);
            if (body?.model) model = String(body.model);
        } catch {
            const model_match = data_match[2].match(/"model"\s*:\s*"([^"]+)"/);
            if (model_match) model = model_match[1];
        }
    }

    return {
        url: url_match[0],
        open: false,
        token,
        model,
        note: guess_note(url_match[0]),
        yaml_env: "",
    };
}

/**
 * 解析导入文本，支持三种写法：
 *   1. curl 命令（可带续行反斜杠）
 *   2. 单个供应商对象 { url, token, model, ... }
 *   3. 供应商数组 [ {...}, {...} ]
 */
export function parse_agent_import(text: string): AgentExchangeItem[] {
    const source = (text ?? "").trim();
    if (!source) throw new Error("empty");

    if (/^curl\b/i.test(source)) {
        const item = parse_curl(source);
        if (!item) throw new Error("invalid_curl");
        return [item];
    }

    let data: any;
    try {
        data = JSON.parse(source);
    } catch {
        throw new Error("invalid_json");
    }

    const list = Array.isArray(data) ? data : [data];
    const items: AgentExchangeItem[] = [];
    list.forEach((raw) => {
        if (!raw || typeof raw !== "object") return;
        const url = String(raw.url ?? "");
        const token = String(raw.token ?? raw.key ?? raw.api_key ?? "");
        if (!url && !token) return;
        items.push({
            url,
            open: !!raw.open,
            token,
            model: String(raw.model ?? ""),
            note: String(raw.note ?? "") || guess_note(url),
            yaml_env: String(raw.yaml_env ?? ""),
        });
    });

    if (items.length === 0) throw new Error("invalid_json");
    return items;
}
