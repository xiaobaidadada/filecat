import {
    dir_mount_info,
    FileCompressPojo,
    FileCompressType,
    FileInfo,
    FileInfoItemData,
    FileItemData,
    FileTreeList,
    FileTypeEnum,
    GetFilePojo,
    LogViewerPojo,
    PathResolution
} from "../../../common/file.pojo";
// import {config} from "../../other/config";
import fs, {Stats, WriteStream} from "fs";
import {Readable} from "stream";
import fse from 'fs-extra'
import path from "path";
import {Fail, Result, Sucess} from "../../../common/Result";
import {
    conflict_item,
    conflict_resolve,
    cutCopyReq,
    file_deep_search_item,
    file_deep_search_line,
    file_deep_search_req,
    file_share_item,
    file_task_type,
    fileInfoReq,
    newFileReq,
    sqliteQueryReq,
    sqliteQueryResult,
    ws_file_upload_req
} from "../../../common/req/file.req";
import {file_task_progress} from "./file_task_progress";
import {new_file_content} from "./new_file_content";
import {formatFileSize} from "../../../common/ValueUtil";
import {settingService} from "../setting/setting.service";
import {CmdType, WsData} from "../../../common/frame/WsData";
import {Wss, WsUtil} from "../../../common/frame/ws.server";
import {SysPojo} from "../../../common/req/sys.pojo";
import {RCode} from "../../../common/Result.pojo";
import {fileCompress} from "./file.compress";
import {get_bin_dependency} from "../bin/get_bin_dependency";
import {getFileFormat} from "../../../common/FileMenuType";
import {removeTrailingPath, trim_slashes} from "../../../common/StringUtil";
import si from "systeminformation";
import multer from 'multer';
import {Request, Response} from "express";
import {userService} from "../user/user.service";
import {SysEnum, UserAuth} from "../../../common/req/user.req";
import {FileUtil} from "./FileUtil";
import {list_paginate} from "../../../common/ListUtil";
import {isAbsolutePath} from "../../../common/path_util";
import {DataUtil} from "../data/DataUtil";
import {data_common_key, data_dir_tem_name, file_key} from "../data/data_type";
import {getSys} from "../shell/shell.service";
import fg from "fast-glob";
import {ChildProcess, spawn} from "child_process";
import {resolve_rg_path} from "./ripgrep";
import {fileWatchService} from "./file_watch.service";
import {
    as_readable,
    assert_cap,
    assert_not_mount_root,
    current_mount_info,
    file_size,
    is_dir_item,
    is_mounted,
    join_frontend_path,
    mounts_under,
    open_read,
    require_driver,
    resolve_local_path,
    stream_to_buffer,
} from "./mount_adapter";
import {pipeline} from "stream/promises";
import {FileDriver, MountDriverType} from "../mount/driver/file_driver";
import {mountService} from "../mount/mount.service";
import {file_clipboard_service} from "./file_clipboard.service";
import {ServerEvent} from "../../other/config";
import {workflowService} from "./workflow/workflow.service";
import {TcpProxyDriver} from "../mount/driver/tcp_proxy_driver";

const {node_process_watcher} = get_bin_dependency("node-process-watcher",false);

// 递归搜索的流句柄存在 wss.dataMap 里的 key，取消/断连时用它中止遍历
const SEARCH_STREAM_KEY = "file_deep_search";

// 搜索结果攒够多少条就推送一次
const SEARCH_BATCH = 50;
// 凑不满一批时的兜底推送间隔（毫秒），让小结果集也能边搜边出
const SEARCH_FLUSH_INTERVAL = 200;

/**
 * 把用户配置的排除项转成 fast-glob 的 ignore 规则。
 * exclude_names 是文件名（支持 * 通配），对任意层级的同名项都生效；
 * exclude_paths 是完整 web 路径，需要按搜索根目录转成相对路径，
 * 因为 fast-glob 的 ignore 也是相对于 cwd 的。
 */
function build_fg_ignore(base_path: string, exclude_names: string[] = [], exclude_paths: string[] = []): string[] {
    const ignore: string[] = [];
    for (const name of exclude_names) {
        const v = name.trim().replace(/^\/+/, "");
        if (!v) continue;
        // 不含斜杠时按名字匹配任意层级，用户填 node_modules 或 *.log 都是这个语义
        ignore.push(v.includes("/") ? v : `**/${v}`);
    }
    const base = decodeURIComponent(base_path).replace(/^\/+|\/+$/g, "");
    for (const p of exclude_paths) {
        const v = decodeURIComponent(p).trim().replace(/^\/+|\/+$/g, "");
        if (!v) continue;
        // exclude_paths 存的是完整 web 路径，fast-glob 的 ignore 是相对 cwd（即 base_path）的，
        // 需要对前缀剥一次；base 为空时（搜索根目录）v 本身就是完整 web 路径，直接去掉前导斜杠即可。
        let rel = v;
        if (base) {
            if (v === base) continue;
            if (v.startsWith(base + "/")) rel = v.slice(base.length + 1);
        }
        ignore.push(rel, `${rel}/**`);
    }
    return ignore;
}

const archiver = require('archiver');
const mime = require('mime-types');
const Database = get_bin_dependency("better-sqlite3", false) as any;

const iconv = require('iconv-lite');

// const encodings = [
//     'utf8', 'utf-8', 'utf16le', 'ucs2',
//     'ascii', 'latin1', 'iso-8859-1', 'windows1252',
//     'iso-8859-2', 'iso-8859-3', 'iso-8859-4', 'iso-8859-5',
//     'iso-8859-6', 'iso-8859-7', 'iso-8859-8', 'iso-8859-9',
//     'iso-8859-10', 'iso-8859-13', 'iso-8859-14', 'iso-8859-15',
//     'iso-8859-16',
//     'windows-1250', 'windows-1251', 'windows-1252', 'windows-1253',
//     'windows-1254', 'windows-1255', 'windows-1256', 'windows-1257',
//     'windows-1258',
//     'gbk', 'gb2312', 'gb18030', 'big5',
// ];

export class FileService  {

    utf8ToEncoding(utf8Str, targetEncoding, outputFormat = 'buffer') {
        // 1. 将 UTF-8 字符串编码为目标编码的 Buffer
        const buffer = iconv.encode(utf8Str, targetEncoding);

        // 2. 根据 outputFormat 返回不同格式
        switch (outputFormat.toLowerCase()) {
            case 'buffer':
                return buffer; // 直接返回 Buffer
            case 'hex':
                return buffer.toString('hex'); // 返回 Hex 字符串
            case 'base64':
                return buffer.toString('base64'); // 返回 Base64 字符串
            case 'string':
                // 仅部分编码（如 'latin1'）可以直接转字符串，其他可能乱码
                if (['latin1', 'iso-8859-1'].includes(targetEncoding.toLowerCase())) {
                    return buffer.toString('binary'); // 'binary' 是 Latin1 的别名
                } else {
                    throw new Error(`outputFormat 'string' 仅支持 'latin1' 或 'iso-8859-1' 编码`);
                }
            default:
                throw new Error(`不支持的 outputFormat: ${outputFormat}，可选 'buffer' | 'hex' | 'base64' | 'string'`);
        }
    }

    public async get_file_base_info(token:string,param_path:string):Promise<FileInfo> {
        let sysPath = decodeURIComponent(param_path)
        const root_path = settingService.getFileRootPath(token);
        if(isAbsolutePath(sysPath)) {

        } else {
            sysPath = path.join(root_path, sysPath);
        }
        userService.check_user_path(token, sysPath)
        // 挂载接管：远端协议只能提供名称/大小/修改时间，其余字段留空由前端隐藏
        const mount_res = resolve_local_path(sysPath);
        if (mount_res.match) {
            const {driver, inner_path} = require_driver(mount_res.real_path);
            const info = await driver.stat(inner_path);
            if (!info) {
                throw new Error("路径不存在");
            }
            const mtime = info.mtime ? new Date(info.mtime).getTime() : undefined;
            return {
                name: info.name,
                path: sysPath,
                size: Number(info.size ?? 0),
                isFile: info.type !== FileTypeEnum.folder,
                isSymbolicLink: Boolean(info.isLink),
                modifiedAt: mtime,
            };
        }
        const stat = await FileUtil.statSync(sysPath);
        return {
            name:  path.basename(sysPath),
            path: sysPath,
            size: stat.size,
            isFile: stat.isFile(),
            isSymbolicLink: stat.isSymbolicLink(),
            createdAt: stat.birthtime?.getTime(),
            modifiedAt: stat.mtime?.getTime(),
            accessedAt: stat.atime?.getTime(),
            mode: stat.mode,
            uid: stat.uid,
            uname: getSys() === SysEnum.win ?node_process_watcher?.get_file_owner(sysPath)?.username:node_process_watcher?.get_username_by_uid(stat.uid)
        };
    }

    public resolveFilePath(token: string, param_path: string) {
        let sysPath = decodeURIComponent(param_path);
        const root_path = settingService.getFileRootPath(token);
        if (!isAbsolutePath(sysPath)) {
            sysPath = path.join(root_path, sysPath);
        }
        userService.check_user_path(token, sysPath);
        return sysPath;
    }

    /**
     * 取当前目录所在挂载的信息（用于文件列表顶部提示）。
     * 未挂载时返回 null，前端不显示提示条。
     */
    public async mount_info(sysPath: string,param_path:string) {
        return this.build_mount_info(sysPath, param_path);
    }

    /**
     * 取当前目录所在挂载的信息（用于文件列表顶部提示），未挂载或挂载总开关关闭时返回 null。
     * 挂载总开关关闭时 mountService.resolve 拿不到 match，因此这里无需再单独判断开关。
     */
    private build_mount_info(sysPath: string, param_path: string): dir_mount_info | null {
        const info = current_mount_info(sysPath);
        if (!info) {
            return null;
        }
        const inner = trim_slashes(info.path_resolution.inner_path);
        // param_path 是 URL 编码的，inner_path 是解码的，两者字符数对不上，
        // 所以按路径段剥掉挂载内的层级，剩下的才是挂载点在 URL 空间里的前缀
        const inner_seg_count = inner.split("/").filter(Boolean).length;
        const full_segs = trim_slashes(param_path).split("/").filter(Boolean);
        info.url_path = full_segs.slice(0, Math.max(0, full_segs.length - inner_seg_count)).join("/");
        // 网盘在本地是空壳，深度搜索只能在服务端做，能做的模式由驱动声明
        const {driver} = require_driver(info.path_resolution.real_path);
        info.deep_search_types = driver.deep_search_types;
        return info;
    }

    private normalizeSqliteValue(value: any): any {
        if (typeof value === "bigint") {
            return value.toString();
        }
        if (Array.isArray(value)) {
            return value.map(v => this.normalizeSqliteValue(v));
        }
        if (value && typeof value === "object") {
            if (Buffer.isBuffer(value)) {
                return value;
            }
            const result: any = {};
            for (const [key, item] of Object.entries(value)) {
                result[key] = this.normalizeSqliteValue(item);
            }
            return result;
        }
        return value;
    }

    public async sqlite_query(token: string, data: sqliteQueryReq): Promise<Result<sqliteQueryResult | string>> {
        if (typeof Database !== "function") {
            return Fail("sqlite3 lib not load", RCode.Fail);
        }
        if (!data?.path || !data?.sql) {
            return Fail("path or sql not empty", RCode.Fail);
        }
        const sysPath = this.resolveFilePath(token, data.path);

        const mount_res = resolve_local_path(sysPath);
        if (mount_res?.match?.mount?.driver === MountDriverType.tcp_proxy) {
            const {driver, inner_path} = require_driver(mount_res.real_path);
            const tcp_driver = driver as TcpProxyDriver;
            const r = await tcp_driver.request_filecat("POST","/api/file/sqlite/query",{
                body:data
            })
            return r.data
        }

        if (!await FileUtil.access(sysPath)) {
            return Fail("file not access", RCode.Fail);
        }
        const stats = await FileUtil.statSync(sysPath);
        if (!stats.isFile()) {
            return Fail("need a sqlite sql file", RCode.Fail);
        }
        const sql = data.sql.trim().replace(/;+\s*$/, "");
        // 允许任意语句（查询 + DDL/DML/维护命令），数据库以可写模式打开
        let db;
        try {
            db = new Database(sysPath, {fileMustExist: true});
            // 查询类语句：prepare 单条语句并返回结果集
            if (/^(select|with|pragma|explain)\b/i.test(sql)) {
                const stmt = db.prepare(sql);
                const rows = stmt.all().map(v => this.normalizeSqliteValue(v));
                let columns: string[] = [];
                try {
                    columns = stmt.columns().map(v => v.name);
                } catch (e) {
                    columns = [];
                }
                if (!columns.length && rows.length) {
                    columns = Object.keys(rows[0]);
                }
                const result: sqliteQueryResult = {
                    columns,
                    rows,
                    row_count: rows.length,
                };
                return Sucess(result);
            }
            // 写类语句（CREATE/DROP/ALTER/INSERT/UPDATE/DELETE/VACUUM 等）：
            // 用 exec 执行，支持以分号分隔的多条语句，返回受影响行数
            const info = db.exec(sql);
            const changes = db.prepare("SELECT changes() AS changes").get();
            const result: sqliteQueryResult = {
                columns: ["changes"],
                rows: [{changes: changes?.changes ?? 0}],
                row_count: 1,
            };
            return Sucess(result);
        } catch (e) {
            return Fail(e?.message ?? `${e}`, RCode.Fail);
        } finally {
            try {
                db?.close?.();
            } catch (e) {
                // ignore close errors
            }
        }
    }

    /**
     * 按绝对路径给文件列表补上分享信息，本地目录和挂载目录共用。
     * 分享缓存是「绝对路径 -> 分享条目」，files 和 folders 的元素都带 name，
     * 直接用所在目录的绝对路径拼出每一项的绝对路径去查。
     */
    private fill_share_list(result: GetFilePojo, dir_abs_path: string, token: string): void {
        // 关掉展示开关时不加载分享信息，列表返回更快
        if (!settingService.get_show_share_info()) return;
        if (!result.folders?.length && !result.files?.length)return;
        // 没有分享权限的用户看不到分享信息，也就不必查缓存
        if (!userService.have_user_auth(token, UserAuth.share_file, false)) return;
        const share_path_map = settingService.get_share_path_map();
        if (share_path_map.size === 0) return;
        if(result.folders?.length) {
            for (const item of result.folders) {
                const share = share_path_map.get(path.resolve(dir_abs_path, item.name));
                if (share) {
                    item.share_list = share;
                }
            }
        }
        if (result.files?.length) {
            for (const item of result.files) {
                const share = share_path_map.get(path.resolve(dir_abs_path, item.name));
                if (share) {
                    item.share_list = share;
                }
            }
        }
    }

    /**
     * 文件列表是否读取状态信息（大小/时间）。
     * 默认开启；用户关闭后本地目录只 readdir 不 stat，列表只显示名字。
     * 挂载目录不走这里，驱动 list 本来就自己带了类型和大小。
     */
    private is_file_list_stat(token: string): boolean {
        try {
            const user_data = userService.get_user_info_by_token(token);
            return user_data?.file_list_stat !== false;
        } catch (e) {
            return true;
        }
    }

