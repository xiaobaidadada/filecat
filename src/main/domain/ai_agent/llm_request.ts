import {AxiosResponse} from "axios";
import {HttpRequest} from "../../../common/node/http";
import { HttpsProxyAgent } from "https-proxy-agent";
import {ai_agentService, } from "./ai_agent.service";
import {ai_agent_Item, ai_agent_item_dotenv, LLMRequestType} from "../../../common/req/filecat.ai.pojo";

/**
 * 处理 token，如果已经带有 Bearer 前缀则不再添加
 */
function getAuthHeader(token: string): string {
    if(!token) throw new Error("token not found");
    const trimmedToken = token.trim();
    if (trimmedToken.toLowerCase().startsWith('bearer ')) {
        return trimmedToken;
    }
    return `Bearer ${trimmedToken}`;
}

/**
 * 获取代理配置
 */
function getProxyConfig(env: ai_agent_item_dotenv): Record<string, any> {
    if (env?.proxy_url) {
        const agent = new HttpsProxyAgent(env.proxy_url);
        return {
            httpAgent: agent,
            httpsAgent: agent,
            proxy: false as const, // 防止走系统代理导致冲突
        };
    }
    return {};
}

/**
 * 将 HTTP 响应包装成 fetch 风格的 Response 对象
 */
function toFetchResponse(axiosRes: AxiosResponse): Response {
    const body = typeof axiosRes.data === 'string'
        ? axiosRes.data
        : JSON.stringify(axiosRes.data);

    return new Response(body, {
        status: axiosRes.status,
        statusText: axiosRes.statusText,
        headers: new Headers(axiosRes.headers as Record<string, string>)
    });
}

// ============================================================
//  请求类型映射：根据 request_type 获取对应的 API 路径后缀
// ============================================================
const REQUEST_TYPE_PATH_MAP: Record<LLMRequestType, string> = {
    completions:              '/chat/completions',
    images:                   '/images/generations',
    audio_speech:             '/audio/speech',
    audio_transcription:      '/audio/transcriptions',
    audio_translation:        '/audio/translations',
    embeddings:               '/embeddings',
};

/**
 * 根据 request_type 和用户填写的 url，计算出最终的请求 url。
 *
 * 规则：
 * 1. 如果 request_type 是 'completions'（默认），直接使用 config.url（兼容旧配置）
 * 2. 否则，尝试从 config.url 中提取 base URL（去掉末尾的 /chat/completions 等），
 *    再拼接上 request_type 对应的路径。
 *    如果提取失败（即 url 不包含已知路径），则直接在 url 后加路径。
 */
function resolveRequestUrl(config: ai_agent_Item, requestType?: LLMRequestType): string {
    const rawUrl = config.url;
    if (!requestType || requestType === 'completions') {
        // completions 直接使用原 url
        return rawUrl;
    }

    const suffix = REQUEST_TYPE_PATH_MAP[requestType] || '/chat/completions';

    // 尝试从 url 中剥离已知的路径后缀
    const knownPaths = Object.values(REQUEST_TYPE_PATH_MAP);
    let baseUrl = rawUrl;
    for (const knownPath of knownPaths) {
        if (rawUrl.endsWith(knownPath)) {
            baseUrl = rawUrl.slice(0, -knownPath.length);
            break;
        }
    }

    // 去掉末尾的 /
    if (baseUrl.endsWith('/')) {
        baseUrl = baseUrl.slice(0, -1);
    }

    return `${baseUrl}${suffix}`;
}

// ============================================================
//  Body 构建器：根据 request_type 构建不同的请求体
// ============================================================


/**
 * images/generations 请求体
 */
function buildImagesBody(params: {
    prompt: string;
    model: string;
    n?: number;
    size?: string;
    quality?: string;
    style?: string;
    response_format?: string;
    extraParams?: Record<string, any>;
}): any {
    const body: any = {
        model: params.model,
        prompt: params.prompt,
    };
    if (params.n != null) body.n = params.n;
    if (params.size) body.size = params.size;
    if (params.quality) body.quality = params.quality;
    if (params.style) body.style = params.style;
    if (params.response_format) body.response_format = params.response_format;
    if (params.extraParams) Object.assign(body, params.extraParams);
    return body;
}

/**
 * audio/speech 请求体
 */
