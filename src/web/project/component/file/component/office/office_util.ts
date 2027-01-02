import {fileHttp} from "../../../../util/config";
import {Http} from "../../../../util/http";
import {getRouterAfter, getRouterPath} from "../../../../util/WebPath";
import {NotyFail, NotySuccess} from "../../../../util/noty";
import {decode_uri_str} from "../../../../../../common/StringUtil";

/**
 * 当前文件在 URL 里的目录部分（已解码，末尾带 /）。
 *
 * getRouterAfter 拿到的路径仍是 URL 编码状态（中文目录就是 %E6%B5%8B...），
 * 必须先解码再交给 encode_path，否则会被二次编码成 %25E6...，后端按这个
 * 路径找不到文件，保存直接 404。
 */
export function get_dir_path() {
    const raw = getRouterAfter("file", getRouterPath());
    let dir: string;
    try {
        dir = decode_uri_str(raw);
    } catch {
        // URL 里含 % 但不是合法编码，按原样用
        dir = raw;
    }
    // 根目录返回空串：补成 "/" 会被 encode 成 %2F，拼进保存路径后写坏文件名
    if (!dir || dir === "/") {
        return "";
    }
    return dir.endsWith("/") ? dir : `${dir}/`;
}

/** 保存路径：目录按段编码 + 文件名原样，与 md 保存同一套规则 */
export function get_save_path(name: string) {
    // name 来自 url 参数，本身是编码态（中文目录是 %E6%96%87%E6%A1%88%2F 这种），
    // 先解码再用，否则编码前缀会被当成文件名一部分，编辑器标题栏显示乱码
    let plain = name;
    try {
        plain = decode_uri_str(name);
    } catch {
        // 不是合法编码就按原样用
    }
    // 解码后可能仍是带目录的完整路径，只保留最后一段作为文件名
    const i = plain.lastIndexOf("/");
    const file_name = i < 0 ? plain : plain.slice(i + 1);
    return `${get_dir_path()}${file_name}`;
}

/** 从保存路径里取文件名，交给编辑器作标题 */
export function file_name_of(path: string): string {
    // 目录段是编码态、文件名是原文，直接按 / 切会切不开（目录里的 / 已被编码成 %2F），
    // 必须先解码再取最后一段，否则标题栏显示成 %E6%96%87%E4%BB%B6... 这样的乱码
    let plain = path;
    try {
        plain = decode_uri_str(path);
    } catch {
        // 不是合法编码就按原样用
    }
    const i = plain.lastIndexOf("/");
    return i < 0 ? plain : plain.slice(i + 1);
}

/** 把已有路径的每个目录段编码，文件名保持原样 */
export function encode_path(path: string): string {
    const i = path.lastIndexOf("/");
    if (i < 0) {
        return encodeURIComponent(path);
    }
    return path.slice(0, i).split("/").map(encodeURIComponent).join("/") + path.slice(i);
}

/** 下载二进制文件 */
export async function fetch_bytes(url: string): Promise<Uint8Array> {
    return Http.get_bytes_url(url);
}

/**
 * 保存二进制文件，返回是否成功。
 * ok_text 为保存成功后要提示的文本；自动保存时由调用方传空串跳过提示。
 */
export async function save_bytes(path: string, bytes: Uint8Array, ok_text: string): Promise<boolean> {
    const rsq = await fileHttp.post(`save_bin/${path}`, {base64: to_base64(bytes)});
    if (rsq.code !== 0) {
        NotyFail(rsq.message ?? "保存失败");
        return false;
    }
    if (ok_text) {
        NotySuccess(ok_text);
    }
    return true;
}

/** 写回文件：path 是解码后的文件路径（如 Downloads/a.xlsx） */
export function write_back(path: string, bytes: Uint8Array, ok_text: string): Promise<boolean> {
    return save_bytes(encode_path(path), bytes, ok_text);
}

/** Uint8Array -> base64，分块避免超长字符串参数导致爆栈 */
export function to_base64(bytes: Uint8Array): string {
    const CHUNK = 0x8000;
    let binary = "";
    for (let i = 0; i < bytes.length; i += CHUNK) {
        binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
    }
    return btoa(binary);
}