    public async getFile(param_path, token): Promise<Result<GetFilePojo | string>> {
        const result: GetFilePojo = {
            files: [],
            folders: []
        };
        const root_path = settingService.getFileRootPath(token);
        let sysPath = decodeURIComponent(param_path)
        if(isAbsolutePath(sysPath)) {

        } else {
            sysPath = path.join(root_path, sysPath);
        }
        // const sysPath = is_sys_path === 1 ? `${decodeURIComponent(param_path)}` : path.join(root_path, param_path ? decodeURIComponent(param_path) : "");
        userService.check_user_path(token, sysPath)

        // 挂载接管：该路径落在某个挂载点内时，全部读写转发给对应驱动，
        // 本地物理目录下的真实文件不再被读取
        const mount_res = resolve_local_path(sysPath);
        if (mount_res.match) {
            return this.getFile_from_mount(mount_res, param_path, token);
        }

        if (!await FileUtil.access(sysPath)) {
            return Fail("路径不存在", RCode.Fail);
        }
        const stats = await FileUtil.statSync(sysPath);
        if (stats.isFile()) {
            // 单个文件
            // if (stats.size > MAX_SIZE_TXT) {
            //     return Fail("超过20MB", RCode.File_Max);
            // }
            const name = path.basename(sysPath);
            const buffer = await FileUtil.readFileSync(sysPath);
            const pojo = Sucess(buffer.toString('utf8'), RCode.PreFile);
            pojo.message = name;
            return pojo;
        }

        // 该目录下直接的挂载点（用于给这些文件夹打特殊标记）
        const mount_points = mounts_under(sysPath);
        // 状态信息关闭时只取名字和类型，不做 stat（大目录下 stat 是主要耗时）
        if (!this.is_file_list_stat(token)) {
            const dirents = await FileUtil.readdirSync(sysPath, {withFileTypes: true});
            for (const dirent of dirents) {
                const name = dirent.name;
                const filePath = path.join(sysPath, name);
                if (dirent.isDirectory()) {
                    const mp = mount_points.get(path.resolve(filePath));
                    result.folders?.push({
                        type: FileTypeEnum.folder,
                        name,
                        mtime: 0,
                        isLink: false,
                        path: param_path,
                        ...(mp ? {
                            mount: true,
                            mount_id: mp.id,
                            mount_driver: mp.driver,
                            mount_color: mp.color,
                            mount_readonly: mp.readonly,
                            mount_check_status: mp.check_status,
                        } : {}),
                    });
                } else {
                    result.files?.push({
                        type: getFileFormat(name),
                        name,
                        mtime: 0,
                        size: 0,
                        isLink: false,
                        path: path.join(param_path, name),
                    });
                }
            }
            this.fill_share_list(result, sysPath, token);
            result.mount_info = this.build_mount_info(sysPath, param_path);
            return Sucess(result);
        }
        const items = await FileUtil.readdirSync(sysPath);// 读取目录内容
        // 并发 stat，逐个 await 在大目录下会串行等很久；
        // 单个失败只跳过该项，不连累整批（catch 成 null 而不是让 Promise.all 直接 reject）
        const stats_list = await Promise.all(items.map(item =>
            FileUtil.statSync(path.join(sysPath, item)).catch(() => null)
        ));
        for (let i = 0; i < items.length; i++) {
            const item = items[i];
            const filePath = path.join(sysPath, item);
            const stats: null | Stats = stats_list[i];
            if (!stats) continue;
            const mtime = stats ? new Date(stats.mtime).getTime() : 0;
            // 这个文件夹自身是挂载点：打上挂载标记，前端会用它显示特殊底色
            const mp = mount_points.get(path.resolve(filePath));
            const mount_fields = mp ? {
                mount: true,
                mount_id: mp.id,
                mount_driver: mp.driver,
                mount_color: mp.color,
                mount_readonly: mp.readonly,
                mount_check_status: mp.check_status,
            } : {};
            // const formattedCreationTime = stats ? getShortTime(new Date(stats.mtime).getTime()) : "";
            // const size = stats ? formatFileSize(stats.size) : "";
            if (stats && stats.isFile()) {
                const type = getFileFormat(item);
                result.files?.push({
                    type: type,
                    name: item,
                    mtime: mtime,
                    size: stats.size,
                    isLink: stats?.isSymbolicLink(),
                    path: path.join(param_path, item)
                })
            } else if (stats && stats.isDirectory()) {
                result.folders?.push({
                    type: FileTypeEnum.folder,
                    name: item,
                    mtime: mtime,
                    isLink: stats?.isSymbolicLink(),
                    path: param_path,
                    ...mount_fields
                })
            } else {
                result.files?.push({
                    type: FileTypeEnum.dev,
                    name: item,
                    mtime: mtime,
                    size: stats?.size,
                    path: path.join(param_path, item)
                })
            }
        }
        this.fill_share_list(result, sysPath, token);
        result.mount_info = this.build_mount_info(sysPath, param_path);
        return Sucess(result);
    }

    /**
     * 挂载目录的「读目录 / 读文件」。
     * 与本地分支返回同样的结构，前端无需区分。
     */
    private async getFile_from_mount(res: PathResolution, param_path: string, token: string): Promise<Result<GetFilePojo | string>> {
        const {driver, inner_path, match} = require_driver(res.real_path);
        // 先判断是文件还是目录
        const info = await driver.stat(inner_path);
        if (!info) {
            return Fail("路径不存在", RCode.Fail);
        }
        if (info.type !== FileTypeEnum.folder) {
            // 单个文件：读内容返回（与本地分支一致，走 PreFile）
            const stream = await driver.read(inner_path);
            const buffer = await stream_to_buffer(stream);
            const pojo = Sucess(buffer.toString("utf8"), RCode.PreFile);
            pojo.message = info.name;
            return pojo;
        }

        // 目录：列子项
        // 注意：这里的子项本身不是「挂载点」，不能被标记为 mount，
        // 否则进入挂载目录后里面的每一项都会带挂载底色。
        const result: GetFilePojo = {files: [], folders: []};
        const items = await driver.list(inner_path);
        for (const item of items) {
            const full_path = join_frontend_path(param_path, item.name);
            const base: FileItemData = {
                ...item,
                path: full_path,
            };
            if (item.type === FileTypeEnum.folder) {
                result.folders?.push(base);
            } else {
                result.files?.push(base);
            }
        }
        this.fill_share_list(result, res.real_path, token);
        result.mount_info = this.build_mount_info(res.real_path, param_path);
        return Sucess(result);
    }

    /**
     * 递归搜索（WS 流式）。
     * search_type 为 name 时用 fast-glob 按文件名匹配；
     * 为 content 时用 ripgrep 按文件内容匹配，ripgrep 不可用则降级为 JS 逐文件读取。
     * 边遍历边把命中推给前端，用户可以随时取消；连接断开时也会自动停止。
     */
    public async file_deep_search(data: WsData<file_deep_search_req>) {
        const param = data.context as file_deep_search_req;
        const k = (param.keyword ?? "").trim();
        if (!k) {
            return;
        }
        if (param.search_type === "content") {
            // 内容搜索要在本地逐文件扫，挂载目录在本机是空壳，
            // 扫了也只会是空结果，直接结束（前端已按挂载能力隐藏该模式）
            const wss = data.wss as Wss;
            const root_path = settingService.getFileRootPath(wss.token);
            const is_mount = this.deep_search_dirs(param)
                .some(p => resolve_local_path(path.join(root_path, p)).match);
            if (is_mount) {
                wss.send(CmdType.file_deep_search_end, true);
                return;
            }
            return this.file_deep_search_content(data, k);
        }
        return this.file_deep_search_name(data, k);
    }

    /**
     * 走驱动侧的搜索（目前只有百度网盘实现）。
     * 驱动一次返回全部结果，这里分批下发给前端，行为与本地搜索保持一致。
     */
    private async file_deep_search_by_driver(
        data: WsData<file_deep_search_req>,
        k: string,
        driver: FileDriver,
        inner_path: string,
        web_path: string,
        // 多目录搜索时由外层统一发结束包，单个目录搜完不能直接结束整次搜索
        send_end = true,
    ) {
        const wss = data.wss as Wss;
        try {
            const found = await driver.search(inner_path, k);
            // v.path 是挂载点内的完整路径，而 web_path 末尾多带了一段 inner_path，
            // 先按路径段剥掉这段，得到挂载点的 web 路径，再拼 v.path 才不会出现盘符重复
            const inner_segs = inner_path.split("/").filter(Boolean);
            const web_segs = web_path.split("/").filter(Boolean);
            if (inner_segs.length && web_segs.slice(-inner_segs.length).join("/") === inner_segs.join("/")) {
                web_segs.splice(web_segs.length - inner_segs.length, inner_segs.length);
            }
            const mount_web = web_segs.join("/");
            const items: file_deep_search_item[] = found.map(v => ({
                name: v.name,
                path: ("/" + [mount_web, v.path.replace(/^\/+/, "")].join("/")).replace(/\/+/g, "/"),
                is_dir: v.type === FileTypeEnum.folder,
                // 驱动搜索能直接拿到大小，本地扫描拿不到
                size: v.size,
            }));
            for (let i = 0; i < items.length; i += SEARCH_BATCH) {
                wss.send(CmdType.file_deep_search_data, items.slice(i, i + SEARCH_BATCH));
            }
        } catch (e) {
            console.error("挂载搜索失败：", e);
        }
        if (send_end) wss.send(CmdType.file_deep_search_end, true);
    }

    /** 按文件名递归搜索 */
    private async file_deep_search_name(data: WsData<file_deep_search_req>, k: string) {
        const wss = data.wss as Wss;
        const param = data.context as file_deep_search_req;
        const token = wss.token;
        const root_path = settingService.getFileRootPath(token);

        // 搜索目录：有选中文件时只搜这些文件所在目录，否则用当前目录
        const dirs = this.deep_search_dirs(param);
        if (!dirs.length) {
            wss.send(CmdType.file_deep_search_end, true);
            return;
        }

        // 每个目录都可能是独立挂载点：能服务端搜索的交驱动，其余走本地扫描
        for (const web_path of dirs) {
            try {
                const sysPath = path.join(root_path, web_path);
                userService.check_user_path(token, sysPath);
                const mount_res = resolve_local_path(sysPath);
                if (mount_res.match) {
                    const {driver, inner_path} = require_driver(mount_res.real_path);
                    // 挂载点不支持服务端搜索（如 sftp、smb）就跳过，本地扫空壳目录没有意义
                    if (driver.search) {
                        await this.file_deep_search_by_driver(data, k, driver, inner_path, web_path, false);
                        continue;
                    }
                    continue;
                }
                await this.file_deep_search_scan(data, k, web_path, sysPath);
            } catch (e) {
                // 单个目录失败不影响其他目录，搜完统一发结束包
                console.error("深度搜索目录失败：", web_path, e);
            }
        }
        wss.send(CmdType.file_deep_search_end, true);
    }

    /** 需要搜索的目录列表：优先用选中文件所在目录，否则用当前目录 */
    private deep_search_dirs(param: file_deep_search_req): string[] {
        // 前端传的是 web 路径（/ 分隔），直接按 / 取父目录，不用 path.dirname 以免平台差异
        const dir_of = (f: string) => {
            const p = decodeURIComponent(f).replace(/\\/g, "/");
            const i = p.lastIndexOf("/");
            return i < 0 ? "" : p.slice(0, i);
        };
        const raw = param.select_files?.length
            ? param.select_files.map(dir_of)
            : [decodeURIComponent(param.param_path ?? "")];
        // 去重，同一目录下的多个文件只搜一次
        return Array.from(new Set(raw.map(p => p.replace(/^\/+|\/+$/g, ""))));
    }

    /** 在单个目录里用 fast-glob 递归扫描文件名 */
    private async file_deep_search_scan(data: WsData<file_deep_search_req>, k: string, web_path: string, sysPath: string) {
        const wss = data.wss as Wss;
        const param = data.context as file_deep_search_req;
        // 扫描结束（正常/出错/正则无效）时让外层继续处理下一个目录
        let resolve_scan: () => void;
        const scan_done = new Promise<void>(r => resolve_scan = r);
        // 关键词里的 glob 元字符要转义，否则用户输入 * 会被当作通配符。
        // 勾选正则时不转义，但要做合法性校验，非法正则直接返回空结果而不是抛错。
        let regex: RegExp | null = null;
        if (param.is_regex) {
            try {
                regex = new RegExp(k, param.ignore_case ? "i" : "");
            } catch (e) {
                console.error("文件名搜索正则无效：", e);
                resolve_scan!();
                return scan_done;
            }
        }
        // 正则模式无法用 glob 表达，先全量列出再逐个用正则匹配文件名；
        // 非正则模式直接用 glob 匹配，交给 fast-glob 提前剪枝，更快。
        const pattern = regex ? "**/*" : "**/*" + k.replace(/[*?[\]{}()!+@]/g, "\\$&") + "*";
        const stream = fg.stream(pattern, {
            cwd: sysPath,
            onlyFiles: false,
            dot: true,
            followSymbolicLinks: false,
            suppressErrors: true,
            // 让目录结果自带尾斜杠，前端据此区分文件和目录，无需再 stat
            markDirectories: true,
            // 非正则模式下忽略大小写由 fast-glob 直接支持
            caseSensitiveMatch: !param.ignore_case,
            ignore: build_fg_ignore(web_path, param.exclude_names, param.exclude_paths),
        });

        // 攒一批再发，避免命中很多时每条都发一个 WS 包；
        // 短时间内凑不满一批也定时兜底发出去，小结果集能边搜边出
        let buffer: file_deep_search_item[] = [];
        // 兜底推送的定时器，收尾/取消/出错时都要清掉
        let flush_timer: NodeJS.Timeout | null = null;
        const clear_flush_timer = () => {
            if (!flush_timer) return;
            clearTimeout(flush_timer);
            flush_timer = null;
        };
        const flush = () => {
            clear_flush_timer();
            if (!buffer.length || aborted) return;
            wss.send(CmdType.file_deep_search_data, buffer);
            buffer = [];
        };
        const schedule_flush = () => {
            if (flush_timer) return;
            flush_timer = setTimeout(() => {
                flush_timer = null;
                if (!buffer.length || aborted) return;
                wss.send(CmdType.file_deep_search_data, buffer);
                buffer = [];
            }, SEARCH_FLUSH_INTERVAL);
        };

        // 取消：客户端主动取消或连接断开都会走到这里，abort 后流会停止遍历
        let aborted = false;
        const abort = () => {
            if (aborted) return;
            aborted = true;
            // 必须回收定时器，否则断连后它仍会挂到超时，闭包里的数据也释放不掉
            clear_flush_timer();
            buffer = [];
            wss.dataMap.delete(SEARCH_STREAM_KEY);
            (stream as any).destroy?.();
        };
        wss.setClose(abort);
        wss.dataMap.set(SEARCH_STREAM_KEY, abort);

        stream.on("data", (entry: string) => {
            if (aborted) return;
            const rel = entry.replace(/\\/g, "/");
            // markDirectories 会给目录加尾斜杠，去掉后再拼，目录标记单独用 is_dir 表示
            const is_dir = rel.endsWith("/");
            const pure_rel = is_dir ? rel.slice(0, -1) : rel;
            const name = path.basename(pure_rel);
            // 正则模式是全量遍历，这里按文件名过滤
            if (regex && !regex.test(name)) return;
            buffer.push({
                name,
                path: ("/" + [web_path, pure_rel].join("/")).replace(/\/+/g, "/"),
                is_dir,
            });
            if (buffer.length >= SEARCH_BATCH) {
                flush();
            } else {
                schedule_flush();
            }
        });
        stream.on("end", () => {
            if (aborted) return;
            flush();
            clear_flush_timer();
            buffer = [];
            wss.dataMap.delete(SEARCH_STREAM_KEY);
            resolve_scan();
        });
        // 这里是异步事件回调，throw 不会冒泡到 handler 的 catch，会变成 uncaught exception 把进程打挂。
        // 搜索失败只影响这一次搜索，收尾并记日志即可，不能影响服务
        stream.on("error", (e: any) => {
            if (aborted) return;
            aborted = true;
            clear_flush_timer();
            buffer = [];
            wss.dataMap.delete(SEARCH_STREAM_KEY);
            console.error("递归搜索失败：", e);
            resolve_scan();
        });
        return scan_done;
    }