function buildAudioSpeechBody(params: {
    input: string;
    model: string;
    voice?: string;
    speed?: number;
    response_format?: string;
    extraParams?: Record<string, any>;
}): any {
    const body: any = {
        model: params.model,
        input: params.input,
    };
    if (params.voice) body.voice = params.voice;
    if (params.speed != null) body.speed = params.speed;
    if (params.response_format) body.response_format = params.response_format;
    if (params.extraParams) Object.assign(body, params.extraParams);
    return body;
}


/**
 * embeddings 请求体
 */
function buildEmbeddingsBody(params: {
    input: string | string[];
    model: string;
    encoding_format?: string;
    dimensions?: number;
    user?: string;
    extraParams?: Record<string, any>;
}): any {
    const body: any = {
        model: params.model,
        input: params.input,
    };
    if (params.encoding_format) body.encoding_format = params.encoding_format;
    if (params.dimensions != null) body.dimensions = params.dimensions;
    if (params.user) body.user = params.user;
    if (params.extraParams) Object.assign(body, params.extraParams);
    return body;
}

// ============================================================
//  请求头构建
// ============================================================

function buildHeaders(config: ai_agent_Item, contentType?: string): Record<string, string> {
    const headers: Record<string, string> = {
        "Authorization": getAuthHeader(config.token)
    };
    if (contentType) {
        headers["Content-Type"] = contentType;
    }
    return headers;
}

// ============================================================
//  统一发送函数（内部）
// ============================================================

async function sendPost(
    url: string,
    headers: Record<string, string>,
    body: any,
    env: ai_agent_item_dotenv,
    signal?: AbortSignal,
    streamMode: boolean = false
): Promise<Response> {
    if (env?.proxy_url) {
        const proxyConfig = getProxyConfig(env);
        const res = await HttpRequest.raw({
            url,
            method: "POST",
            headers,
            data: typeof body === 'string' ? body : JSON.stringify(body),
            responseType: streamMode ? 'stream' : 'text',
            signal,
            ...proxyConfig
        }, true); // 已按 env.proxy_url 单独配置，不再叠加全局代理

        if (streamMode) {
            const nodeStream = res.data;
            const webStream = new ReadableStream({
                start(controller) {
                    nodeStream.on('data', (chunk: Buffer) => controller.enqueue(chunk));
                    nodeStream.on('end', () => controller.close());
                    nodeStream.on('error', (err: Error) => controller.error(err));
                }
            });
            return new Response(webStream, {
                status: res.status,
                statusText: res.statusText,
                headers: new Headers(res.headers as Record<string, string>)
            });
        }

        return toFetchResponse(res);
    }

    return fetch(url, {
        method: "POST",
        headers,
        body: typeof body === 'string' ? body : JSON.stringify(body),
        signal
    });
}

// ============================================================
//  响应解析工具
// ============================================================

/**
 * 从 llmPost / llmPostStream 返回的 Response 中提取完整文本内容。
 *
 * 自动处理 SSE 流式和非流式两种响应格式：
 * - text/event-stream：逐块读取 data: 行，拼接 delta.content
 * - 普通 JSON：直接取 choices[0].message.content
 *
 * @param res   fetch 风格的 Response 对象（由 llmPost / llmPostStream 返回）
 * @returns      AI 回复的完整文本
 *
 * @example
 *   const res = await llmPost(body, cfg);
 *   const text = await readLlmResponse(res);
 */
export async function readLlmResponse(res: Response): Promise<string> {
    if (!res.ok) throw new Error(await res.text());

    const contentType = res.headers.get('content-type') || '';

    // SSE 流式
    if (contentType.includes('text/event-stream') && res.body) {
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let text = '';
        while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            const chunk = decoder.decode(value, { stream: true });
            for (const part of chunk.split('\n')) {
                const line = part.trim();
                if (!line.startsWith('data:')) continue;
                const data = line.slice(5).trim();
                if (!data || data === '[DONE]') continue;
                try {
                    const json = JSON.parse(data);
                    text += json.choices?.[0]?.delta?.content
                         ?? json.choices?.[0]?.message?.content
                         ?? '';
                } catch {}
            }
        }
        return text;
    }

    // 非 SSE：直接解析 JSON
    const json = await res.json();
    return json.choices?.[0]?.message?.content ?? '';
}

