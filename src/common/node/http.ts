import axios, { AxiosRequestConfig } from 'axios';
import * as querystring from 'querystring';
import { HttpsProxyAgent } from 'https-proxy-agent';
import fs from 'fs';
import path from 'path';
import { FileUtil } from '../../main/domain/file/FileUtil';

// 全局代理地址获取器（由 main 层注入，避免 common 层依赖 main 层）
let proxy_getter: () => string = () => '';

export class HttpRequest {

  /** 注入全局代理地址获取函数 */
  public static set_proxy_getter(fn: () => string) {
    proxy_getter = fn;
  }

  /** 获取当前代理地址，空表示不启用。系统设置优先，为空时回退环境变量。 */
  public static get_proxy(): string | undefined {
    try {
      const p = proxy_getter();
      if (p) return p;
    } catch (e) {
      console.log(e?.message??e);
    }
    return ;
  }

  /**
   * 构建 axios 配置，自动注入代理 agent。
   * no_proxy 为 true 时跳过全局代理注入，用于内网/本机地址（如 WebDAV 挂载），
   * 这类请求走全局代理会失败或绕远路。
   */
  private static build_config(config: AxiosRequestConfig, no_proxy = false): AxiosRequestConfig {
    if (no_proxy) {
      delete config.httpAgent;
      delete config.httpsAgent;
      config.proxy = false;
      return config;
    }
    const proxy = HttpRequest.get_proxy();
    if (proxy) {
      const Agent = HttpsProxyAgent;
      const agent = new Agent(proxy as any);
      config.httpAgent = agent;
      config.httpsAgent = agent;
      config.proxy = false; // 禁用 axios 内置代理，使用自定义 agent
    }
    return config;
  }

  /**
   * 创建一个已注入全局代理的 axios 实例。
   * 用于 WebDAV 这类需要挂拦截器、长期复用同一套 baseURL 的场景。
   * 调用方拿到的实例已经具备统一代理能力，不用自己处理代理。
   */
  public static instance(config: AxiosRequestConfig = {}, no_proxy = false): import('axios').AxiosInstance {
    return axios.create(HttpRequest.build_config({...config}, no_proxy));
  }

  /**
   * 直接透传 axios 调用，仅用于必须完全掌控请求过程的场景（如 LLM 的 SSE 流式读取）。
   * 仍会注入全局代理，其余配置原样交给 axios。
   */
  public static raw(config: AxiosRequestConfig, no_proxy = false): Promise<import('axios').AxiosResponse> {
    return axios(HttpRequest.build_config({...config}, no_proxy));
  }

  /** POST 请求，isForm 为 true 时以 x-www-form-urlencoded 发送 */
  public static async post(url: string, body: {}, isForm = false, headers = {}): Promise<any> {
    try {
      const config = HttpRequest.build_config({ headers: { ...headers } });
      const data = isForm ? querystring.stringify(body as any) : body;
      if (isForm) {
        (config.headers as any)['Content-Type'] = 'application/x-www-form-urlencoded';
      }
      const res = await axios.post(url, data, config);
      return res.status === 200 ? res.data : null;
    } catch (e) {
      console.error(`[HttpRequest] post 失败: ${url}`, e?.message??e);
      return null;
    }
  }

  /** GET 请求 */
  public static async get(url: string, params?: {}, timeout?: number): Promise<any> {
    try {
      const config = HttpRequest.build_config({ params });
      if (timeout) config.timeout = timeout;
      const res = await axios.get(url, config);
      return res.status === 200 ? res.data : null;
    } catch (e) {
      console.error(`[HttpRequest] get 失败: ${url}`, e?.message??e);
      return null;
    }
  }

  /** 通用请求，返回完整 AxiosResponse（自动走代理） */
  public static async request(config: AxiosRequestConfig): Promise<any> {
    HttpRequest.build_config(config);
    return axios(config);
  }