    /**
     * 按文件内容递归搜索。
     * 优先用 ripgrep（快且天然遵守 .gitignore），当前平台没有二进制时降级为 JS 逐文件读取。
     * 用户填的内容默认按字面量匹配，勾选「正则」后才当作正则解析。
     */
    private async file_deep_search_content(data: WsData<file_deep_search_req>, k: string) {
        const wss = data.wss as Wss;
        const param = data.context as file_deep_search_req;
        const token = wss.token;
        const root_path = settingService.getFileRootPath(token);
        // 内容搜索只在本地目录进行，有选中文件时用它们所在目录
        const web_path = this.deep_search_dirs(param)[0] ?? "";
        const sysPath = path.join(root_path, web_path);
        userService.check_user_path(token, sysPath);

        const show_line = !!param.show_match_line;
        const ignore_case = !!param.ignore_case;
        // 用户没勾正则时把关键词转义成字面量，避免输入 . 或 ( 被当成元字符
        const pattern = param.is_regex ? k : k.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

        const BATCH = SEARCH_BATCH;
        let buffer: file_deep_search_item[] = [];
        let aborted = false;
        let child: ChildProcess | null = null;
        // 兜底推送的定时器，任何时候收尾都要清掉，否则断连后仍会挂着，闭包里数据也释放不掉
        let flush_timer: NodeJS.Timeout | null = null;
        // 已产出过结果的文件路径。buffer 发出后就清空了，后续同文件的命中行不能再追加，
        // 用这个集合去重，避免一个文件刷满整个列表
        const emitted = new Set<string>();

        const clear_flush_timer = () => {
            if (!flush_timer) return;
            clearTimeout(flush_timer);
            flush_timer = null;
        };
        const flush = () => {
            clear_flush_timer();
            if (!buffer.length || aborted) return;
            wss.send(CmdType.file_deep_search_data, buffer);
            buffer = [];
        };
        // 凑不满一批时也定时推出去，避免小结果集要等到搜索结束才显示
        const schedule_flush = () => {
            if (flush_timer) return;
            flush_timer = setTimeout(() => {
                flush_timer = null;
                if (!buffer.length || aborted) return;
                wss.send(CmdType.file_deep_search_data, buffer);
                buffer = [];
            }, SEARCH_FLUSH_INTERVAL);
        };
        const abort = () => {
            if (aborted) return;
            aborted = true;
            clear_flush_timer();
            buffer = [];
            wss.dataMap.delete(SEARCH_STREAM_KEY);
            child?.kill();
        };
        wss.setClose(abort);
        wss.dataMap.set(SEARCH_STREAM_KEY, abort);
        const finish = () => {
            if (aborted) return;
            flush();
            clear_flush_timer();
            buffer = [];
            wss.dataMap.delete(SEARCH_STREAM_KEY);
            wss.send(CmdType.file_deep_search_end, true);
        };
        // 相对系统根目录的绝对路径转成前端用的 web 路径
        const to_web_path = (abs_path: string) => {
            const rel = path.relative(sysPath, abs_path).replace(/\\/g, "/");
            return ("/" + [web_path, rel].join("/")).replace(/\/+/g, "/");
        };

        const rg_path = await resolve_rg_path();
        if (!rg_path) {
            return this.file_deep_search_content_fallback(sysPath, web_path, pattern, param, data);
        }

        const args = ["--json", "--no-messages"];
        if (ignore_case) args.push("-i");
        // 每行最多这么多字节，防止单个超长行（压缩文件、单行 JSON）撑爆缓冲区
        args.push("--max-columns", "500", "--max-columns-preview");
        if (!show_line) {
            // 不需要行内容时每个文件只取一条命中，输出量小一个数量级
            args.push("--max-count", "1");
        }
        // 排除规则：名字按 glob 匹配（支持 *.log 这类通配），路径按前缀排除整个目录
        for (const name of param.exclude_names ?? []) {
            const v = name.trim();
            if (v) args.push("--glob", `!${v}`);
        }
        // 选中的具体项是完整 web 路径，ripgrep 的 glob 以搜索根目录为基准，先转成相对路径
        const rel_base = web_path.replace(/^\/+|\/+$/g, "");
        for (const p of param.exclude_paths ?? []) {
            const v = p.trim().replace(/^\/+|\/+$/g, "");
            if (!v) continue;
            const rel = rel_base && v.startsWith(rel_base + "/") ? v.slice(rel_base.length + 1) : v;
            args.push("--glob", `!${rel}`, "--glob", `!${rel}/**`);
        }
        args.push("--", pattern, sysPath);

        child = spawn(rg_path, args, {windowsHide: true});
        let stdout_buf = "";
        let stderr_buf = "";

        const handle_line = (line: string) => {
            if (aborted || !line) return;
            let msg: any;
            try {
                msg = JSON.parse(line);
            } catch {
                return;
            }
            if (msg.type !== "match") return;
            const msg_path: string = msg.data?.path?.text ?? "";
            if (!msg_path) return;
            const web_file_path = to_web_path(msg_path);

            // 不显示行时每个文件只会有一条 match（--max-count 1），直接产出一条结果
            if (!show_line) {
                if (emitted.has(web_file_path)) return;
                emitted.add(web_file_path);
                buffer.push({
                    name: path.basename(msg_path),
                    path: web_file_path,
                    is_dir: false,
                });
                if (buffer.length >= BATCH) {
                    flush();
                } else {
                    schedule_flush();
                }
                return;
            }
            const raw_text: string = msg.data?.lines?.text ?? "";
            const text = raw_text.replace(/\r?\n$/, "");
            const line_no: number = msg.data?.line_number ?? 0;
            // 同一个文件的多行命中合并成一条结果，避免一个文件刷满整个列表
            const exist = buffer.find(f => f.path === web_file_path);
            if (exist) {
                exist.lines!.push({line: line_no, text});
                return;
            }
            // 该文件这条结果已经发送过了，不能再追加（前端收不到已发出对象的后续修改）
            if (emitted.has(web_file_path)) return;
            emitted.add(web_file_path);
            buffer.push({
                name: path.basename(msg_path),
                path: web_file_path,
                is_dir: false,
                lines: [{line: line_no, text}],
            });
            if (buffer.length >= BATCH) {
                flush();
            } else {
                schedule_flush();
            }
        };

        child.stdout?.on("data", (chunk: Buffer) => {
            if (aborted) return;
            stdout_buf += chunk.toString("utf8");
            const parts = stdout_buf.split("\n");
            // 最后一段可能是半行，留到下次
            stdout_buf = parts.pop() ?? "";
            for (const line of parts) handle_line(line);
        });
        child.stderr?.on("data", (chunk: Buffer) => {
            stderr_buf += chunk.toString("utf8");
        });
        child.on("error", (e) => {
            if (aborted) return;
            aborted = true;
            clear_flush_timer();
            buffer = [];
            wss.dataMap.delete(SEARCH_STREAM_KEY);
            console.error("内容搜索失败：", e);
            wss.send(CmdType.file_deep_search_end, true);
        });
        // 用 close 而不是 exit：close 保证 stdio 已经读完，不会丢最后一批结果
        child.on("close", (code) => {
            if (aborted) return;
            if (stdout_buf) handle_line(stdout_buf);
            stdout_buf = "";
            // 退出码 1 是「没有命中」，属于正常结束；2 才是真的出错
            if (code === 2) {
                console.error("内容搜索出错：", stderr_buf.slice(0, 2000));
            }
            finish();
        });
    }

    /**
     * 内容搜索降级实现：没有 ripgrep 时用 fast-glob 列出文件再逐个读取。
     * 只读文本文件，二进制文件靠文件中是否含 \0 判断后跳过。
     */
    private async file_deep_search_content_fallback(
        sysPath: string, web_path: string, pattern: string, param: file_deep_search_req, data: WsData<file_deep_search_req>,
    ) {
        const wss = data.wss as Wss;
        const show_line = !!param.show_match_line;
        let regex: RegExp;
        try {
            regex = new RegExp(pattern, param.ignore_case ? "i" : "");
        } catch (e) {
            console.error("内容搜索正则无效：", e);
            wss.send(CmdType.file_deep_search_end, true);
            return;
        }
        const stream = fg.stream("**/*", {
            cwd: sysPath,
            onlyFiles: true,
            dot: true,
            followSymbolicLinks: false,
            suppressErrors: true,
            ignore: build_fg_ignore(web_path, param.exclude_names, param.exclude_paths),
        });
        let aborted = false;
        let buffer: file_deep_search_item[] = [];
        // 兜底推送的定时器，收尾/取消/出错时都要清掉
        let flush_timer: NodeJS.Timeout | null = null;
        const clear_flush_timer = () => {
            if (!flush_timer) return;
            clearTimeout(flush_timer);
            flush_timer = null;
        };
        const flush = () => {
            clear_flush_timer();
            if (!buffer.length || aborted) return;
            wss.send(CmdType.file_deep_search_data, buffer);
            buffer = [];
        };
        const schedule_flush = () => {
            if (flush_timer) return;
            flush_timer = setTimeout(() => {
                flush_timer = null;
                if (!buffer.length || aborted) return;
                wss.send(CmdType.file_deep_search_data, buffer);
                buffer = [];
            }, SEARCH_FLUSH_INTERVAL);
        };
        const abort = () => {
            if (aborted) return;
            aborted = true;
            clear_flush_timer();
            buffer = [];
            wss.dataMap.delete(SEARCH_STREAM_KEY);
            (stream as any).destroy?.();
        };
        wss.setClose(abort);
        wss.dataMap.set(SEARCH_STREAM_KEY, abort);

        const pending: string[] = [];
        const BATCH = SEARCH_BATCH;
        // 串行读文件，避免一次打开几千个文件把句柄耗尽
        let working = false;
        const drain = async () => {
            if (working) return;
            working = true;
            while (pending.length && !aborted) {
                const rel = pending.shift()!;
                const abs = path.join(sysPath, rel);
                let content: string;
                try {
                    const st = await FileUtil.statSync(abs);
                    // 跳过超大文件，避免把内存读爆
                    if (st.size > 2 * 1024 * 1024) continue;
                    const buf = await FileUtil.readFileSync(abs);
                    // 含 \0 视为二进制文件
                    if (buf.includes(0)) continue;
                    content = buf.toString("utf8");
                } catch {
                    continue;
                }
                const lines = content.split(/\r?\n/);
                const hits: file_deep_search_line[] = [];
                for (let i = 0; i < lines.length; i++) {
                    if (!regex.test(lines[i])) continue;
                    hits.push({line: i + 1, text: lines[i].slice(0, 500)});
                }
                if (!hits.length) continue;
                buffer.push({
                    name: path.basename(rel),
                    path: ("/" + [web_path, rel.replace(/\\/g, "/")].join("/")).replace(/\/+/g, "/"),
                    is_dir: false,
                    lines: show_line ? hits : undefined,
                });
                if (buffer.length >= BATCH) {
                    flush();
                } else {
                    schedule_flush();
                }
            }
            working = false;
        };

        stream.on("data", (entry: string) => {
            if (aborted) return;
            pending.push(entry);
            drain();
        });
        // 等所有待处理文件读完再收尾，否则会丢最后一批结果
        stream.on("end", async () => {
            while ((pending.length || working) && !aborted) {
                await new Promise(r => setTimeout(r, 50));
            }
            if (aborted) return;
            flush();
            clear_flush_timer();
            buffer = [];
            wss.dataMap.delete(SEARCH_STREAM_KEY);
            wss.send(CmdType.file_deep_search_end, true);
        });
        stream.on("error", (e: any) => {
            if (aborted) return;
            aborted = true;
            clear_flush_timer();
            buffer = [];
            wss.dataMap.delete(SEARCH_STREAM_KEY);
            console.error("内容搜索失败：", e);
            wss.send(CmdType.file_deep_search_end, true);
        });
    }

    /** 取消正在进行的递归搜索 */
    public file_deep_search_cancel(data: WsData<any>) {
        const wss = data.wss as Wss;
        const abort = wss.dataMap.get(SEARCH_STREAM_KEY);
        if (abort) abort();
    }

    public async get_list(token: string, param_path:string, page_num:number, page_size:number, search?:string) {
        const result: GetFilePojo = {
            folders: [],
            files: []
        };
        const root_path = settingService.getFileRootPath(token);
        const sysPath = path.join(root_path, param_path ? decodeURIComponent(param_path) : "");
        userService.check_user_path(token, sysPath)

        // 挂载接管
        const mount_res = resolve_local_path(sysPath);
        if (mount_res.match) {
            return this.get_list_from_mount(mount_res, param_path, page_num, page_size, token, search);
        }

        let items = await FileUtil.readdirSync(sysPath);// 读取目录内容
        // 该目录下直接的挂载点（用于给这些文件夹打特殊标记）
        const mount_points = mounts_under(sysPath);
        // 如果传入了 search 参数，先按照名称过滤
        if (search && search.trim()) {
            const keyword = search.trim().toLowerCase();
            items = items.filter(item => item.toLowerCase().includes(keyword));
        }
        items = list_paginate(items, page_num,page_size).list;
        for (const item of items) {
            const filePath = path.join(sysPath, item);
            // 获取文件或文件夹的元信息
            let stats: null | Stats = null;
            try {
                stats = await FileUtil.statSync(filePath);
            } catch (e) {
                // console.log("读取错误", e);
            }
            let type:FileTypeEnum
            let p:string
            let size
            if(!stats) continue;
            if(stats.isFile()) {
                type = getFileFormat(item);
                p = path.join(param_path, item)
                size = stats.size
            } else if(stats.isDirectory()) {
                type = FileTypeEnum.folder;
                p = param_path
            } else {
                type = FileTypeEnum.dev;
                p = path.join(param_path, item)
                size = stats.size
            }
            const mtime = stats ? new Date(stats.mtime).getTime() : 0;

            const pojo: FileItemData = {
                type,
                name: item,
                mtime: mtime,
                size,
                isLink: stats?.isSymbolicLink(),
                path: p
            }
            // 这个文件夹自身是挂载点：打上挂载标记，前端会用它显示特殊底色
            const mp = mount_points.get(path.resolve(filePath));
            if (mp) {
                pojo.mount = true;
                pojo.mount_id = mp.id;
                pojo.mount_driver = mp.driver;
                pojo.mount_color = mp.color;
                pojo.mount_readonly = mp.readonly;
                pojo.mount_check_status = mp.check_status;
            }
            result.files.push(pojo)
        }
        this.fill_share_list(result, sysPath, token);
        result.mount_info = this.build_mount_info(sysPath, param_path);
        return Sucess(result);
    }

    /**
     * 挂载目录的分页列表。
     * 网盘一般没有服务端分页，统一在本地做（拉回列表后切片），并对 search 做前端过滤。
     */
    private async get_list_from_mount(
        res: PathResolution,
        param_path: string,
        page_num: number,
        page_size: number,
        token: string,
        search?: string
    ): Promise<Result<GetFilePojo>> {
        const {driver, inner_path} = require_driver(res.real_path);
        const result: GetFilePojo = {folders: [], files: []};
        // 该目录下直接的挂载点（用于给这些文件夹打特殊标记，而不是标记里面的内容）
        const mount_points = mounts_under(res.real_path);
        let items = await driver.list(inner_path);
        // 搜索过滤
        if (search && search.trim()) {
            const keyword = search.trim().toLowerCase();
            items = items.filter(item => item.name.toLowerCase().includes(keyword));
        }
        // 统一按名称排序，保证分页结果稳定
        items = items.slice().sort((a, b) => a.name.localeCompare(b.name));
        items = list_paginate(items, page_num, page_size).list;
        for (const item of items) {
            const pojo: FileItemData = {
                ...item,
                path: join_frontend_path(param_path, item.name),
            };
            const mp = mount_points.get(path.resolve(res.real_path, item.name));
            if (mp) {
                pojo.mount = true;
                pojo.mount_id = mp.id;
                pojo.mount_driver = mp.driver;
                pojo.mount_color = mp.color;
                pojo.mount_readonly = mp.readonly;
                pojo.mount_check_status = mp.check_status;
            }
            result.files.push(pojo);
        }
        this.fill_share_list(result, res.real_path, token);
        result.mount_info = this.build_mount_info(res.real_path, param_path);
        return Sucess(result);
    }

    // folder_size_info:Map<string,{num:number,size:number}> = new Map();
    public async get_folder_info(fpath: string, token, wss: Wss) {
        const sysPath = path.join(settingService.getFileRootPath(token), decodeURIComponent(fpath));
        userService.check_user_path(token, sysPath);
        // 挂载目录的统计要逐个远端请求，代价过高，直接不统计，前端保持无大小
        if (resolve_local_path(sysPath).match) {
            return;
        }
        node_process_watcher?.on_folder_size(sysPath, (file_num: number, total_size: number) => {
            wss.send(CmdType.folder_size_info, [file_num, total_size]);
        });
        wss.setClose(() => {
            node_process_watcher?.stop_folder_size(sysPath);
        })
    }

    public async stop_folder_info(fpath: string, token) {
        const sysPath = path.join(settingService.getFileRootPath(token), decodeURIComponent(fpath));
        userService.check_user_path(token, sysPath);
        node_process_watcher?.stop_folder_size(sysPath);
    }

    public async getFileInfo(type: FileTypeEnum, fpath: string, token, wss?: Wss) {
        let info: FileInfoItemData = {};
        // 与 getFile 保持一致：传入绝对路径时直接使用，否则拼到用户根目录下
        let sysPath = decodeURIComponent(fpath)
        if (!isAbsolutePath(sysPath)) {
            sysPath = path.join(settingService.getFileRootPath(token), sysPath);
        }
        userService.check_user_path(token, sysPath)
        switch (type) {
            case FileTypeEnum.folder:
                // 挂载目录：显示网盘容量（如果驱动能查），而不是本地磁盘容量
                const mount_res = resolve_local_path(sysPath);
                if (mount_res.match) {
                    const q = await require_driver(mount_res.real_path).driver.quota().catch(() => null);
                    if (q) {
                        info.total_size = q.total;
                        info.used_size = q.used;
                        info.left_size = q.total - q.used;
                    }
                    // 无论能不能查容量，都标记为挂载，让前端展示挂载标识
                    info.mount = true;
                    info.mount_driver = mount_res.match.mount.driver;
                    info.mount_color = mount_res.match.mount.color;
                    info.now_absolute_path = sysPath;
                    return info;
                }
                if (wss) {
                    this.getDiskSizeForPath(sysPath).then(data => {
                        const result = new WsData<SysPojo>(CmdType.file_info);
                        result.context = data;
                        wss.sendData(result.encode())
                    }).catch(error => {
                        console.log(error);
                    })
                } else {
                    info = await this.getDiskSizeForPath(sysPath);
                }
                break;
            case FileTypeEnum.upload_folder: {
                const list = settingService.get_dir_upload_max_num();
                for (const it of list) {
                    if (userService.isSubPath(it.path, sysPath)) {
                        info.dir_upload_max_num_value = it;
                    }
                }
            }
                break;
            default:
                break;
        }
        info.now_absolute_path = sysPath;
        return info;
    }


    fileUploadOptions = {
        storage: multer.diskStorage({
            destination: (req: any, file: any, cb: any) => {
                // return cb(new Error("Custom error: Path issue"));
                cb(null, req.fileDir);  // 存储路径
            },
            filename: (req: any, file: any, cb: any) => {
                // file.originalname
                cb(null, req.fileName);
            }
        })
    };

    // 上传文件 必须 保证文件所在的文件夹已经存在了
    upload = multer({
        storage: this.fileUploadOptions.storage,
        // limits: { fileSize: 1024 * 1024 * 2 }, // 限制文件大小为 2MB 无限制
    }).single('file');

    upload_num_set = {} as any;

    /**
     * 挂载场景专用的上传中间件。
     * 目标可能是几百 MB 的网盘文件，不能整个放进内存（原来的 memoryStorage 会直接吃满）。
     * 这里落到系统临时目录，写完再以流的方式转给驱动，内存占用与文件大小无关。
     */
    upload_mount = multer({
        storage: multer.diskStorage({
            destination: (req: any, file: any, cb: any) => {
                const dir = DataUtil.get_tem_path(data_dir_tem_name.mount_upload_file_dir);
                cb(null, dir);
            },
            filename: (req: any, file: any, cb: any) => {
                cb(null, `${Date.now()}_${Math.random().toString(36).slice(2)}`);
            }
        }),
    }).single('file');

