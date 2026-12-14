import {WsClient} from "../../../common/frame/ws.client";
import {front_config} from "./config";
import {getDefaultStore} from "jotai";
import {$stroe} from "./store";


export function get_ws_base() {
    return `${window.location.host}${front_config.baseUrl}`.replace(/\/+$/, "");
}

function build_ws_url() {
    const base = get_ws_base();
    const mount = getDefaultStore().get($stroe.current_mount);
    if (!mount?.forward_client_num_id) {
        // 但是只有ssh filecat穿透才有点击按钮
        return base;
    }
    const separator = base.includes('?') ? '&' : '?';
    return `${base}${separator}tcp_client_num_id=${mount.forward_client_num_id}&forward_mount=1`;
}

export const ws = new WsClient(build_ws_url, "全局");

/**
 * AI 聊天的连接地址：只有挂载显式开启 ai_forward_to_remote 才转发到对端。
 * 聊天记录（会话落盘、模型调用）属于本机业务，不能跟着「挂载转发」一起走到对端，
 * 否则挂载目录下发起的对话会写到对端机器的 data 里，本机会话列表只留一个空壳。
 */
function build_ai_ws_url() {
    const base = get_ws_base();
    const mount = getDefaultStore().get($stroe.current_mount);
    if (!mount?.forward_client_num_id || !mount.ai_forward_to_remote) {
        return base;
    }
    const separator = base.includes('?') ? '&' : '?';
    return `${base}${separator}tcp_client_num_id=${mount.forward_client_num_id}&forward_mount=1`;
}

export const ai_ws = new WsClient(build_ai_ws_url, "AI");