  /**
   * 发送请求并返回 { status, data }，任何 HTTP 状态码都不抛异常（网络错误时 status=0）。
   * 用于需要根据状态码判断成功/失败、且要拿到错误响应体的场景（如各类 DNS API）。
   */
  public static async send(config: AxiosRequestConfig): Promise<{ status: number, data: any }> {
    try {
      const res = await HttpRequest.request(config);
      return {status: res.status, data: res.data};
    } catch (e: any) {
      // 有响应体（4xx/5xx）时，axios 会挂在 error.response 上
      if (e?.response) {
        return {status: e.response.status, data: e.response.data};
      }
      console.error(`[HttpRequest] send 失败: ${config.url}`, e?.message ?? e);
      return {status: 0, data: e?.message ?? String(e)};
    }
  }

  /**
   * 发起请求并返回原始流式响应，用于代理转发这类需要边收边转发的场景。
   *
   * 与 send 的区别：
   * 1. 返回的是 AxiosResponse，data 是未消费的 Readable 流，调用方可自行 pipe；
   * 2. 不做状态码判断，4xx/5xx 也按正常响应返回，由调用方决定怎么处理；
   * 3. 只有真正的网络错误（连不上、超时、DNS 失败）才 reject。
   *
   * 注意 validateStatus 必须放开，否则 axios 遇到 4xx/5xx 会直接抛错，代理转发就丢掉了原始状态码和响应体。
   */
  public static async stream(config: AxiosRequestConfig): Promise<import('axios').AxiosResponse> {
    const merged = HttpRequest.build_config({
      ...config,
      responseType: 'stream',
      validateStatus: () => true,
      // 代理转发要原样透传错误体，不能让 axios 跟随重定向后丢掉原始 3xx 响应
      maxRedirects: 0,
    });
    return axios(merged);
  }

  /**
   * 发起请求并返回原始字节，用于把上游响应体原样转发给前端。
   *
   * validateStatus 放开的原因同 stream：4xx/5xx 的响应体同样要转发。
   */
  public static async buffer(config: AxiosRequestConfig): Promise<import('axios').AxiosResponse> {
    const merged = HttpRequest.build_config({
      ...config,
      responseType: 'arraybuffer',
      validateStatus: () => true,
      maxRedirects: 0,
    });
    return axios(merged);
  }

  /** Range 分片大小（512KB），避免代理在长连接传输中断开 */
  private static readonly RANGE_CHUNK_SIZE = 512 * 1024;