    public async uploadFile(filePath, req: Request, res: Response, token) {

        const sysPath = path.join(settingService.getFileRootPath(token), filePath ? decodeURIComponent(filePath) : "");
        userService.check_user_path(token, sysPath);
        userService.check_user_only_path(token, sysPath);

        // 挂载接管：目标落在挂载点内时，走内存上传 + 流转给驱动
        const mount_res = resolve_local_path(sysPath);
        if (mount_res.match) {
            return this.upload_to_mount(mount_res, req, res);
        }

        // if (!file) {
        //     // 目录
        if ((req.query.dir === "1")) {
            // 目录不存在，创建目录
            if (!await FileUtil.access(sysPath)) await FileUtil.mkdirSync(sysPath, {recursive: true});
            return;
        }
        //     return;
        // }
        let upload_max_key;
        let max_num;
        for (const it of settingService.get_dir_upload_max_num()) {
            if (userService.isSubPath(it.path, sysPath) && it.sys_upload_num !== undefined) {
                upload_max_key = it.path;
                max_num = it.sys_upload_num;
            }
        }
        if (upload_max_key) {
            let v = this.upload_num_set[upload_max_key];
            if (v === undefined) {
                v = 1;
            } else {
                v++;
            }
            if (v > max_num) throw " upload file num max ";
            this.upload_num_set[upload_max_key] = v;
        }
        req['fileDir'] = path.dirname(sysPath);
        req['fileName'] = path.basename(sysPath);
        req.on('close', () => {
            // console.log('PUT 请求上传断开（连接意外关闭）');
            if (upload_max_key) {
                if (this.upload_num_set[upload_max_key]) {
                    this.upload_num_set[upload_max_key]--;
                }
            }
        });
        return new Promise((resolve) => {
            try {
                this.upload(req, res, (err) => {
                    if (err) {
                        console.log(err);
                    }
                    // 成功上传
                    if (upload_max_key) {
                        if (this.upload_num_set[upload_max_key]) {
                            this.upload_num_set[upload_max_key]--;
                        }
                    }
                    resolve(1);
                });
            } catch (e) {
                if (upload_max_key) {
                    if (this.upload_num_set[upload_max_key]) {
                        this.upload_num_set[upload_max_key]--;
                    }
                }
                resolve(1);
            }
        })
        // 写入文件
        // fs.writeFileSync(sysPath, file.buffer);
        //multer 默认使用 return new Multer({}) 默认memoryStorage 这种方式 buffer 不属于v8内存管理  所以内存释放的比较慢
    }

    /**
     * 上传到挂载目录。
     * 文件先由 multer 落到临时目录，再以读流交给驱动，最后无论成败都删掉临时文件。
     * 这样内存占用与文件大小无关，也不会在服务器上长期留文件。
     */
    private upload_to_mount(mount_diff: PathResolution, req: Request, res: Response): Promise<any> {
        const mnt_r = require_driver(mount_diff.real_path);
        assert_cap(mnt_r.driver, "write", "上传文件", mount_diff.match);
        return new Promise((resolve) => {
            this.upload_mount(req, res, async (err: any) => {
                const file = (req as any).file;
                const temp_path: string | undefined = file?.path;
                try {
                    if (err) {
                        console.log("挂载上传失败：", err);
                        resolve(Fail(err?.message ?? "上传失败"));
                        return;
                    }
                    if (!file) {
                        // 仅创建目录（前端 dir=1）
                        if (req.query.dir === "1") {
                            await mnt_r.driver.mkdir(mnt_r.inner_path);
                            resolve(Sucess(true));
                            return;
                        }
                        resolve(Fail("未接收到文件"));
                        return;
                    }
                    await mnt_r.driver.write(mnt_r.inner_path, fs.createReadStream(temp_path), file.size);
                    resolve(Sucess(true));
                } catch (e) {
                    console.log("挂载写入失败：", e);
                    resolve(Fail(e?.message ?? "写入失败"));
                } finally {
                    if (temp_path) {
                        await FileUtil.rm(temp_path).catch(() => {
                        });
                    }
                }
            });
        });
    }

    file_upload_count_map = new Map<string, {
        // part_size: number,
        upload_data_size: number,
        wss: Wss,
        lastModified: number,
        buffer_list: Uint8Array[],
        sys_file_max_num?: number,
        sys_file_upload_max_key?: string,
        parallel_done_num: number,
        writeStream: WriteStream
    }>();

    // file_upload_map = new Map<string, ws_file_upload_req>();

    async file_upload_pre(data: WsData<ws_file_upload_req>) {
        const param = data.context as ws_file_upload_req;
        const token = (data.wss as Wss).token;
        // const sysPath = path.join(settingService.getFileRootPath(token), param.file_path);
        const sysPath = path.join(settingService.getFileRootPath(token), param.file_path ? decodeURIComponent(param.file_path) : "");
        userService.check_user_path(token, sysPath);
        userService.check_user_only_path(token, sysPath);

        // 挂载接管：分片在内存里累积，最后一片完成时一次性写给驱动
        const mount_res = resolve_local_path(sysPath);
        if (mount_res.match) {
            const r = require_driver(mount_res.real_path);
            if (param.is_dir) {
                assert_cap(r.driver, "mkdir", "新建目录", mount_res.match);
                await r.driver.mkdir(r.inner_path);
                return;
            }
            assert_cap(r.driver, "write", "上传文件", mount_res.match);
            this.mount_upload_map.set(sysPath, {
                driver: r.driver,
                inner_path: r.inner_path,
                buffer_list: new Array(param.parallel_done_num).fill(undefined),
                parallel_done_num: 0,
                total_size: 0,
                lastModified: param.lastModified,
                chunks: [],
            });
            // 客户端中途断开（关页面、断网）时，把还没写完的分片释放掉，否则会一直挂在内存里
            (data.wss as Wss).setClose(() => this.abort_mount_upload(sysPath));
            return;
        }

        if (param.is_dir) {
            // 目录不存在，创建目录
            if (!await FileUtil.access(sysPath))
                await FileUtil.mkdirSync(sysPath, {recursive: true});
            return;
        }
        // 系统文件数量限制
        let max_num;
        let upload_max_key;
        for (const it of settingService.get_dir_upload_max_num()) {
            if (userService.isSubPath(it.path, sysPath) && it.sys_upload_num !== undefined) {
                upload_max_key = it.path;
                max_num = it.sys_upload_num;
            }
        }
        if (upload_max_key) {
            let v = this.upload_num_set[upload_max_key];
            if (v === undefined) {
                v = 1;
            } else {
                v++;
            }
            if (v > max_num) throw " upload file num max ";
            this.upload_num_set[upload_max_key] = v;
        }
        (data.wss as Wss).setClose(() => {
            // 虽然会添加多个 但是断开的时候都会消失
            if (upload_max_key) {
                if (this.upload_num_set[upload_max_key]) {
                    this.upload_num_set[upload_max_key]--;
                }
            }
        })

        let value = this.file_upload_count_map.get(sysPath);
        if (value) {
            // 有历史上传进度存在
            value.buffer_list = new Array(param.parallel_done_num).fill(undefined);
            value.parallel_done_num = 0;
            if (param.lastModified !== value.lastModified) {
                if (await FileUtil.access(sysPath)) {
                    await FileUtil.rm(sysPath);  // 删除文件
                }
            } else if (await FileUtil.access(sysPath)) {
                // 文件存在 返回历史 文件
                return {upload_data_size: value.upload_data_size};
            }
        }
        // if (fs.existsSync(sysPath)) {
        //     fs.unlinkSync(sysPath);  // 删除文件
        // }
        fileCompress.lifeStart(sysPath, upload_max_key, async (key) => {
            this.file_upload_count_map.delete(upload_max_key);
            value.writeStream.end();
            value.buffer_list = null;
            this.file_upload_count_map.delete(sysPath);
        });
        if (await FileUtil.access(sysPath)) {
            await FileUtil.truncateSync(sysPath); // 清空内容
        }
        param.file_full_path = sysPath;
        // this.file_upload_map.set(sysPath, param);
        // const part_size = 2; // 先写死为 2
        value = {
            // part_size: part_size,
            upload_data_size: 0,
            wss: (data.wss as Wss),
            lastModified: param.lastModified,
            buffer_list: new Array(param.parallel_done_num).fill(undefined),
            sys_file_max_num: max_num,
            sys_file_upload_max_key: upload_max_key,
            parallel_done_num: 0,
            writeStream: fs.createWriteStream(sysPath)
        }
        this.file_upload_count_map.set(sysPath, value);
        return {upload_data_size: value.upload_data_size};
    }

    async file_upload(data: WsData<ws_file_upload_req>) {
        const param = data.context as ws_file_upload_req;
        const token = (data.wss as Wss).token;

        // const sysPath = path.join(settingService.getFileRootPath(token), param.file_path);
        const sysPath = path.join(settingService.getFileRootPath(token), param.file_path ? decodeURIComponent(param.file_path) : "");
        userService.check_user_path(token, sysPath);
        userService.check_user_only_path(token, sysPath);
        fileCompress.lifeHeart(sysPath);

        // 挂载接管：分片累积在内存，最后一片完成时一次写给驱动
        const mount_upload = this.mount_upload_map.get(sysPath);
        if (mount_upload) {
            await this.mount_file_upload(sysPath, mount_upload, param, data);
            return;
        }

        const num_value = this.file_upload_count_map.get(sysPath);
        // file_upload_pre 没有建过状态（可能被清理或从未收到 pre），直接丢弃这一片并告知前端
        if (!num_value) {
            (data.wss as Wss).send(CmdType.file_upload, Fail("上传会话不存在，请重新上传"));
            return;
        }
        try {
            num_value.buffer_list[param.part_count] = data.bin_context; // Buffer.concat([num_value.buffer,chunkData]);
            delete data.bin_context;
            // console.log(param.chunk_index)
            num_value.parallel_done_num++;
            if (num_value.parallel_done_num !== param.parallel_done_num) {
                return;
            }
            num_value.parallel_done_num = 0;
            // console.log(param.chunk_index);
            // 写入块数据到文件
            // const add_chunk = Buffer.concat(num_value.buffer_list);
            for (const add_chunk of num_value.buffer_list) {
                // fs.appendFileSync(sysPath,add_chunk );
                num_value.writeStream.write(add_chunk);
                num_value.upload_data_size += add_chunk.length;
            }
            num_value.buffer_list.length = 0;
            num_value.buffer_list = new Array(param.parallel_done_num).fill(undefined);

            // 如果所有块都上传完
            if (param.chunk_index === param.total_chunk_index - 1) {
                if (num_value.sys_file_upload_max_key) {
                    if (this.upload_num_set[num_value.sys_file_upload_max_key]) {
                        this.upload_num_set[num_value.sys_file_upload_max_key]--;
                    }
                }
                this.file_upload_count_map.delete(sysPath);
                num_value.writeStream.end();
            }
        } catch (e) {
            console.log(e);
            if (num_value.sys_file_upload_max_key) {
                if (this.upload_num_set[num_value.sys_file_upload_max_key]) {
                    this.upload_num_set[num_value.sys_file_upload_max_key]--;
                }
            }
            num_value.writeStream.end();
            this.file_upload_count_map.delete(sysPath);
            (data.wss as Wss).send(CmdType.file_upload, Fail(e?.message ?? "上传失败"));
        }
    }

    /**
     * 挂载场景的分片上传状态（按目标路径索引）。
     * 与 file_upload_count_map 分开维护：那里绑定的是本地写流，
     * 挂载场景只需要攒分片、最后一次写出去。
     */
    mount_upload_map = new Map<string, {
        driver: any,
        inner_path: string,
        buffer_list: Uint8Array[],
        parallel_done_num: number,
        total_size: number,
        lastModified: number,
        /** 已累积的分片（整包写完即释放） */
        chunks: Buffer[],
    }>();

    /**
     * 中止一个进行中的挂载上传并释放已占用的内存。
     * 客户端断连、写入失败都会走到这里，避免分片一直挂在内存里。
     */
    private abort_mount_upload(sysPath: string) {
        const state = this.mount_upload_map.get(sysPath);
        if (!state) {
            return;
        }
        this.mount_upload_map.delete(sysPath);
        state.chunks.length = 0;
        state.buffer_list.length = 0;
    }

    /**
     * 处理挂载目标的一个上传分片。
     * 同一批并行分片（parallel_done_num 个）都到齐后才累积一次，
     * 全部分片收完后一次性作为流写给驱动 —— 数据全程在内存，不落服务器磁盘。
     *
     * bin_context 本身就是独立分配的 Uint8Array，直接持有即可，不必再复制；
     * 拼包只做一次 concat，并传入总长度避免动态扩容的反复拷贝。
     */
    private async mount_file_upload(
        sysPath: string,
        state: {
            driver: any;
            inner_path: string;
            buffer_list: Uint8Array[];
            parallel_done_num: number;
            total_size: number;
            chunks: Buffer[];
        },
        param: ws_file_upload_req,
        data: WsData<ws_file_upload_req>
    ): Promise<void> {
        try {
            state.buffer_list[param.part_count] = data.bin_context;
            delete data.bin_context;
            state.parallel_done_num++;
            if (state.parallel_done_num !== param.parallel_done_num) {
                return;
            }
            state.parallel_done_num = 0;
            // 累积这批分片
            for (const chunk of state.buffer_list) {
                if (chunk) {
                    state.total_size += chunk.length;
                    state.chunks.push(Buffer.from(chunk.buffer, chunk.byteOffset, chunk.byteLength));
                }
            }
            state.buffer_list = new Array(param.parallel_done_num).fill(undefined);

            // 最后一片：一次性写给驱动
            if (param.chunk_index === param.total_chunk_index - 1) {
                this.mount_upload_map.delete(sysPath);
                const full = Buffer.concat(state.chunks, state.total_size);
                state.chunks.length = 0;
                await state.driver.write(state.inner_path, Readable.from([full]), full.length);
            }
        } catch (e) {
            this.abort_mount_upload(sysPath);
            console.log("挂载分片上传失败：", e);
            // 写入失败要让前端知道，否则界面会停在 100% 却实际没存上
            (data.wss as Wss).send(CmdType.file_upload, Fail(e?.message ?? "上传失败"));
        }
    }

    public async deletes(token, filePath?: string) {
        if (!filePath) {
            return Sucess("1");
        }
        try {
            await this.delete_one(token, filePath);
        } catch (e) {
            if (e === "保护路径不能删除") {
                return Fail("1", RCode.PROTECT_FILE);
            }
            throw e;
        }
        return Sucess("1");
    }

    /**
     * 取消一个正在跑的批量任务。
     * 只是打标记，真正的停止由处理循环在下一个文件前检查 is_cancelled 完成，
     * 所以已经处理完的文件不会回滚。
     */
    public async task_cancel(token, task_id?: string) {
        if (!task_id) {
            return Fail("task_id is required");
        }
        const user_id = userService.get_user_info_by_token(token).id;
        if (!file_task_progress.cancel(task_id, user_id)) {
            return Fail("task not found or already finished");
        }
        return Sucess("1");
    }

    /** 批量删除：逐个处理并推送进度，单个失败不影响其余文件 */
    public async deletes_multi(token, data?: { files: string[], task_id?: string }) {
        if (!data) {
            return;
        }
        const progress = new file_task_progress(token, userService.get_user_info_by_token(token).id,
            file_task_type.delete, data.files.length, data.task_id);
        try {
            for (const file of data.files) {
                // 用户点了取消就停手，已处理的保持原样
                if (progress.is_cancelled) {
                    break;
                }
                progress.start(file);
                try {
                    await this.delete_one(token, file);
                    progress.ok();
                } catch (e) {
                    const msg = e === "cyc dir not to del" ? "回收站目录不能删除" : String(e?.message ?? e);
                    progress.fail(file, msg);
                }
            }
        } finally {
            progress.finish();
        }
    }

    /** 删除单个文件/目录，含挂载接管与回收站逻辑 */
    private async delete_one(token, filePath: string) {
        let sysPath = path.join(settingService.getFileRootPath(token), decodeURIComponent(filePath));
        userService.check_user_path(token, sysPath)
        if (userService.protectionCheck(sysPath, token) || settingService.protectionCheck(sysPath)) {
            throw "保护路径不能删除";
        }

        // 挂载接管：网盘没有回收站概念，直接调驱动的删除
        const mount_res = resolve_local_path(sysPath);
        if (mount_res.match) {
            // 删挂载点本身等于清空整个网盘，先拦截
            assert_not_mount_root(mount_res.match, "删除");
            const r = require_driver(mount_res.real_path);
            assert_cap(r.driver, "remove", "删除", mount_res.match);
            await r.driver.remove(r.inner_path);
            return;
        }

        // 回收站判断
        if (settingService.get_recycle_bin_status()) {
            sysPath = removeTrailingPath(sysPath);
            const cyc_map_list = settingService.get_recycle_dir_map_list();
            for (const it of cyc_map_list) {
                let cyc_p;
                let check_cyc_p = "";
                if (it.length > 1 && !!it[1]) {
                    cyc_p = removeTrailingPath(it[1]);
                    check_cyc_p = it[0];
                } else {
                    cyc_p = removeTrailingPath(it[0]); // 没有设置预先被删除目录
                }
                if (cyc_p === sysPath) {
                    throw "cyc dir not to del"; // 回收站不能被删除
                }
                if (check_cyc_p !== "" && !userService.isSubPath(check_cyc_p, sysPath)) {
                    continue; // 不属于这个回收站目录
                }
                if (userService.isSubPath(cyc_p, sysPath)) {
                    continue; // 是回收站内的文件
                }
                // 开始回收
                const ext_name = path.extname(sysPath);
                const fileName = path.basename(filePath, ext_name);
                let p = path.join(cyc_p, `${fileName}${ext_name}`);
                if (await FileUtil.access(p)) {
                    p = await FileUtil.getUniqueFileName(p);
                }
                await this.cut_exec(sysPath, p);
                return;
            }
        }
        // 真的删除：rm 本身递归，文件和目录都能处理
        await FileUtil.rm(sysPath);
    }

