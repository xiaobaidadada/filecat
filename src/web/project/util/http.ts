import axios from "axios";
import {fetchEventSource} from '@microsoft/fetch-event-source';
import {RCode} from "../../../common/Result.pojo";
import {Result} from "../../../main/other/Result";
import {NotyFail} from "./noty";
import {front_config} from "./config";

let now = Date.now();
export class Http {
    baseUrl: string = ""
    /**
     * 设置后，本实例所有请求都会带上 dir_path 头，
     * 后端据此判断该目录落在哪个挂载、要不要转发到对端执行（见 ai_forward_middleware）。
     */
    forward_dir_path: string | null = null;

    /** 统一构造请求头：token + 可选的当前目录标记 */
    private auth_headers(extra?: Record<string, string>): Record<string, string> {
        const headers: Record<string, string> = {
            Authorization: localStorage.getItem('token'),
            ...extra,
        };
        if (this.forward_dir_path) {
            headers.dir_path = encodeURIComponent(this.forward_dir_path);
        }
        return headers;
    }
    private check(data) {
        if (data && data.code===RCode.AuthFail) {
            localStorage.removeItem('token')
        }
        if (data && data.code===RCode.Fail) {
            NotyFail(data.message);
            throw data.message;
        }
        if (data && data.code===RCode.AuthFail) {
            if (Date.now() - now < 2000) {
                return ;
            }
            console.log('跳转')
            now = Date.now();
            window.location.href = "";
        }
    }

    constructor(baseUrl) {
        this.baseUrl = baseUrl;
    }

    async get(url = ""):Promise<Result<any>> {
        try {
            url=url===undefined?'':url;
            const rsq = await axios.get(this.baseUrl+url,{
                headers: this.auth_headers()
            });
            this.check(rsq.data);
            return rsq.data
        }catch(err) {
            // NotyFail(JSON.stringify(err));
            throw err;
        }
    }

    // 返回的是文本
    public static async get(path:string):Promise<string> {
        try {
            const res = await fetch(path,{
                headers:{
                    Authorization: localStorage.getItem('token')
                }
            });
            // const rsq = await axios.get(path,{
            //     headers: {
            //         Authorization: localStorage.getItem('token')
            //     }
            // });
            // return rsq.data
            return await res.text();
        }catch(err) {
            // NotyFail(JSON.stringify(err));
            throw err;
        }
    }

    // 返回原始字节，用于图片/音视频/xlsx 等二进制资源
    // url 为完整地址（已含 baseUrl 与 token），如 getDownloadUrl 生成的结果
    public static async get_bytes_url(full_url:string):Promise<Uint8Array> {
        const res = await fetch(full_url);
        if (!res.ok) {
            throw new Error(`请求失败: ${res.status}`);
        }
        return new Uint8Array(await res.arrayBuffer());
    }

    // 返回原始字节，用于图片/音视频/xlsx 等二进制资源
    public async get_bytes(url = ""):Promise<Uint8Array> {
        const res = await fetch(this.baseUrl + url,{
            headers: this.auth_headers()
        });
        if (!res.ok) {
            throw new Error(`请求失败: ${res.status}`);
        }
        return new Uint8Array(await res.arrayBuffer());
    }

    // POST 拿二进制响应，返回字节和响应头（如音频合成要读 X-Session-Id、Content-Type）
    public async post_bytes(url = "", jsonData:any = {}) {
        const res = await fetch(this.baseUrl + url,{
            method: 'POST',
            headers: this.auth_headers({'Content-Type': 'application/json'}),
            body: JSON.stringify(jsonData)
        });
        if (!res.ok) {
            throw new Error(`请求失败: ${res.status}`);
        }
        return {bytes: new Uint8Array(await res.arrayBuffer()), headers: res.headers};
    }

    getDownloadUrl(files,params?:any) {
        return this.getDownloadUrlV2(files,"download",params);
    }

    add_params(url:string,params?:any) {
        if(params) {
            for (let key of Object.keys(params)) {
                url += `&${key}=${encodeURIComponent(params[key])}`
            }
        }
        return url;
    }

    get_full_url(url:string) {
        return window.location.origin + url
    }