  /** 解析文件名：优先 content-disposition，其次 URL pathname */
  private static parse_filename(headers: any, urlObj: URL): string {
    const disposition = headers?.['content-disposition'];
    if (disposition) {
      const match = disposition.match(/filename\*?=(?:UTF-8''|\")?([^;]+)/i);
      if (match?.[1]) {
        try {
          return decodeURIComponent(match[1].replace(/^"/, '').replace(/"$/, ''));
        } catch {
          return match[1];
        }
      }
    }
    const base = path.basename(urlObj.pathname);
    if (base && base !== '/' && base !== '.') return base;
    return `download_${Date.now()}`;
  }

  /** 下载单个分片（bytes=start-end） */
  private static async download_chunk(url: string, start: number, end: number): Promise<Buffer> {
    const config = HttpRequest.build_config({
      responseType: 'arraybuffer',
      headers: {
        'User-Agent': 'node',
        'Accept': '*/*',
        'Range': `bytes=${start}-${end}`,
      },
      maxRedirects: 5,
    });
    const res = await axios(url, config);
    if (res.status !== 206 && res.status !== 200) {
      throw new Error(`分片下载失败: HTTP ${res.status}`);
    }
    return Buffer.from(res.data);
  }

  /** 下载文件到本地，返回文件路径（带进度回调） */
  public static async download_file(
    url: string,
    dirPath: string,
    on_progress?: (value: number) => void
  ): Promise<string> {
    try {
      await FileUtil.mkdirSync(dirPath, { recursive: true });

      let urlObj: URL;
      try {
        urlObj = new URL(encodeURI(url));
      } catch {
        throw new Error('非法 URL: ' + url);
      }

      // 获取文件信息（一次 HEAD 请求，同时拿大小和文件名）
      let info: { size: number; acceptRanges: boolean; finalUrl: string };
      let headHeaders: any = {};
      try {
        const headConfig = HttpRequest.build_config({ method: 'HEAD', headers: { 'User-Agent': 'node', 'Accept': '*/*' }, maxRedirects: 5 });
        const headRes = await axios(url, headConfig);
        headHeaders = headRes.headers;
        info = {
          size: Number(headRes.headers['content-length'] || 0),
          acceptRanges: (headRes.headers['accept-ranges'] || '').toLowerCase().includes('bytes'),
          finalUrl: headRes.config?.url || url,
        };
      } catch {
        // HEAD 失败时回退到普通流式下载
        info = { size: 0, acceptRanges: false, finalUrl: url };
      }

      const fileName = HttpRequest.parse_filename(headHeaders, urlObj);

      const filePath = path.resolve(dirPath, fileName);

      // 如果支持 Range 且文件大于一个分片，使用分片下载
      if (info.acceptRanges && info.size > HttpRequest.RANGE_CHUNK_SIZE) {
        return await HttpRequest.download_with_range(url, filePath, info.size, on_progress);
      }

      // 不支持 Range，回退到普通流式下载
      return await HttpRequest.download_stream(url, filePath, on_progress);
    } catch (e) {
      console.error(`[HttpRequest] download_file 失败: ${url}`, e?.message??e);
      throw e;
    }
  }

  /** 分片下载（Range 请求），避免代理在长连接中途断开 */
  private static async download_with_range(
    url: string,
    filePath: string,
    total: number,
    on_progress?: (value: number) => void
  ): Promise<string> {
    const ws = fs.createWriteStream(filePath);
    let downloaded = 0;
    let lastPercent = -1;

    try {
      while (downloaded < total) {
        const end = Math.min(downloaded + HttpRequest.RANGE_CHUNK_SIZE - 1, total - 1);
        const chunk = await HttpRequest.download_chunk(url, downloaded, end);
        ws.write(chunk);
        downloaded += chunk.length;
        if (total > 0) {
          const percent = Math.floor((downloaded / total) * 100);
          if (percent !== lastPercent) {
            lastPercent = percent;
            on_progress?.(percent);
          }
        }
      }
      on_progress?.(100);
      ws.end();
      // 等待写入完成
      await new Promise<void>((resolve, reject) => {
        ws.on('finish', resolve);
        ws.on('error', reject);
      });
      return filePath;
    } catch (e) {
      ws.destroy();
      try { if (await FileUtil.access(filePath)) await FileUtil.remove(filePath); } catch {}
      throw e;
    }
  }

  /** 普通流式下载（不支持 Range 时的回退方案） */
  private static async download_stream(
    url: string,
    filePath: string,
    on_progress?: (value: number) => void
  ): Promise<string> {
    const config = HttpRequest.build_config({
      responseType: 'stream',
      headers: { 'User-Agent': 'node', 'Accept': '*/*' },
      maxRedirects: 5,
    });
    const response = await axios(url, config);
    if (response.status !== 200 && response.status !== 206) {
      throw new Error(`下载失败: ${response.status}`);
    }

    const fileStream = fs.createWriteStream(filePath);
    const total = Number(response.headers['content-length'] || 0);
    let downloaded = 0;
    let lastPercent = -1;

    response.data.on('data', (chunk: Buffer) => {
      downloaded += chunk.length;
      if (total > 0) {
        const percent = Math.floor((downloaded / total) * 100);
        if (percent !== lastPercent) {
          lastPercent = percent;
          on_progress?.(percent);
        }
      }
    });

    response.data.on('error', async (e: Error) => {
      fileStream.destroy();
      if (await FileUtil.access(filePath)) await FileUtil.remove(filePath);
      console.error(`[HttpRequest] download_stream 流错误: ${url}`, e?.message??e);
    });

    response.data.pipe(fileStream);

    return new Promise<string>((resolve, reject) => {
      fileStream.on('finish', () => {
        on_progress?.(100);
        resolve(filePath);
      });
      fileStream.on('error', async (e) => {
        try {
          if (await FileUtil.access(filePath)) await FileUtil.remove(filePath);
        } catch {}
        reject(e);
      });
    });
  }
}