    public async save(token, context?: string, filePath?: string) {
        if (context === null || context === undefined) {
            return;
        }
        let sysPath = decodeURIComponent(filePath)
        if(path.isAbsolute(sysPath)) {

        } else {
            sysPath = path.join(settingService.getFileRootPath(token), sysPath);
        }
        userService.check_user_path(token, sysPath);
        userService.check_user_only_path(token, sysPath);

        // 挂载接管：流式写回网盘（不落服务器磁盘）
        const mount_res = resolve_local_path(sysPath);
        if (mount_res.match) {
            const r = require_driver(mount_res.real_path);
            assert_cap(r.driver, "write", "保存文件", mount_res.match);
            const {Readable} = require("stream");
            const buf = Buffer.from(context, "utf8");
            await r.driver.write(r.inner_path, Readable.from([buf]), buf.length);
            return;
        }

        // const sysPath = path.join(settingService.getFileRootPath(token),filePath?decodeURIComponent(filePath):"");
        // 写入文件
        await FileUtil.writeFileSync(sysPath, context, {
            encoding: 'utf8'
        });
    }

    /**
     * 保存二进制文件（xlsx）。office-kit 系列只产出字节，
     * 这里统一接收 base64，写完落盘或流式写回挂载的网盘。
     */
    public async save_bin(token, base64?: string, filePath?: string) {
        if (!base64) {
            return;
        }
        let sysPath = decodeURIComponent(filePath);
        if (path.isAbsolute(sysPath)) {

        } else {
            sysPath = path.join(settingService.getFileRootPath(token), sysPath);
        }
        userService.check_user_path(token, sysPath);
        userService.check_user_only_path(token, sysPath);

        const buf = Buffer.from(base64, 'base64');

        // 挂载接管：流式写回网盘（不落服务器磁盘）
        const mount_res = resolve_local_path(sysPath);
        if (mount_res.match) {
            const r = require_driver(mount_res.real_path);
            assert_cap(r.driver, "write", "保存文件", mount_res.match);
            const {Readable} = require("stream");
            await r.driver.write(r.inner_path, Readable.from([buf]), buf.length);
            return;
        }

        await FileUtil.writeFileSync(sysPath, new Uint8Array(buf));
    }

    // public common_save(path:string,context:string) {
    //     fs.writeFileSync(path, context);
    // }

    public async cut(token, data?: cutCopyReq) {
        if (!data) {
            return;
        }
        const root_path = settingService.getFileRootPath(token);
        const sysPath = path.join(root_path);
        const toSysPath = path.join(root_path, data.to ? decodeURIComponent(data.to) : "");
        userService.check_user_path(token, sysPath)
        userService.check_user_path(token, toSysPath)
        const conflict = data.conflict ?? conflict_resolve.skip;
        const user_id = userService.get_user_info_by_token(token).id;
        const progress = new file_task_progress(token, user_id,
            file_task_type.move, data.files.length, data.task_id);
        try {
            for (const file of data.files) {
                // 用户点了取消就停手，已处理的保持原样
                if (progress.is_cancelled) {
                    break;
                }
                progress.start(file);
                try {
                    // 剪贴板存的是绝对路径，此时不能再拼根目录
                    const src = path.resolve(decodeURIComponent(isAbsolutePath(file) ? file : path.join(sysPath, file)));
                    userService.check_user_path(token, src);
                    let dst = decodeURIComponent(path.join(toSysPath, path.basename(src)));
                    // 源和目标同一个文件时不动，避免 rename 空操作后  把文件删掉
                    if (path.resolve(src) !== path.resolve(dst)) {
                        const item_conflict = data.per_file_conflict?.[file] ?? conflict;
                        const resolved = await this.resolve_conflict_target(dst, item_conflict);
                        if (resolved === null) {
                            progress.skip(file);
                            continue;
                        }
                        dst = resolved;
                        // 挂载接管：源在挂载内，或目标在挂载内，都用驱动处理
                        const src_mount = resolve_local_path(src);
                        const dst_mount = resolve_local_path(dst);
                        if (src_mount.match || dst_mount.match) {
                            await this.mount_move_copy(src, dst, "move");
                        } else {
                            await this.cut_exec(src, dst)
                        }
                    }
                    progress.ok();
                } catch (e) {
                    progress.fail(file, String(e?.message ?? e));
                }
            }
        } finally {
            progress.finish();
            // 剪贴板本次已消费完，无论全部成功、部分失败还是中途取消都由后端清空，
            // 前端不负责维护这个状态；拖拽直接传源文件，不占用也不清空剪贴板
            if (!data.files?.length) {
                file_clipboard_service.del(user_id);
            }
        }
    }

    /**
     * 把「挂载路径」还原成真实本地路径。
     * 只有本地目录驱动（local）能还原；其它驱动返回 null（表示无法直接当本地路径用）。
     */
    private mount_real_local_path(abs_path: string): string | null {
        const r = resolve_local_path(abs_path);
        if (!r.match || r.match.mount.driver !== MountDriverType.local) {
            return null;
        }
        return (require_driver(abs_path).driver as any).local_real_path?.(r.match.inner_path) ?? null;
    }

    /**
     * 挂载场景下的移动/复制。
     * 支持三种组合：同挂载内、本地→挂载、挂载→本地。
     * 跨「挂载」的移动用「读 + 写」流转（不落服务器磁盘）。
     */
    private async mount_move_copy(src: string, dst: string, mode: "move" | "copy"): Promise<void> {
        // 源和目标指向同一路径时，最后「删源」会把刚写好的目标也删掉，直接当无事发生
        if (path.resolve(src) === path.resolve(dst)) {
            return;
        }
        const src_mount = resolve_local_path(src);
        const dst_mount = resolve_local_path(dst);
        const {Readable} = require("stream");

        // 同挂载内：交给驱动自己的 move/copy
        if (src_mount.match && dst_mount.match
            && src_mount.match.mount.id === dst_mount.match.mount.id) {
            // 移动挂载点本身相当于搬走网盘根目录，先拦截（复制不破坏源，允许）
            if (mode === "move") {
                assert_not_mount_root(src_mount.match, "移动");
            }
            const r = require_driver(src);
            const action = mode === "move" ? "移动" : "复制";
            assert_cap(r.driver, mode, action, src_mount.match);
            if (mode === "move") {
                await r.driver.move(src_mount.inner_path, dst_mount.inner_path);
            } else {
                await r.driver.copy(src_mount.inner_path, dst_mount.inner_path);
            }
            return;
        }

        // 跨挂载/跨本地：用「读源 + 写目标」流转
        if (src_mount.match) {
            if (mode === "move") {
                assert_not_mount_root(src_mount.match, "移动");
            }
            if (src_mount.match.mount.readonly) {
                throw new Error("this mount is read only");
            }
        }
        if (dst_mount.match) {
            const target_driver = require_driver(dst).driver;
            assert_cap(target_driver, "write", mode === "move" ? "移动" : "复制", dst_mount.match);
        }

        // 取出源信息，判断是文件还是目录
        const src_info = src_mount.match
            ? await require_driver(src).driver.stat(src_mount.inner_path)
            : await FileUtil.statSync(src).then(s => ({type: s.isDirectory() ? FileTypeEnum.folder : FileTypeEnum.blob, size: s.size}) as any);
        if (!src_info) {
            throw new Error("源路径不存在");
        }

        if (src_info.type === FileTypeEnum.folder) {
            // 目录：递归
            if (dst_mount.match) {
                await require_driver(dst).driver.mkdir(dst_mount.inner_path);
            } else {
                await FileUtil.ensure_dir(dst);
            }
            const children = src_mount.match
                ? await require_driver(src).driver.list(src_mount.inner_path)
                : await FileUtil.readdirSync(src).then(names => names.map(n => ({name: n})) as any[]);
            for (const c of children) {
                // 用 path.join 做平台自适应拼接；src / dst 都是本地绝对路径（Windows 用 \），
                // 不能用 posix.join，否则在 Windows 上会把反斜杠当普通字符拼错
                await this.mount_move_copy(path.join(src, c.name), path.join(dst, c.name), mode);
            }
        } else {
            // 文件：读源 → 写目标
            const rs = src_mount.match
                ? await require_driver(src).driver.read(src_mount.inner_path)
                : fs.createReadStream(src);
            if (dst_mount.match) {
                await require_driver(dst).driver.write(dst_mount.inner_path, as_readable(rs), src_info.size);
            } else {
                await FileUtil.ensure_dir(path.dirname(dst));
                // 本地目标：直接写入
                await pipeline(as_readable(rs), fs.createWriteStream(dst));            }
        }

        // 移动语义：最后删掉源
        if (mode === "move") {
            if (src_mount.match) {
                await require_driver(src).driver.remove(src_mount.inner_path);
            } else {
                await FileUtil.rm(src);
            }
        }
    }

    /**
     * 判断两个路径是否位于同一个文件系统（同一设备/硬盘）。
     * 跨盘的 renameSync 会报 EXDEV 错误，因此需要提前判断，跨盘时改用"复制+删除"实现移动。
     * 通过比较路径所在设备的 dev（设备号）来判断，适用于 Linux/macOS/Windows。
     * @param p1 已存在的源路径
     * @param p2 已存在的路径（这里传目标文件的父目录）
     */
    private async isSameFileSystem(p1: string, p2: string): Promise<boolean> {
        try {
            const [s1, s2] = await Promise.all([FileUtil.statSync(p1), FileUtil.statSync(p2)]);
            return s1.dev === s2.dev;
        } catch (e) {
            // 无法获取 stat 时保守地允许尝试 rename（交给 renameSync 自行抛 EXDEV 处理）
            return true;
        }
    }

    public async cut_exec(source_path: string, to_file: string) {
        // 源和目标指向同一个路径时 rename 是空操作，再删源就会把文件删掉，必须提前拦截
        if (path.resolve(source_path) === path.resolve(to_file)) {
            return;
        }
        // 先判断源与目标是否在同一个硬盘；不同盘 renameSync 会因 EXDEV 失败，需改用复制+删除
        const sameFs = await this.isSameFileSystem(source_path, path.dirname(to_file));
        if (sameFs) {
            await FileUtil.renameSync(source_path, to_file);
        } else {
            // 跨盘移动：复制到目标后删除源
            await fse.copy(source_path, to_file, {overwrite: true});
            await FileUtil.rm(source_path);
        }
    }

    /**
     * 递归列出目录下所有文件与目标的冲突。
     *
     * 用 FileUtil.deep_list 一次遍历拿到源目录下所有文件，
     * 再对目标做存在性检查，比逐层 readdir + stat 快很多。
     */
    private async collect_dir_conflict(src: string, dst: string,
                                       conflict_list: conflict_item[]) {
        const {files} = await FileUtil.deep_list(src);
        // 分批并发检查目标是否存在并取大小
        const BATCH = 128;
        for (let i = 0; i < files.length; i += BATCH) {
            const batch = files.slice(i, i + BATCH);
            const rows = await Promise.all(batch.map(async s => {
                const rel = path.relative(src, s);
                const d = path.join(dst, rel);
                try {
                    const ds = await FileUtil.statSync(d);
                    const ss = await FileUtil.statSync(s);
                    return {
                        path: s,
                        key: s,
                        name: path.basename(s),
                        origin_size: ss.size,
                        origin_mtime: ss.mtimeMs,
                        dest_size: ds.size,
                        dest_mtime: ds.mtimeMs,
                        resolve: conflict_resolve.overwrite,
                    } as conflict_item;
                } catch (e) {
                    return null;
                }
            }));
            for (const row of rows) {
                if (row) {
                    conflict_list.push(row);
                }
            }
        }
    }

    /**
     * 粘贴前检查目标目录里已存在哪些同名文件。
     * 跟 filebrowser 的 checkConflict 一样，逐个文件返回源和目标的完整信息，
     * 前端冲突弹窗要展示两边的大小和时间让人逐个决定。
     *
     * 目录会被递归展开：报告的是里面真正撞上的每一层同名文件，
     * 而不是"这个目录撞了"这种笼统结果。
     */
    public async check_conflict(token, data?: cutCopyReq) {
        if (!data) {
            return Sucess([]);
        }
        const root_path = settingService.getFileRootPath(token);
        const sysPath = path.join(root_path);
        const toSysPath = path.join(root_path, data.to ? decodeURIComponent(data.to) : "");
        userService.check_user_path(token, sysPath)
        userService.check_user_path(token, toSysPath)
        const conflict_list: conflict_item[] = [];
        for (const file of data.files) {
            // 剪贴板存的是绝对路径，此时不能再拼根目录
            const src = path.resolve(decodeURIComponent(isAbsolutePath(file) ? file : path.join(sysPath, file)));
            userService.check_user_path(token, src);
            const name = path.basename(src);
            const dst = decodeURIComponent(path.join(toSysPath, name));
            // 移动到自己所在目录不算冲突
            if (path.resolve(src) === path.resolve(dst)) {
                continue;
            }

            // 挂载目录在本机是空壳，必须问驱动
            if (is_mounted(src)) {
                const info = await require_driver(src).driver.stat(resolve_local_path(src).inner_path);
                if (!info) {
                    continue;
                }
                if (info.type === FileTypeEnum.folder) {
                    await this.collect_mount_conflict(src, dst, conflict_list);
                } else {
                    const dest = await this.mount_stat(dst);
                    if (dest !== null) {
                        conflict_list.push({
                            path: file,
                            key: file,
                            name,
                            origin_size: Number(info.size ?? 0),
                            origin_mtime: Number(info.mtime ?? 0),
                            dest_size: dest.size,
                            dest_mtime: dest.mtime,
                            resolve: conflict_resolve.overwrite,
                        });
                    }
                }
                continue;
            }

            let src_stat;
            try {
                src_stat = await FileUtil.statSync(src);
            } catch (e) {
                continue;
            }

            if (src_stat.isDirectory()) {
                // 目录：递归找里面真正撞上的文件
                await this.collect_dir_conflict(src, dst, conflict_list);
                continue;
            }

            // 文件：目标存在才算冲突
            const dest = await this.mount_stat(dst);
            if (dest === null) {
                continue;
            }
            conflict_list.push({
                path: file,
                key: file,
                name,
                origin_size: src_stat.size,
                origin_mtime: src_stat.mtimeMs,
                dest_size: dest.size,
                dest_mtime: dest.mtime,
                resolve: conflict_resolve.overwrite,
            });
        }
        return Sucess(conflict_list);
    }

    /**
     * 取目标文件的大小和修改时间，不存在返回 null。
     * 挂载和本地两条路径统一在这里处理，调用方不用关心目标在哪儿。
     */
    private async mount_stat(abs_path: string): Promise<{ size: number, mtime: number } | null> {
        if (is_mounted(abs_path)) {
            try {
                const info = await require_driver(abs_path).driver.stat(resolve_local_path(abs_path).inner_path);
                if (!info) {
                    return null;
                }
                const mtime = Number(info.mtime ?? 0);
                return {size: Number(info.size ?? 0), mtime: Number.isNaN(mtime) ? 0 : mtime};
            } catch (e) {
                return null;
            }
        }
        try {
            const st = await FileUtil.statSync(abs_path);
            return {size: st.size, mtime: st.mtimeMs};
        } catch (e) {
            return null;
        }
    }

    /**
     * 递归找挂载目录里与目标同名的文件。
     * 用驱动的 list 逐层下钻，本机磁盘上没有这些文件。
     */
    private async collect_mount_conflict(src: string, dst: string, conflict_list: conflict_item[]) {
        const driver = require_driver(src).driver;
        const children = await driver.list(resolve_local_path(src).inner_path);
        for (const c of children) {
            const s = path.join(src, c.name);
            const d = path.join(dst, c.name);
            if (c.type === FileTypeEnum.folder) {
                await this.collect_mount_conflict(s, d, conflict_list);
                continue;
            }
            const dest = await this.mount_stat(d);
            if (dest === null) {
                continue;
            }
            conflict_list.push({
                path: s,
                key: s,
                name: c.name,
                origin_size: Number(c.size ?? 0),
                origin_mtime: Number(c.mtime ?? 0),
                dest_size: dest.size,
                dest_mtime: dest.mtime,
                resolve: conflict_resolve.overwrite,
            });
        }
    }

    /**
     * 目标已存在时，按冲突策略算出真正要写入的路径。
     * 返回 null 表示跳过这个文件。
     * rename 策略照搬 filebrowser：a.txt -> a(1).txt -> a(2).txt，直到不冲突。
     */
    private async resolve_conflict_target(target: string, conflict: conflict_resolve) {
        if ((await this.mount_stat(target)) === null) {
            return target;
        }
        if (conflict === conflict_resolve.overwrite) {
            return target;
        }
        if (conflict === conflict_resolve.rename) {
            const dir = path.dirname(target);
            const ext = path.extname(target);
            const base = path.basename(target, ext);
            for (let i = 1; i < 10000; i++) {
                const next = path.join(dir, `${base}(${i})${ext}`);
                if ((await this.mount_stat(next)) === null) {
                    return next;
                }
            }
            return null;
        }
        // skip
        return null;
    }