// ============================================================
//  公开 API
// ============================================================

/**
 * 发送非流式请求到大模型（用于记忆压缩等场景）
 * 返回 fetch 风格的 Response
 * 根据 config.request_type 自动构建不同的请求体和 URL
 */
export async function llmPost(
    body: any,
    config?: ai_agent_Item,
    env?: ai_agent_item_dotenv,
    signal?: AbortSignal
): Promise<Response> {
    const cfg = config || ai_agentService.opened_ai_config;
    const envCfg = env || ai_agentService.opened_ai_config_env;
    const url = resolveRequestUrl(cfg, cfg.request_type);
    const headers = buildHeaders(cfg, "application/json");
    return sendPost(url, headers, body, envCfg, signal, false);
}

/**
 * 发送流式大模型请求（支持代理）
 * 返回 fetch 风格的 Response，兼容现有 SSE 处理逻辑
 * 根据 config.request_type 自动构建不同的请求体和 URL
 */
export async function llmPostStream(
    body: any,
    signal?: AbortSignal,
    config?: ai_agent_Item,
    env?: ai_agent_item_dotenv,
): Promise<Response> {
    const cfg = config || ai_agentService.opened_ai_config;
    const envCfg = env || ai_agentService.opened_ai_config_env;
    const url = resolveRequestUrl(cfg, cfg.request_type);
    const headers = buildHeaders(cfg, "application/json");
    return sendPost(url, headers, body, envCfg, signal, true);
}

// ============================================================
//  专用请求函数：可直接用于非 chat/completions 场景
// ============================================================

/**
 * 调用图片生成 API
 */
export async function llmImagesGenerate(
    params: {
        prompt: string;
        n?: number;
        size?: string;
        quality?: string;
        style?: string;
    },
    config?: ai_agent_Item,
    env?: ai_agent_item_dotenv,
    signal?: AbortSignal
): Promise<Response> {
    const cfg = config || ai_agentService.opened_ai_config;
    const envCfg = env || ai_agentService.opened_ai_config_env;
    const body = buildImagesBody({
        ...params,
        model: cfg.model,
        extraParams: parseExtraParams(envCfg),
    });
    const url = resolveRequestUrl(cfg, 'images');
    const headers = buildHeaders(cfg, "application/json");
    return sendPost(url, headers, body, envCfg, signal, false);
}

/**
 * 调用文本转语音 API
 */
export async function llmAudioSpeech(
    params: {
        input: string;
        voice?: string;
        speed?: number;
        response_format?: string;
    },
    config?: ai_agent_Item,
    env?: ai_agent_item_dotenv,
    signal?: AbortSignal
): Promise<Response> {
    const cfg = config || ai_agentService.opened_ai_config;
    const envCfg = env || ai_agentService.opened_ai_config_env;
    const body = buildAudioSpeechBody({
        ...params,
        model: cfg.model,
        extraParams: parseExtraParams(envCfg),
    });
    const url = resolveRequestUrl(cfg, 'audio_speech');
    const headers = buildHeaders(cfg, "application/json");
    return sendPost(url, headers, body, envCfg, signal, false);
}

/**
 * 调用 Embeddings API
 */
export async function llmEmbeddings(
    params: {
        input: string | string[];
        encoding_format?: string;
        dimensions?: number;
    },
    config?: ai_agent_Item,
    env?: ai_agent_item_dotenv,
    signal?: AbortSignal
): Promise<Response> {
    const cfg = config || ai_agentService.opened_ai_config;
    const envCfg = env || ai_agentService.opened_ai_config_env;
    const body = buildEmbeddingsBody({
        ...params,
        model: cfg.model,
        extraParams: parseExtraParams(envCfg),
    });
    const url = resolveRequestUrl(cfg, 'embeddings');
    const headers = buildHeaders(cfg, "application/json");
    return sendPost(url, headers, body, envCfg, signal, false);
}

/**
 * 取请求额外参数（来自 YAML 的 request_param）
 */
function parseExtraParams(env?: ai_agent_item_dotenv): Record<string, any> | undefined {
    const envCfg = env || ai_agentService.opened_ai_config_env;
    const param = envCfg?.request_param;
    if (param && typeof param === 'object' && !Array.isArray(param)) {
        return param;
    }
    return undefined;
}