    getDownloadUrlV2(files,pre_url,params?:any) {
        let url = front_config.baseUrl+`${pre_url}?`;
        if (files ) {
            for (let file of Array.isArray(files)?files:[files]) {
                if (file.endsWith("/")  || file.endsWith("\\")) {
                    file = file.slice(0, -1);
                }
                // 路径中的 +、#、& 等字符在 query 里有特殊含义，必须编码
                url += `file=${encodeURIComponent(file)}&`;
            }
        }
        if (url.endsWith("&") || url.endsWith("/")  || url.endsWith("\\")) {
            url = url.slice(0, -1);
        }
        url = url +`&token=${encodeURIComponent(localStorage.getItem('token'))}`
        url = this.add_params(url,params);
        return url;
    }

    async post(url,jsonData = {},notCheck= true):Promise<Result<any>> {
        try {
            url=url===undefined?'':url;
            const rsq = await axios.post(this.baseUrl+url, jsonData,{
                headers: this.auth_headers()
            });
            if (notCheck) {
                this.check(rsq.data);
            }
            return rsq.data;
        } catch (e) {
            // NotyFail(e?.message??JSON.stringify(e));
            throw e
        }
    }

    public getUrl(url) {
        return this.baseUrl + url;
    }

    async post_form_data(url,form_data:FormData) {
        try {
            url=url===undefined?'':url;
            const rsq = await axios.post(this.baseUrl+url, form_data,
                {
                    headers: this.auth_headers({'Content-Type': 'multipart/form-data'})
                });
            this.check(rsq.data);
            return rsq.data
        } catch (e) {
            // NotyFail(JSON.stringify(e));
            return null;
        }
    }

    async put(url,file,progressFun) {
        try {
            url=url===undefined?'':url;
            // 创建 FormData 对象
            const formData = new FormData();
            formData.append('file', file);
            const rsq = await axios.put(this.baseUrl+url, formData,
                {
                    headers: this.auth_headers({'Content-Type': 'multipart/form-data'}),
                    onUploadProgress: (progressEvent) => {
                        // 上传进度监听
                        if (progressFun) {
                            progressFun(progressEvent);
                        }

                    }
                });
            this.check(rsq.data);
            return rsq.data
        } catch (e) {
            // NotyFail(JSON.stringify(e));
            throw e;
        }
    }

    async delete(url,jsonData?:any) {
       try {
           url=url===undefined?'':url;
           const rsq = await axios.delete(this.baseUrl+url,{
               headers: this.auth_headers()
           });
           this.check(rsq.data);
           return rsq.data
       }catch (e) {
           // NotyFail(JSON.stringify(e));
           throw e
       }
    }

    public   have_http_method(method_name) {
        return axios[method_name];
    }

    public async sse_post(
        url: string,
        jsonData: any = {},
        {
            onMessage,
            onDone,
            onError
        }: {
            onMessage?: (data: string) => void;
            onDone?: (meta?: { once_messages_list?: any[] }) => void;
            onError?: (err: any) => void;
        } = {}
    ) {
        const controller = new AbortController();
        let metaData: { once_messages_list?: any[] } | undefined;
        // onerror	网络错误 / 500	默认：重试
        // onclose	连接断开	默认：重试
        try {
            await fetchEventSource(this.baseUrl + url, {
                method: 'POST',
                headers: this.auth_headers({'Content-Type': 'application/json'}),
                body: JSON.stringify(jsonData),
                signal: controller.signal,

                onmessage: (event) => {
                    if (event.data === '[DONE]') {
                        controller.abort();   // ⭐ 关键
                        onDone?.(metaData);
                        return;
                    }
                    // 检查是否是 meta 数据
                    try {
                        const parsed = JSON.parse(event.data);
                        if (parsed.__meta__) {
                            metaData = parsed;
                            return;
                        }
                    } catch {
                        // 普通文本，继续
                    }
                    onMessage?.(event.data);
                },

                onerror: (err) => {
                    controller.abort();       // ⭐ 防止无限重试
                    onError?.(err);
                    onDone?.(metaData);
                    throw err
                },
                onclose:()=>{
                    onDone?.(metaData);
                },
                openWhenHidden: true
            });
        } catch (err) {
            onError?.(err);
        }
    }

}