    /**
     * 复制一个文件或目录。
     *
     * 目录会先用 deep_list 一次性扫出所有文件和子目录，总量直接确定，
     * 进度条从第一个文件就是 "x/真实总数"，不会先显示 0/1 再往上跳。
     *
     * 挂载目录在本机只是空壳，不能用 FileUtil 扫盘，必须走驱动的 list 递归。
     *
     * per_file 是冲突弹窗逐文件决定的策略，键是源的绝对路径。
     */
    private async copy_recursive(src: string, dst: string, conflict: conflict_resolve,
                                 progress: file_task_progress,
                                 per_file?: Record<string, conflict_resolve>) {
        // 挂载目录：走驱动递归，不能读本机磁盘
        if (is_mounted(src)) {
            await this.copy_mount_recursive(src, dst, conflict, progress, per_file);
            return;
        }

        const stat = await FileUtil.statSync(src);
        if (!stat.isDirectory()) {
            await this.copy_one_file(src, dst, progress, per_file?.[src] ?? conflict);
            return;
        }

        // 先扫一遍拿到全集，进度总数一开始就准
        const {files, dirs} = await FileUtil.deep_list(src);
        progress.set_total(files.length);

        // 先把目录骨架建好，再复制文件，避免每复制一个文件都要 mkdir
        await FileUtil.mkdirSync(dst, {recursive: true});
        for (const dir of dirs) {
            await FileUtil.mkdirSync(path.join(dst, path.relative(src, dir)), {recursive: true});
        }
        // 空目录没有任何文件会产生进度，这里补一个已完成项
        if (files.length === 0) {
            progress.ok(0);
        }
        for (const file of files) {
            // 目录内部也要响应取消，否则大目录取消后还要跑很久
            if (progress.is_cancelled) {
                return;
            }
            const target = path.join(dst, path.relative(src, file));
            await this.copy_one_file(file, target, progress, per_file?.[file] ?? conflict);
        }
    }

    /**
     * 递归复制挂载目录。
     *
     * 挂载目录在本机只是空壳，不能扫本机磁盘，必须用驱动 list 递归。
     * 先扫出全部文件确定总数，再逐个走 mount_move_copy 读写流转，
     * 这样进度和冲突策略与本地目录完全一致。
     *
     * 路径拼接统一用本地绝对路径（path.join），由 mount_move_copy 内部
     * 通过 resolve_local_path 转成驱动的 inner_path，与已有的挂载递归保持一致。
     */
    private async copy_mount_recursive(src: string, dst: string, conflict: conflict_resolve,
                                       progress: file_task_progress,
                                       per_file?: Record<string, conflict_resolve>) {
        const src_mount = resolve_local_path(src);
        const driver = require_driver(src).driver;
        const info = await driver.stat(src_mount.inner_path);
        if (!info) {
            throw new Error("源路径不存在");
        }

        if (info.type !== FileTypeEnum.folder) {
            await this.copy_one_file(src, dst, progress, per_file?.[src] ?? conflict);
            return;
        }

        // 递归收集所有文件，先确定总数
        const all_files: string[] = [];
        const collect = async (local: string) => {
            const inner = resolve_local_path(local).inner_path;
            const children = await driver.list(inner);
            for (const c of children) {
                const child = path.join(local, c.name);
                if (c.type === FileTypeEnum.folder) {
                    await collect(child);
                } else {
                    all_files.push(child);
                }
            }
        };
        await collect(src);
        progress.set_total(all_files.length);

        for (const file of all_files) {
            // 挂载递归同样响应取消
            if (progress.is_cancelled) {
                return;
            }
            const rel = path.relative(src, file);
            const target = path.join(dst, rel);
            await this.copy_one_file(file, target, progress, per_file?.[file] ?? conflict);
        }
        if (all_files.length === 0) {
            progress.ok(0);
        }
    }

    /** 复制单个文件，按冲突策略决定目标，并推进进度 */
    private async copy_one_file(src: string, dst: string, progress: file_task_progress,
                                conflict: conflict_resolve) {
        const target = await this.resolve_conflict_target(dst, conflict);
        if (target === null) {
            progress.skip(path.basename(src));
            return;
        }
        progress.start(path.basename(src));
        // 挂载接管：源或目标在挂载里就走驱动读写，本机没有真实文件
        if (is_mounted(src) || is_mounted(target)) {
            let size = 0;
            if (is_mounted(src)) {
                const info = await require_driver(src).driver.stat(resolve_local_path(src).inner_path);
                size = Number(info?.size ?? 0);
            } else {
                size = (await FileUtil.statSync(src)).size;
            }
            await this.mount_move_copy(src, target, "copy");
            progress.ok(size);
            return;
        }
        const stat = await FileUtil.statSync(src);
        await FileUtil.copy(src, target);
        progress.ok(stat.size ?? 0);
    }

    public async copy(token, data?: cutCopyReq) {
        if (!data) {
            return;
        }
        const root_path = settingService.getFileRootPath(token);
        const sysPath = path.join(root_path);
        const toSysPath = path.join(root_path, data.to ? decodeURIComponent(data.to) : "");
        userService.check_user_path(token, sysPath)
        userService.check_user_only_path(token, sysPath);
        userService.check_user_path(token, toSysPath)
        userService.check_user_only_path(token, toSysPath);
        const conflict = data.conflict ?? conflict_resolve.skip;
        const user_id = userService.get_user_info_by_token(token).id;
        const progress = new file_task_progress(token, user_id,
            file_task_type.copy, data.files.length, data.task_id);
        try {
            for (const file of data.files) {
                // 用户点了取消就停手，已处理的保持原样
                if (progress.is_cancelled) {
                    break;
                }
                progress.start(file);
                try {
                    // 剪贴板存的是绝对路径，此时不能再拼根目录
                    const filePath = path.resolve(decodeURIComponent(isAbsolutePath(file) ? file : path.join(sysPath, file)));
                    userService.check_user_path(token, filePath);
                    const target = decodeURIComponent(path.join(toSysPath, path.basename(filePath)));
                    const item_conflict = data.per_file_conflict?.[file] ?? conflict;
                    // 目录始终合并进去：冲突策略只决定里面的文件怎么处理，
                    // 不能因为"目标目录已存在"就把整个目录跳过
                    await this.copy_recursive(filePath, target, item_conflict, progress,
                        data.per_file_conflict);
                } catch (e) {
                    progress.fail(file, String(e?.message ?? e));
                }
            }
        } finally {
            progress.finish();
            // 剪贴板本次已消费完，无论全部成功、部分失败还是中途取消都由后端清空，
            // 前端不负责维护这个状态；拖拽直接传源文件，不占用也不清空剪贴板
            if (!data.files?.length) {
                file_clipboard_service.del(user_id);
            }
        }
    }

    public async newFile(token, data?: fileInfoReq) {
        await this.todoNew(token, 2, data)

    }

    public async newDir(token, data?: fileInfoReq) {
        await this.todoNew(token, 1, data)
    }

    public async todoNew(token, type, data?: fileInfoReq) {
        if (data === null || data === undefined) {
            return
        }
        const sysPath = path.join(settingService.getFileRootPath(token), decodeURIComponent(data.name));
        userService.check_user_path(token, sysPath);
        userService.check_user_only_path(token, sysPath);

        // 挂载接管
        const mount_res = resolve_local_path(sysPath);
        if (mount_res.match) {
            const r = require_driver(mount_res.real_path);
            if (type === 1) {
                assert_cap(r.driver, "mkdir", "新建目录", mount_res.match);
                await r.driver.mkdir(r.inner_path);
            } else {
                assert_cap(r.driver, "write", "新建文件", mount_res.match);
                const {Readable} = require("stream");
                const buf = Buffer.from(data.context ?? "", "utf8");
                await r.driver.write(r.inner_path, Readable.from([buf]), buf.length);
            }
            return;
        }

        if (await FileUtil.access(sysPath)) {
            return;
        }
        if (type === 1) {
            // 创建目录
            await FileUtil.mkdirSync(sysPath, {recursive: true})
            // fs.mkdirSync(sysPath, {recursive: true});
        } else {
            await FileUtil.writeFileSync(sysPath, data.context ?? "");
        }
    }

    /**
     * 按类型新建文件，内容由后端生成，前端不需要传内容。
     *
     * 与 todoNew 分开是因为要支持 Office / SQLite 这类二进制文件，
     * 它们无法用字符串 context 表达。
     */
    public async newFileByType(token, data?: newFileReq) {
        if (!data || !data.name) {
            return;
        }
        const sysPath = path.join(settingService.getFileRootPath(token), decodeURIComponent(data.name));
        userService.check_user_path(token, sysPath);
        userService.check_user_only_path(token, sysPath);

        const content = new_file_content(data.type ?? "", data.site_url ?? "");
        const buf = Buffer.isBuffer(content) ? content : Buffer.from(content, "utf8");

        // 挂载接管
        const mount_res = resolve_local_path(sysPath);
        if (mount_res.match) {
            const r = require_driver(mount_res.real_path);
            assert_cap(r.driver, "write", "新建文件", mount_res.match);
            const {Readable} = require("stream");
            await r.driver.write(r.inner_path, Readable.from([buf]), buf.length);
            return;
        }

        if (await FileUtil.access(sysPath)) {
            return;
        }
        await FileUtil.writeFileSync(sysPath, buf);
    }

    public async rename(token, data?: fileInfoReq) {
        if (!data) {
            return;
        }
        const root_path = settingService.getFileRootPath(token);
        const sysPath = path.join(root_path, decodeURIComponent(data.name));
        userService.check_user_path(token, sysPath)
        const sysPathNew = path.join(root_path, decodeURIComponent(data.newName));
        userService.check_user_path(token, sysPathNew)

        // 挂载接管
        const mount_res = resolve_local_path(sysPath);
        if (mount_res.match) {
            // 重命名挂载点本身等于给网盘根目录改名，会影响所有挂载使用，先拦截
            assert_not_mount_root(mount_res.match, "重命名");
            const r = require_driver(mount_res.real_path);
            assert_cap(r.driver, "move", "重命名", mount_res.match);
            // 目标也在同一个挂载内（前端只改名字，不跨挂载）
            const target = resolve_local_path(sysPathNew);
            if (!target.match) {
                throw new Error("不能把挂载内的文件移动到挂载目录之外");
            }
            await r.driver.move(r.inner_path, target.inner_path);
            return;
        }

        await fse.rename(sysPath, sysPathNew);
    }

    async download_one_file(file_name: string, file_size: number, file_path: string, res: Response, param?: {
        handle_type_?: "attachment" | "inline",
        cache?: boolean,
        cache_length?: number, // 过期时间长度
    }) {
        const encodedFileName = encodeURIComponent(file_name).replace(/%20/g, '+');
        let handle_type = "";
        if (param?.handle_type_ !== undefined) {
            handle_type = param.handle_type_;
        } else {
            handle_type = "attachment";
            if (file_name.endsWith('.pdf')) {
                handle_type = "inline";
            }
        }
        res.set({
            "Content-Type": mime.lookup(file_name) || "application/octet-stream",
            "Content-Length": file_size,
            // "Cache-Control": "public, max-age=3600",
            "Content-Disposition": `${handle_type}; filename="${encodedFileName}"; filename*=UTF-8''${encodedFileName}`
        });
        if (param?.cache) {
            res.setHeader('Cache-Control', 'public, max-age=86400 '); // 24 小时
        } else if (param?.cache_length) {
            res.setHeader('Cache-Control', `public, max-age=${param.cache_length}`);
        }
        // 发送文件。pipeline 在客户端中断时会销毁读流，释放文件句柄；
        // 裸 pipe 只结束 res，读流会一直挂着直到读完整个文件
        await pipeline(fs.createReadStream(file_path), res);
    }

    /**
     * 把挂载目录打包成 zip 流式下发。
     * 驱动的 read() 返回流，直接 append 进 archiver，不落盘。
     */
    private async zip_mount_folder(
        driver: ReturnType<typeof require_driver>["driver"],
        base_inner_path: string,
        folder_name: string,
        res: Response
    ): Promise<void> {
        const encoded = encodeURIComponent(folder_name).replace(/%20/g, "+");
        res.set({
            "Content-Type": "application/octet-stream",
            "Content-Disposition": `attachment; filename="${encoded}.zip"; filename*=UTF-8''${encoded}.zip`,
        });
        const archive = archiver("zip", {zlib: {level: 5}});
        archive.on("error", (e) => {
            if (!res.headersSent) res.status(500).send(e.message);
        });
        // 客户端中断时销毁 archiver，否则内部仍在读的挂载驱动流不会停，
        // 每个中断的打包请求都会留下若干条远端连接
        res.on("close", () => archive.abort());
        archive.pipe(res);

        await append_mount_dir_to_archive(archive, driver, base_inner_path, "");
        await archive.finalize();
    }

    /**
     * 挂载文件的下载。
     * 优先用驱动给的直链做 302 跳转（浏览器直连网盘，完全不占服务器带宽）；
     * 拿不到直链的（WebDAV/百度等）走服务器中转，用流边读边发。
     */
    private async download_from_mount(
        mount_diff: PathResolution,
        sysPath: string,
        range: string | undefined,
        res: Response,
        opts: {cache: boolean; show: boolean}
    ): Promise<void> {
        const mnt_r = require_driver(mount_diff.real_path);
        const info = await mnt_r.driver.stat(mnt_r.inner_path);
        if (!info) {
            res.status(404).send("File not found");
            return;
        }
        if (info.type === FileTypeEnum.folder) {
            // 目录打包：边读驱动流边写进 zip，不落盘
            await this.zip_mount_folder(mnt_r.driver, mnt_r.inner_path, info.name, res);
            return;
        }
        const file_name = info.name;
        const encodedFileName = encodeURIComponent(file_name).replace(/%20/g, "+");
        const handle_type = opts.show ? "inline" : "attachment";

        // 只有不带 Range 时才用直链（带 Range 的播放器请求交给中转流更可靠）
        if (!range) {
            const direct = await mnt_r.driver.getDirectUrl(mnt_r.inner_path);
            if (direct) {
                // 直链有效期短，不让浏览器缓存跳转结果
                res.setHeader("Cache-Control", "no-store");
                res.redirect(302, direct);
                return;
            }
        }

        // 服务器中转
        const total = info.size ?? 0;
        const headers: Record<string, string | number> = {
            "Content-Type": mime.lookup(file_name) || "application/octet-stream",
            "Accept-Ranges": "bytes",
            "Content-Disposition": `${handle_type}; filename="${encodedFileName}"; filename*=UTF-8''${encodedFileName}`,
        };
        if (opts.cache) {
            headers["Cache-Control"] = "public, max-age=86400";
        }

        let stream;
        if (range && total > 0) {
            const [start_s, end_s] = range.replace(/bytes=/, "").split("-");
            const start = parseInt(start_s, 10);
            const end = end_s ? parseInt(end_s, 10) : total - 1;
            if (Number.isNaN(start) || start >= total) {
                res.status(416).send("Requested range not satisfiable");
                return;
            }
            stream = await mnt_r.driver.read(mnt_r.inner_path, [start, end]);
            res.status(206);
            headers["Content-Range"] = `bytes ${start}-${end}/${total}`;
            headers["Content-Length"] = end - start + 1;
        } else {
            stream = await mnt_r.driver.read(mnt_r.inner_path);
            if (total > 0) {
                headers["Content-Length"] = total;
            }
        }
        res.set(headers);
        // 用 pipeline 而不是裸 pipe：客户端中途断开（下载一半关页面）时，
        // 裸 pipe 只会结束 res，不会销毁源流。挂载驱动的源流是远端网络连接
        // （百度/WebDAV/S3 的响应体），不销毁就会一直占用连接和缓冲，
        // 每中断一次泄漏一个。pipeline 会在 res 关闭时自动销毁源流
        await pipeline(as_readable(stream), res);
    }

    async download_for_private(ctx) {
        let file = ctx.query.file;
        if (!file || !file.length) {
            ctx.res.status(404).send('File not found');
            return;
        }
        const token = ctx.query['token'];
        const cache = ctx.query['cache'];
        const show = ctx.query['show'];
        const range = ctx.header("Range");
        const res = ctx.res
        if (!Array.isArray(file)) {
            const p = decodeURIComponent(file);
            if(isAbsolutePath(p)) {
                file = p;
            } else {
                file  = path.join(settingService.getFileRootPath(token), decodeURIComponent(file));
            }
            userService.check_user_path(token, file)
        } else {
            const files: string [] = file;
            const new_files = []
            for (const file of files) {
                let sysPath = decodeURIComponent(file);
                if(isAbsolutePath(sysPath)) {

                } else {
                    sysPath  = path.join(settingService.getFileRootPath(token), sysPath);
                }
                // const sysPath = path.join(settingService.getFileRootPath(token), decodeURIComponent(file));
                userService.check_user_path(token, sysPath)
                new_files.push(sysPath);
            }
            file = new_files
        }
        this.download({file,token,cache,show,range,res})
    }

    /** 路径是不是目录（支持网盘挂载目录） */
    private async is_dir_path(abs_path: string): Promise<boolean> {
        const res = resolve_local_path(abs_path)
        if (res.match) {
            const {driver, inner_path} = require_driver(res.real_path)
            const st = await driver.stat(inner_path)
            return st?.type === "folder"
        }
        const st = await FileUtil.statSync(abs_path).catch(() => null)
        return !!st?.isDirectory()
    }

    async download_for_share_public(ctx) {
        const file = ctx.query.file;
        // file 是相对分享根目录的路径；单文件分享时为空（即根节点本身），不能因此判 404
        const cache = ctx.query['cache'];
        const show = ctx.query['show'];
        const range = ctx.header("Range");
        const res = ctx.res

        const share_id = ctx.query['share_id'];
        const share_token = ctx.query['share_token'];

        const list = settingService.get_share_file_list();
        let item: file_share_item;
        for (const i of list) {
            if (i.id === share_id) {
                const statics: {} = DataUtil.get(data_common_key.share_file_list_key_download_statics, file_key.statics_tag) ?? {}
                statics[i.id] = (statics[i.id] ?? 0) + 1
                DataUtil.set(data_common_key.share_file_list_key_download_statics, statics, file_key.statics_tag);
                item = i;
                break
            }
        }
        if (!item) {
            res.status(400).send("未知分享");
            return;
        }
        if(item.token) {
            if(item.token !== share_token) {
                res.status(400).send("token错误");
                return;
            }
        }
        const root_path = decodeURIComponent(item.path);
        // 分享根是文件还是目录，按实际类型判断，不依赖数据库里的标记
        const root_is_dir = await this.is_dir_path(root_path);
        const check_one = (p: string) => {
            // 单文件分享：root_path 即为目标文件，忽略相对路径
            if (!root_is_dir) {
                return root_path;
            }
            const rel = typeof p === "string" ? decodeURIComponent(p) : "";
            const sys_path = rel === "" || rel === "." ? root_path : path.join(root_path, rel);
            if (!userService.isSubPath(root_path, sys_path)) {
                throw "share path is invalid";
            }
            return sys_path;
        };
        if (Array.isArray(file)) {
            this.download({file: file.map(check_one), cache, show, range, res}).catch(console.error);
        } else {
            this.download({file: check_one(file), cache, show, range, res}).catch(console.error);
        }
    }

    private async download({file,cache,show,range,res}:any) {
        if (!Array.isArray(file)) {
            // 单个文件，调用方传进来的已经是解码后的绝对路径
            const sysPath = file;

            // 挂载接管
            const mount_res = resolve_local_path(sysPath);
            if (mount_res.match) {
                return this.download_from_mount(mount_res, sysPath, range, res, {
                    cache: cache === "1",
                    show: show === "1",
                });
            }

            const fileName = path.basename(sysPath)
            let stats;
            try {
                stats = await FileUtil.statSync(sysPath);
            } catch (e) {
                // 路径不存在等异常：返回 404，不要让异常冒泡成 unhandled rejection
                if (!res.headersSent) res.status(404).send("File not found");
                return;
            }
            const fileSize = stats.size;
            if (range) {
                const encodedFileName = encodeURIComponent(fileName).replace(/%20/g, '+');
                const [start, end] = range.replace(/bytes=/, "").split("-");
                const startByte = parseInt(start, 10);
                const endByte = end ? parseInt(end, 10) : fileSize - 1;
                if (startByte >= fileSize) {
                    res.status(416).send("Requested range not satisfiable");
                    return;
                }
                const chunkSize = endByte - startByte + 1;
                const readStream = fs.createReadStream(sysPath, {start: startByte, end: endByte});
                res.status(206);
                res.set({
                    "Content-Range": `bytes ${startByte}-${endByte}/${fileSize}`,
                    "Accept-Ranges": "bytes",
                    "Content-Length": chunkSize,
                    "Content-Type": mime.lookup(fileName) || "application/octet-stream",
                    "Content-Disposition": `attachment; filename="${encodedFileName}"; filename*=UTF-8''${encodedFileName}`
                });
                // 客户端中途断开时销毁读流，否则文件句柄会一直挂着
                await pipeline(readStream, res);
                return;
            }
            if (stats.isFile()) {
                await this.download_one_file(fileName, fileSize, sysPath, res, {
                    cache: cache === "1",
                    handle_type_: show === "1" ? "inline" : "attachment"
                });
                // ctx.res.body = fs.createReadStream(sysPath);
            } else {
                res.attachment(path.basename(sysPath) + ".zip");
                const archive = archiver('zip', {zlib: {level: 5}});
                // 客户端中断时销毁 archiver，否则内部仍在读的驱动流不会停
                res.on("close", () => archive.abort());
                archive.on("error", () => archive.abort());
                archive.pipe(res);
                archive.directory(sysPath, path.basename(sysPath));
                archive.finalize();
            }

        } else {
            const files: string [] = file;
            const archive = archiver('zip', {
                zlib: {level: 5} // 设置压缩级别
            });
            res.attachment("output.zip");
            res.set('Content-Type', 'application/octet-stream');
            // 客户端中断时销毁 archiver，否则内部仍在读的挂载驱动流不会停
            res.on("close", () => archive.abort());
            archive.on("error", () => archive.abort());
            // 将压缩后的文件流发送给客户端
            archive.pipe(res)
            for (const file of files) {
                // const sysPath = path.join(settingService.getFileRootPath(token), decodeURIComponent(file));
                const sysPath = decodeURIComponent(file);
                const m_res = resolve_local_path(sysPath);
                // 挂载内的文件：用驱动流写进 zip，不落盘
                if (m_res.match && m_res.match.mount.driver !== MountDriverType.local) {
                    const mnt_r = require_driver(m_res.real_path);
                    let info;
                    try {
                        info = await mnt_r.driver.stat(mnt_r.inner_path);
                    } catch (e) {
                        continue;
                    }
                    if (!info) continue;
                    if (info.type === FileTypeEnum.folder) {
                        // 目录递归展开进同一个 zip
                        await append_mount_dir_to_archive(archive, mnt_r.driver, mnt_r.inner_path, path.basename(sysPath));
                    } else {
                        try {
                            const stream = await mnt_r.driver.read(mnt_r.inner_path);
                            archive.append(stream, {name: path.basename(sysPath)});
                            // 等这一项真正写入 zip 再处理下一个，避免同时打开
                            // 过多远端连接。出错时也要 destroy 源流，否则连接不释放
                            await new Promise<void>((resolve) => {
                                const done = () => {
                                    stream.off("end", done);
                                    stream.off("error", done);
                                    resolve();
                                };
                                stream.on("end", done);
                                stream.on("error", done);
                            });
                        } catch (e) {
                            // 单个文件读失败不影响整包
                        }
                    }
                    continue;
                }
                const real_pack_path = m_res.match ? (require_driver(sysPath).driver as any).local_real_path?.(m_res.match.inner_path) : null;
                // 非本地驱动拿不到真实路径时，直接拒绝打包（网盘文件需先落盘）
                if (m_res.match && !real_pack_path) {
                    archive.abort();
                    res.status(400).send("Files in the mounted directory do not support packaged download. Please download them individually.");
                    return;
                }
                let stats;
                try {
                    stats = await FileUtil.statSync(real_pack_path ?? sysPath);
                } catch (e) {
                    // 文件不存在则跳过，避免整包失败和 unhandled rejection
                    continue;
                }
                if (stats.isFile()) {
                    archive.file(real_pack_path ?? sysPath, {name: path.basename(sysPath)});
                } else {
                    archive.directory(real_pack_path ?? sysPath, path.basename(sysPath));
                }
            }
            archive.finalize();
        }
    }


    // async file_video_trans(data: WsData<FileVideoFormatTransPojo>) {
    //     const pojo = data.context as FileVideoFormatTransPojo;
    //     userService.have_user_auth(pojo.token, UserAuth.filecat_file_context_update_upload_created_copy_decompression);
    //     const wss = data.wss as Wss;
    //     const root_path = settingService.getFileRootPath(pojo.token);
    //     const sysPath = path.join(root_path, decodeURIComponent(pojo.source_filename));
    //     const sysPathNew = path.join(root_path, decodeURIComponent(pojo.to_filename));
    //
    //
    //     (await settingService.getFfmpeg())(sysPath)
    //         .toFormat(pojo.to_format)
    //         // .videoCodec('libx264')
    //         // .audioCodec('aac')
    //         .on('start', function (commandLine) {
    //             const result = new WsData<SysPojo>(CmdType.file_video_trans_progress);
    //             result.context = 0;
    //             wss.sendData(result.encode());
    //         })
    //         .on('progress', function (progress) {
    //             const result = new WsData<SysPojo>(CmdType.file_video_trans_progress);
    //             result.context = progress.percent.toFixed(0);
    //             wss.sendData(result.encode());
    //         })
    //         .on('error', function (err, stdout, stderr) {
    //             wss.ws.close();
    //         })
    //         .on('end', function () {
    //             const result = new WsData<SysPojo>(CmdType.file_video_trans_progress);
    //             result.context = 100;
    //             wss.sendData(result.encode());
    //         })
    //         .save(sysPathNew);
    // }

    async uncompress(data: WsData<FileCompressPojo>) {
        const pojo = data.context as FileCompressPojo;
        // 身份以 WS 连接时的 token 为准，不信任 payload 里传的 token
        const token = (data.wss as Wss).token;
        userService.have_user_auth(token, UserAuth.filecat_file_context_update_upload_created_copy_decompression);

        const source_file = decodeURIComponent(pojo.source_file);
        const tar_dir = decodeURIComponent(pojo.tar_dir ?? "");
        const directoryPath = decodeURIComponent(path.dirname(source_file));
        const root_path = settingService.getFileRootPath(token);
        const targetFolder = path.join(root_path, directoryPath, tar_dir);
        userService.check_user_path(token, targetFolder);
        userService.check_user_only_path(token, targetFolder);

        // 挂载接管：解压必须先把文件拉到服务器磁盘才能解，违背「不落盘」原则，直接拒绝；
        // 但本地目录驱动（local）本质就是本地文件，可以正常解压
        const sysSourcePathCheck = path.join(root_path, source_file);
        const src_check = resolve_local_path(sysSourcePathCheck);
        const tgt_check = resolve_local_path(targetFolder);
        if ((src_check.match && src_check.match.mount.driver !== MountDriverType.local)
            || (tgt_check.match && tgt_check.match.mount.driver !== MountDriverType.local)) {
            throw new Error("挂载目录不支持解压，请先将文件下载到本地目录");
        }
        // local 挂载：挂载点路径用于权限校验，真实本地路径仅用于实际文件操作
        const real_source = this.mount_real_local_path(sysSourcePathCheck) ?? sysSourcePathCheck;
        const real_target = this.mount_real_local_path(targetFolder) ?? targetFolder;

        const wss = data.wss as Wss;
        if (tar_dir) {
            await FileUtil.mkdirSync(path.join(real_target), {recursive: true})
        }
        // 权限校验始终基于「挂载点形成的 filecat 路径」，不校验源目录，保证与网盘挂载逻辑一致
        userService.check_user_path(token, sysSourcePathCheck)
        const outHanle = (value) => {
            if (value === -1) {
                wss.ws.close();
                return;
            }
            const result = new WsData<SysPojo>(CmdType.file_uncompress_progress);
            result.context = value;
            wss.sendData(result.encode());
        };
        // 实际解压使用真实物理路径
        await fileCompress.handle_un(pojo.format, real_source, real_target, outHanle)
    }

    async FileCompress(data: WsData<FileCompressPojo>) {
        const pojo = data.context as FileCompressPojo;
        // 身份以 WS 连接时的 token 为准，不信任 payload 里传的 token
        const token = (data.wss as Wss).token;
        userService.have_user_auth(token, UserAuth.filecat_file_context_update_upload_created_copy_decompression);

        const files = pojo.filePaths;
        const root_path = settingService.getFileRootPath(token);
        const wss = data.wss as Wss;
        const filePaths: string[] = [], directorys: string[] = [];
        for (const file of files) {
            const name = path.join(root_path, decodeURIComponent(file));
            userService.check_user_path(token, name);
            userService.check_user_only_path(token, name);
            // 挂载内的内容无法直接压缩（要先拉到服务器磁盘），直接拒绝；
            // 但本地目录驱动（local）本质就是本地文件，可以正常压缩
            const m_res = resolve_local_path(name);
            if (m_res.match && m_res.match.mount.driver !== MountDriverType.local) {
                throw new Error("挂载目录不支持压缩，请先将文件下载到本地目录");
            }
            // local 挂载：还原成真实本地路径
            const real_name = this.mount_real_local_path(name) ?? name;
            try {
                const stats = await FileUtil.statSync(real_name);
                if (stats.isFile()) {
                    filePaths.push(real_name);
                } else {
                    directorys.push(real_name);
                }
            } catch (e) {
            }
        }
        const targerFilePath = path.join(root_path, decodeURIComponent(pojo.tar_filename));
        const handle_progress = (value)=>{
            {
                if (value === -1) {
                    wss.ws.close();
                    return;
                }
                const result = new WsData<SysPojo>(CmdType.file_compress_progress);
                result.context = value;
                wss.sendData(result.encode());
            }
        }
        let format:"tar"|"zip";
        switch (pojo.format) {
            case FileCompressType.tar:
                format = "tar";
                break;
            case FileCompressType.gz:
                await fileCompress.compressGz(pojo.compress_level,targerFilePath,filePaths,directorys,handle_progress)
                return
            case FileCompressType.sevenZip:
                await fileCompress.compress7z(targerFilePath,filePaths,directorys,handle_progress)
                return
            case FileCompressType.rar:
                // 不支持
                return
            case FileCompressType.zip:
                format = "zip";
                break
            case FileCompressType.tar_gz:
                format = "tar";
                break
        }
        await fileCompress.compress(format, pojo.compress_level, targerFilePath, filePaths, directorys, handle_progress, pojo.format === FileCompressType.tar_gz);
    }

    // getTotalFile(data: { files: string[], total: number }, filepath: string) {
    //     try {
    //         const stats = fs.statSync(filepath);
    //         if (stats.isFile()) {
    //             data.total += 1;
    //             data.files.push(filepath);
    //             return;
    //         }
    //     } catch (e) {
    //         return
    //     }
    //     const items = fs.readdirSync(filepath);// 读取目录内容
    //     for (const item of items) {
    //         const p = path.join(filepath, item);
    //         this.getTotalFile(data, p);
    //     }
    // }

    async studio_get_item(param_path: string, token: string) {
        const result: { list: FileTreeList } = {
            list: []
        };
        const sysPath = path.join(settingService.getFileRootPath(token), param_path ? decodeURIComponent(param_path) : "");
        userService.check_user_path(token, sysPath)

        // 挂载接管
        const mount_res = resolve_local_path(sysPath);
        if (mount_res.match) {
            const mnt_r = require_driver(mount_res.real_path);
            const info = await mnt_r.driver.stat(mnt_r.inner_path);
            if (!info) {
                return Fail("path not exist ", RCode.Fail);
            }
            if (info.type !== FileTypeEnum.folder) {
                return Fail("is file", RCode.Fail);
            }
            const items = await mnt_r.driver.list(mnt_r.inner_path);
            for (const item of items) {
                result.list.push({
                    type: item.type === FileTypeEnum.folder ? "folder" : "file",
                    name: item.name,
                    size: item.size,
                    mtime: Number(item.mtime) || undefined
                });
            }
            return Sucess(result);
        }

        if (!await FileUtil.access(sysPath)) {
            return Fail("path not exist ", RCode.Fail);
        }
        const stats = await FileUtil.statSync(sysPath);
        if (stats.isFile()) {
            return Fail("是文件", RCode.Fail);
        }
        const items = await FileUtil.readdirSync(sysPath);// 读取目录内容
        for (const item of items) {
            const filePath = path.join(sysPath, item);
            // 获取文件或文件夹的元信息
            let stats: null | Stats = null;
            try {
                stats = await FileUtil.statSync(filePath);
            } catch (e) {
                continue;
            }
            result.list.push({
                type: stats.isFile() ? "file" : "folder",
                name: item,
                size: stats.size,
                mtime: stats.mtimeMs
            })
        }
        return Sucess(result);
    }

    public async getDiskSizeForPath(fpath) {
        const pojo: FileInfoItemData = {};
        try {
            // 获取磁盘信息
            const diskData = await si.fsSize();
            // 解析路径对应的磁盘（例如 C:/）
            const dirPath = path.resolve(fpath);
            let targetDisk;
            diskData.forEach(disk => {
                if (dirPath.startsWith(disk.mount)) {
                    if (!targetDisk) {
                        targetDisk = disk;
                        return;
                    } else {
                        if (disk.mount.length > targetDisk.mount.length) {
                            targetDisk = disk;
                        }
                    }
                }
            })
            // const targetDisk = diskData.find(disk => dirPath.startsWith(disk.mount));
            if (targetDisk) {
                pojo.path = dirPath;
                pojo.name = path.basename(fpath);
                pojo.total_size = formatFileSize(targetDisk.size);
                pojo.left_size = formatFileSize(targetDisk.available);
                pojo.fs_type = targetDisk.type;
                // pojo.used_size = targetDisk.used;
            }
        } catch (error) {
            console.error('Error fetching disk information:', error);
            return pojo;
        }
        return pojo;
    }

    // isFirstByte(byte) {
    //     // 确保 byte 是一个有效的字节 (0 - 255)
    //     if (byte === undefined || byte < 0 || byte > 255) {
    //         throw 'Invalid byte';
    //     }
    //     // 1 字节: 0xxxxxxx (0x00 ~ 0x7F)  不需要校验
    //     // 2 字节: 110xxxxx (0x80 ~ 0x7FF)
    //     // 3 字节: 1110xxxx (0x800 ~ 0xFFFF)
    //     // 4 字节: 11110xxx (0x10000 ~ 0x10FFFF)
    //     // 使用掩码和位运算判断
    //     return (byte & 0xE0) === 0xC0 || (byte & 0xF0) === 0xE0 || (byte & 0xF8) === 0xF0;
    // }
    isFirstByte(byte, encoding: string = "utf8") {
        if (byte === undefined || byte < 0 || byte > 255) throw 'Invalid byte';

        switch (encoding.toLowerCase()) {
            case 'utf8':
            case 'utf-8':
                // UTF-8 判断（和你写的一样）
                // if ((byte & 0x80) === 0) return true; // ASCII单字节
                return (byte & 0xE0) === 0xC0 || (byte & 0xF0) === 0xE0 || (byte & 0xF8) === 0xF0;

            case 'ascii':
            case 'latin1':
            case 'iso-8859-1':
            case 'windows-1252':
                // 单字节编码，所有字节都是首字节
                return true;

            case 'gbk':
            case 'gb2312':
                // GBK 双字节编码，首字节范围 0x81-0xFE，尾字节范围 0x40-0xFE（除0x7F）
                return byte >= 0x81 && byte <= 0xFE;

            case 'big5':
                // Big5 双字节编码，首字节范围 0x81-0xFE
                return byte >= 0x81 && byte <= 0xFE;

            // 其他编码可根据规范添加

            default:
                throw 'Unsupported encoding for isFirstByte';
        }
    }


    convertToUtf8(input, fromEncoding) {
        if (fromEncoding === 'utf8' || fromEncoding === 'utf-8') {
            // 如果是 utf8 编码，直接返回字符串（如果 input 是 Buffer，先转成字符串）
            return Buffer.isBuffer(input) ? input.toString('utf8') : input;
        }

        let buf;
        if (typeof input === 'string') {
            // 用 iconv-lite 编码字符串成对应编码的 Buffer
            buf = iconv.encode(input, fromEncoding);
        } else if (Buffer.isBuffer(input)) {
            buf = input;
        } else {
            throw new Error('输入必须是 Buffer 或字符串');
        }

        // 再用 iconv-lite 解码 Buffer 为 JS 字符串
        const str = iconv.decode(buf, fromEncoding);

        return str;
    }

    async go_forward_log(pojo: LogViewerPojo, file_path) {
        // 开始查找
        let linesRead = 0; // 行数
        let haveReadSize = 0; // 已经读取的字节数
        const fd = await open_read(file_path);
        let max_count = 100;
        while (haveReadSize < pojo.once_max_size) {
            if (max_count <= 0) {
                break;
            }
            max_count--;
            // 创建一个 10 kb字节的缓冲区
            const buffer = Buffer.alloc(10240);
            // 返回实际读取的字节数
            let {bytesRead} = await fd.read(buffer,
                0, // 相对于当前的偏移位置
                buffer.length, // 读取的长度
                pojo.position // 当前位置
            );
            // 遍历 buffer 中的每一个字节
            let done = false;
            let last_h = -1; // 上一个/n 未开始的也算 /n 都是不包括
            for (let i = 0, ch_byte_i = bytesRead - 1; i < bytesRead; i++) {
                // 如果字节是换行符 '\n'（ASCII值为 10）
                if (buffer[i] === 10 || i === ch_byte_i) { // 换行或者 最后一个字符
                    let index = i;
                    if (i === ch_byte_i && (buffer[i] & 0x80) !== 0) {
                        // 最后一位 不是单字节字符 需要找到首字节
                        for (let j = i; j > last_h; j--) {
                            if (this.isFirstByte(buffer[j], pojo.encoding)) {
                                index = j - 1;
                                break;
                            }
                        }
                    }
                    linesRead++;
                    // 以/n做字符串结尾，扫描到的/n 或者文件的最后一个字符
                    const now_str_start = last_h + 1;
                    const next_str_start = index + 1;
                    pojo.context_list.push(this.convertToUtf8(buffer.subarray(now_str_start, next_str_start), pojo.encoding)); // i 不包括 /n
                    pojo.context_start_position_list.push(pojo.position + now_str_start); // 开始位置
                    pojo.context_position_list.push(pojo.position + next_str_start); // 结束位置 是/n的位置
                    if (linesRead >= pojo.line) {
                        done = true;
                        break;
                    }
                    last_h = index;
                }
            }

            if (done || bytesRead === 0) {
                break;
            } else {
                haveReadSize += last_h;
                // 更新文件位置
                pojo.position += last_h + 1; // 往前进一个字符
            }
        }
        // 关闭文件
        await fd.close();
        // fs.closeSync(fd);
        // if(pojo.find_back_enter_index && pojo.context_list.length >0) {
        //     for (let i=0 ;i<pojo.context_list.length;i++) {
        //         const regex = new RegExp(pojo.query_text, 'g');
        //         pojo.context_list[i] = pojo.context_list[i].replace(regex, `<span style="color: blue;">${pojo.query_text}</span>`);
        //     }
        // }
        return pojo;
    }

    /**
     * 往后搜索找到最近的换行符
     * @param pojo
     * @param file_path
     * @param max_len 往后最长的距离
     */
    async find_back_enter_index(pojo: LogViewerPojo, file_path, max_len = 10240) {
        const fd = await open_read(file_path);
        let buffer_len = max_len;
        if (pojo.position < buffer_len) {
            buffer_len = pojo.position; // 全部读完
        }
        let buffer = Buffer.alloc(buffer_len); // 缓冲区满足当前位置往前移动的距离
        const position = pojo.position - buffer.length; // 位置前移
        // 返回实际读取的字节数
        const {bytesRead} = await fd.read(buffer,
            0, // 相对于当前的偏移位置
            buffer.length, // 读取的长度
            position // 当前位置 往前推进了一点
        );
        for (let i = bytesRead; i >= 0; i--) {
            let index = i;
            // 如果字节是换行符 '\n'（ASCII值为 10）
            if (buffer[i] === 10 || i === 0) {
                if ((buffer[i] & 0x80) !== 0) {
                    // 多字节编码 找到首字节
                    for (let j = 0; j < bytesRead; j++) {
                        if (this.isFirstByte(buffer[j], pojo.encoding)) {
                            index = j - 1;
                            break;
                        }
                    }
                }
                const now_str_start = index === 0 && pojo.position === 0 ? 0 : index + 1;
                pojo.position = position + now_str_start;
                // fs.closeSync(fd);
                await fd.close();
                return;
            }
        }
        // fs.closeSync(fd);
        await fd.close();
        pojo.position = position;
    }

    async go_back_log(pojo: LogViewerPojo, file_path) {
        // 开始查找
        let linesRead = 0; // 行数
        let haveReadSize = 0; // 已经读取的字节数
        const fd = await open_read(file_path);
        let buffer_len = 10240;
        let max_count = 100;
        while (haveReadSize < pojo.once_max_size) {
            if (max_count <= 0) {
                break;
            }
            max_count--;
            if (pojo.position < buffer_len) {
                // buffer_len = Math.floor(pojo.position / 2);
                buffer_len = pojo.position; // 全部读完
            }
            let buffer = Buffer.alloc(buffer_len); // 缓冲区满足当前位置往前移动的距离
            pojo.position = pojo.position - buffer.length; // 位置前移
            // 返回实际读取的字节数
            const {bytesRead} = await fd.read(buffer,
                0, // 相对于当前的偏移位置
                buffer.length, // 读取的长度
                pojo.position // 当前位置 往前推进了一点
            );

            // 遍历 buffer 中的每一个字节
            let done = false;
            let last_h = bytesRead; // 上一个 \n
            for (let i = bytesRead; i >= 0; i--) {
                let index = i;
                // 如果字节是换行符 '\n'（ASCII值为 10）
                if (buffer[i] === 10 || i === 0) {
                    if (i === 0 && pojo.position !== 0 && (buffer[i] & 0x80) !== 0) {
                        // 找到首字节
                        for (let j = 0; j < last_h; j++) {
                            if (this.isFirstByte(buffer[j], pojo.encoding)) {
                                index = j - 1;
                                break;
                            }
                        }
                    }
                    linesRead++;
                    const now_str_start = index === 0 && pojo.position === 0 ? 0 : index + 1;
                    const next_str_start = last_h + 1;
                    pojo.context_list.push(this.convertToUtf8(buffer.subarray(now_str_start, next_str_start), pojo.encoding));
                    pojo.context_start_position_list.push(pojo.position + now_str_start);
                    pojo.context_position_list.push(pojo.position + next_str_start);
                    if (linesRead >= pojo.line) {
                        done = true;
                        break;
                    }
                    last_h = index;
                }
            }

            if (done || bytesRead === 0 || (last_h <= 0 && pojo.position === 0)) {
                break;
            } else {
                haveReadSize += (bytesRead - last_h);
                // 更新文件位置
                pojo.position -= last_h - 1;
            }
        }
        // 关闭文件
        // fs.closeSync(fd);
        await fd.close();
        return pojo;
    }


    async log_viewer(data: WsData<LogViewerPojo>) {
        const pojo = data.context as LogViewerPojo;
        pojo.context = "";
        pojo.context_list = [];
        pojo.context_position_list = [];
        pojo.context_start_position_list = [];
        const root_path = settingService.getFileRootPath((data.wss as Wss).token);
        let file_path = decodeURIComponent(pojo.path);
        if (!isAbsolutePath(file_path)) {
            file_path = path.join(root_path, file_path);
        }
        userService.check_user_path((data.wss as Wss).token, file_path)
        // 获取文件的元数据
        const fileSize = await file_size(file_path);
        pojo.max_size = fileSize;
        if ((pojo.position <= 0 && pojo.back) || (!pojo.back && pojo.position >= fileSize)) {
            pojo.context = '';
            return pojo;
        }
        if (pojo.back) return this.go_back_log(pojo, file_path);
        if (pojo.find_back_enter_index) await this.find_back_enter_index(pojo, file_path, 100);
        return this.go_forward_log(pojo, file_path);
    }

    // ws id -> 取消订阅函数，一个连接可以同时监听多个文件
    file_watch_unsub_map = new Map<string, () => void>();

    log_viewer_watch_cancel(data: WsData<LogViewerPojo>) {
        const pojo = data.context as LogViewerPojo;
        const wss = data.wss as Wss;
        const key = this.watch_key(wss.id, pojo.path);
        const unsub = this.file_watch_unsub_map.get(key);
        if (unsub) {
            unsub();
            this.file_watch_unsub_map.delete(key);
        }
    }

    private watch_key(wss_id: string, file_path: string) {
        return `${wss_id}|${file_path}`;
    }

    log_viewer_watch(data: WsData<LogViewerPojo>) {
        const pojo = data.context as LogViewerPojo;
        const wss = data.wss as Wss;
        pojo.context = "";
        pojo.context_list = [];
        pojo.context_position_list = [];
        pojo.context_start_position_list = [];
        const root_path = settingService.getFileRootPath(wss.token);
        let file_path = decodeURIComponent(pojo.path);
        if (!isAbsolutePath(file_path)) {
            file_path = path.join(root_path, file_path);
        }
        userService.check_user_path(wss.token, file_path);
        // 挂载目录拿不到文件变更事件（远端协议不推送），跳过实时监听，前端保持手动刷新
        if (resolve_local_path(file_path).match) {
            const result = new WsData<SysPojo>(CmdType.log_viewer_watch);
            result.code = RCode.Fail
            result.message = "mount-file not watch";
            wss.sendData(result.encode());
            return;
        }
        const key = this.watch_key(wss.id, pojo.path);
        if (this.file_watch_unsub_map.has(key)) return;

        const start_position = fileWatchService.offset_of(file_path) || pojo.max_size || 0;
        let next_position = start_position;
        const unsub = fileWatchService.subscribe(file_path, (_changed_path, buffer) => {
            const text = this.convertToUtf8(buffer, pojo.encoding);
            const start = next_position;
            const end = start + buffer.length;
            next_position = end;
            pojo.context_list = [text];
            pojo.context_start_position_list = [start];
            pojo.context_position_list = [end];
            pojo.max_size = end;
            const result = new WsData<SysPojo>(CmdType.log_viewer_watch);
            result.context = pojo;
            wss.sendData(result.encode());
        });
        this.file_watch_unsub_map.set(key, unsub);
        wss.setClose(() => {
            const fn = this.file_watch_unsub_map.get(key);
            if (fn) {
                fn();
                this.file_watch_unsub_map.delete(key);
            }
        });
    }

    public async get_share_info(id: string, token: string, dir?: string) {
        const list = settingService.get_share_file_list();
        let item: file_share_item;
        for (const i of list) {
            if (i.id === id) {
                item = i;
                break
            }
        }
        if (!item) throw "未知分享"
        if (item.token) {
            if (token !== item.token) {
                return Sucess("", RCode.need_token_share)
            }
        }
        const result = {
            // 分享目标是目录还是文件，下面按实际 stat 结果赋值
            is_dir: true,
            // 当前浏览到分享根目录下的哪一层（相对路径，根目录为空串）
            dir: "",
            files: []
        }
        const root_path = decodeURIComponent(item.path)
        // dir 是相对分享根目录的路径，拼成绝对路径并校验范围，防止越权访问
        const sub = dir ? decodeURIComponent(dir) : "";
        const sysPath = sub === "" ? root_path : path.join(root_path, sub);
        if (!userService.isSubPath(root_path, sysPath)) {
            throw "share path is invalid";
        }
        result.dir = sub;

        // 分享路径可能位于网盘挂载目录里，统一交给适配层判断走本地还是走驱动
        if (is_mounted(sysPath)) {
            const {driver, inner_path, match} = require_driver(sysPath)
            const st = await driver.stat(inner_path)
            if (!st) throw "分享的文件不存在"
            // todo 挂载项统一打上挂载标记，前端据此识别（分享页与文件页表现一致）
            // const mount_mark = {
            //     mount: true,
            //     mount_id: match.mount.id,
            //     mount_driver: match.mount.driver,
            //     mount_color: match.mount.color,
            //     mount_readonly: match.mount.readonly,
            //     mount_status: mountService.get_status(match.mount.id),
            // }
            if (is_dir_item(st)) {
                // 目录：子目录与文件都返回，供逐层浏览
                const items = await driver.list(inner_path)
                for (const it of items) {
                    result.files.push({
                        ...it,
                        // 对外只暴露相对分享根目录的路径，避免泄露服务器绝对路径
                        path: sub === "" ? it.name : sub + "/" + it.name,
                        // ...mount_mark,
                    })
                }
            } else {
                result.is_dir = false
                result.files.push({
                    ...st,
                    // 分享的是单个文件时，相对路径为空（即分享根节点本身）
                    path: "",
                    // ...mount_mark,
                })
            }
            return Sucess(result)
        }
        const stats = await FileUtil.statSync(sysPath)
        if (stats.isFile()) {
            result.is_dir = false
            const mtime = stats ? new Date(stats.mtime).getTime() : 0;
            const name = path.basename(sysPath);
            const pojo = {
                type: getFileFormat(name),
                name: name,
                mtime: mtime,
                size: stats.size,
                isLink: stats?.isSymbolicLink(),
                // 对外只暴露相对分享根目录的路径
                path: ""
            }
            result.files.push(pojo)
        } else {
            let items = await FileUtil.readdirSync(sysPath);// 读取目录内容
            for (const name of items) {
                const filePath = path.join(sysPath, name);
                // 获取文件或文件夹的元信息
                let st: null | Stats = null;
                try {
                    st = await FileUtil.statSync(filePath);
                } catch (e) {
                    console.log("读取错误", e);
                }
                if (!st) continue;
                let type: FileTypeEnum
                let size: number
                if (st.isDirectory()) {
                    // 子目录也返回，前端按文件夹渲染并可双击进入
                    type = FileTypeEnum.folder;
                    size = 0;
                } else if (st.isFile()) {
                    type = getFileFormat(name);
                    size = st.size
                } else {
                    type = FileTypeEnum.dev;
                    size = st.size
                }
                const mtime = new Date(st.mtime).getTime();
                result.files.push({
                    type,
                    name,
                    mtime,
                    size,
                    isLink: st.isSymbolicLink(),
                    // 相对分享根目录的路径，前端直接透传给下载接口
                    path: sub === "" ? name : sub + "/" + name,
                })
            }
        }
        return Sucess(result);
    }
}

export const FileServiceImpl = new FileService();

/**
 * 把挂载目录递归写进 archiver 实例。
 * 驱动的 read() 返回流，直接 append，不落盘；逐个文件串行读，避免同时打开过多流。
 * zip_dir 为 zip 内的相对目录前缀。
 */
async function append_mount_dir_to_archive(
    archive: ReturnType<typeof archiver>,
    driver: ReturnType<typeof require_driver>["driver"],
    inner_dir: string,
    zip_dir: string
): Promise<void> {
    let items: FileItemData[];
    try {
        items = await driver.list(inner_dir);
    } catch (e) {
        return;
    }
    for (const item of items) {
        const zip_name = zip_dir ? `${zip_dir}/${item.name}` : item.name;
        if (item.type === FileTypeEnum.folder) {
            await append_mount_dir_to_archive(archive, driver, item.path, zip_name);
            continue;
        }
        try {
            const stream = await driver.read(item.path);
            archive.append(stream, {name: zip_name});
            await new Promise<void>((resolve) => {
                stream.once("end", () => resolve());
                stream.once("error", () => resolve());
            });
        } catch (e) {
            // 单个文件读失败不影响整包
        }
    }
}


ServerEvent.on("start", (data) => {
    // 新 WS 连接建立后，把这个用户还在跑的任务进度补推一遍，
// 这样用户刷新页面也能立刻看到任务浮层，不用等下一次进度推送。
    WsUtil.on_connection((token: string) => {
        try {
            const user_id = userService.get_user_info_by_token(token).id;
            file_task_progress.push_all_for(user_id);
        } catch (e) {
            // token 失效等情况忽略，不影响连接
        }
    });
})


