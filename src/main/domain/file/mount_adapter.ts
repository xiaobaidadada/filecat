import path from "path";
import {Readable} from "stream";
import {mountService} from "../mount/mount.service";
import {MountMatch} from "../mount/mount.pojo";
import {FileDriver} from "../mount/driver/file_driver";
import {dir_mount_info, FileItemData, FileTypeEnum, PathResolution} from "../../../common/file.pojo";
import {norm_mount_path} from "../mount/driver/file_driver_type";
import {FileUtil} from "./FileUtil";

/**
 * 挂载与本地路径之间的统一适配层。
 *
 * 核心思路：业务层只调这里的方法，由它决定「这次操作到底走本地磁盘还是走某个网盘」。
 * 这样 file.service.ts 里 30 个方法都只需要在开头加一次判断，
 * 而不是到处写 if (是网盘) {...} else {...}。
 */

/** 解析一个本地绝对路径，判断是否被挂载接管 */
export function resolve_local_path(abs_path: string): PathResolution {
    const match = mountService.resolve(abs_path);
    if (!match) {
        return {match: null, real_path: abs_path, inner_path: "/"};
    }
    return {match, real_path: abs_path, inner_path: match.inner_path};
}

/** 该路径是否被挂载接管 */
export function is_mounted(abs_path: string): boolean {
    return mountService.resolve(abs_path) !== null;
}

/**
 * 取「某个目录下」所有的挂载点信息，key 为挂载点的绝对路径。
 *
 * 用于文件列表：列表里某个文件夹本身正好是挂载点时，给它打上挂载标记
 * （显示特殊底色），而不是标记它里面的内容。
 */
export function mounts_under(abs_dir: string): Map<string, {
    id: string;
    name: string;
    driver: string;
    color: string;
    readonly: boolean;
    status: boolean | undefined;
    check_status: boolean;
}> {
    const map = new Map<string, {id: string; name: string; driver: string; color: string; readonly: boolean; status: boolean | undefined; check_status: boolean}>();
    // 总开关关闭时没有任何挂载生效，直接返回空，省去逐个路径匹配
    if (!mountService.is_enabled()) {
        return map;
    }
    const prefix = abs_dir.endsWith(path.sep) ? abs_dir : abs_dir + path.sep;
    for (const m of mountService.list()) {
        if (!m.enabled) {
            continue;
        }
        const mp = path.resolve(m.mount_path);
        // 只取「直接位于该目录下」的挂载点（不含更深层的），逐层进入时自然显示
        if (!mp.startsWith(prefix)) {
            continue;
        }
        const rest = mp.slice(prefix.length);
        if (rest.includes(path.sep)) {
            continue;
        }
        map.set(mp, {
            id: m.id,
            name: m.note || rest,
            driver: m.driver,
            color: m.color || "#4a9eff",
            readonly: Boolean(m.readonly),
            status: mountService.get_status(m.id),
            check_status: m.check_status === true,
        });
    }
    return map;
}

/**
 * 取某个路径「所在挂载」的展示信息。
 * 命中挂载（含挂载点自身及其子目录）时返回挂载的展示信息，用于前端顶部提示。
 * 提示条展示：凭据备注 - 驱动名/账号备注 - 挂载备注。
 */
export function current_mount_info(abs_path: string): dir_mount_info | null {
    const match = mountService.resolve(abs_path);
    if (!match) {
        return null;
    }
    const path_resolution : PathResolution = {match, real_path: abs_path, inner_path: match.inner_path};
    const m = match.mount;
    // 凭据与账号备注属于展示信息，取不到时降级为空字符串，不影响挂载本身
    const cred = mountService.get_credential(m.credential_id);
    const acc = m.account_id ? (cred?.accounts ?? []).find(v => v.id === m.account_id) : undefined;
    const ai_forward_to_remote = Boolean(m.ai_forward_to_remote);
    let forward_client_num_id: number | null = null;
    if (m.driver === "tcp_proxy") {
        const raw = cred?.tcp_client_num_id;
        const num = parseInt(String(raw ?? ""), 10);
        forward_client_num_id = isNaN(num) ? null : num;
    }
    // 驱动名只用于前端提示文案；驱动可能因凭据停用等原因建不起来，取不到就退回类型名
    let driver: FileDriver | null = null;
    try {
        driver = mountService.driver_of(m);
    } catch (e) {
        // ignore
    }

    return {
        id: m.id,
        note: m.note ,
        driver: m.driver,
        color: m.color || "#4a9eff",
        mount_path: m.mount_path,
        // 由调用方按 URL 上下文补全，adapter 本身不知道 URL 路径
        url_path: "",
        readonly: Boolean(m.readonly),
        credential_note: cred?.note || "",
        account_note: acc?.note ||"",
        ai_forward_to_remote,
        forward_client_num_id,
        root_dir: String(m.root_dir ?? "").trim(),
        driver_name: driver?.display_name ?? m.driver,
        path_resolution
    };
}

/**
 * 取驱动；未挂载时抛错。
 * 用于那些「只有挂载场景才会调用」的方法。
 */
export function require_driver(abs_path: string): {driver: FileDriver; inner_path: string; match: MountMatch} {
    const r = resolve_local_path(abs_path);
    if (!r.match) {
        throw new Error("该路径不是挂载目录");
    }
    return {
        driver: mountService.driver_of(r.match.mount),
        inner_path: r.inner_path,
        match: r.match,
    };
}

/** 只读挂载的写操作拦截 */
export function assert_writable(match: MountMatch, action: string): void {
    if (match.mount.readonly) {
        throw new Error(`该挂载为只读模式，无法执行「${action}」`);
    }
}

/**
 * 禁止直接操作「挂载点本身」。
 *
 * 挂载点在驱动里对应网盘根目录（inner_path 为 "/"），对它做删除/移动
 * 会清空整个网盘，属于高危操作，业务层必须先过这道校验。
 */
export function assert_not_mount_root(match: MountMatch, action: string): void {
    if (norm_mount_path(match.inner_path) === "/") {
        throw new Error(`挂载目录不能${action}，该操作会影响整个网盘`);
    }
}

/** 是否允许对某个目录做「新建/重命名」等需要本地写权限的操作 */
export function assert_cap(
    driver: FileDriver,
    cap: keyof FileDriver["caps"],
    action: string,
    match?: MountMatch
): void {
    if (match) {
        assert_writable(match, action);
    }
    if (!driver.caps[cap]) {
        throw new Error(`当前挂载（${driver.display_name}）不支持「${action}」操作`);
    }
}

/**
 * 把驱动返回的文件项补上「挂载点前缀」，使前端拿到的 path 与本地保持一致。
 * 前端只认绝对路径，不需要知道挂载的存在。
 */
export function to_frontend_item(item: FileItemData, match: MountMatch): FileItemData {
    const base = match.base_path.replace(/\\/g, "/");
    const inner = norm_mount_path(item.path);
    const full = inner === "/" ? base : base + inner;
    return {
        ...item,
        path: full,
        // 标记为挂载项，前端据此加特殊颜色
        mount: true,
        mount_driver: match.mount.driver,
        mount_color: match.mount.color,
        mount_readonly: match.mount.readonly,
    } as FileItemData;
}

/** 把本地路径拆成「挂载点 + 相对路径」的父目录形式，用于挂载场景下的本地校验 */
export function inner_parent(inner_path: string): string {
    const s = norm_mount_path(inner_path);
    if (s === "/") {
        return "/";
    }
    const i = s.lastIndexOf("/");
    return i <= 0 ? "/" : s.slice(0, i);
}

/** 驱动读到的流统一转成 Readable（部分 SDK 返回 Blob/Uint8Array） */
export function as_readable(data: any): Readable {
    if (data instanceof Readable) {
        return data;
    }
    if (data && typeof data.pipe === "function") {
        return data;
    }
    if (data?.transformToWebStream) {
        // AWS SDK v3 的 SdkStream
        const {Readable: NodeReadable} = require("stream");
        return NodeReadable.fromWeb(data.transformToWebStream());
    }
    if (Buffer.isBuffer(data)) {
        return Readable.from([data]);
    }
    if (data && typeof data[Symbol.asyncIterator] === "function") {
        return Readable.from(data);
    }
    throw new Error("无法识别的响应流类型");
}

/** 判断文件项是否是目录（前端 FileTypeEnum.folder） */
export function is_dir_item(item: FileItemData | undefined | null): boolean {
    return item?.type === FileTypeEnum.folder;
}

/** 取文件名 */
export function base_name(p: string): string {
    return path.basename(p.replace(/\\/g, "/"));
}

/**
 * 把前端传来的路径与子项名称拼成子项的「前端路径」。
 * 前端路径就是 param_path 的形态（相对或绝对都行），
 * 保持与本地分支一致，前端不用区分挂载与本地。
 */
export function join_frontend_path(param_path: string, name: string): string {
    const base = param_path ?? "";
    if (!base) {
        return name;
    }
    // 统一用 / 拼接，去掉重复的斜杠
    const trimmed = base.replace(/[\\/]+$/, "");
    return `${trimmed}/${name}`;
}

/** 把流读成 Buffer（读小文件内容时用） */
export async function stream_to_buffer(stream: Readable, max = 32 * 1024 * 1024): Promise<Buffer> {
    const chunks: Buffer[] = [];
    let len = 0;
    for await (const c of stream) {
        const buf = Buffer.from(c);
        chunks.push(buf);
        len += buf.length;
        if (len > max) {
            throw new Error("文件过大，无法以文本方式读取");
        }
    }
    return Buffer.concat(chunks);
}

/**
 * 按字节偏移读取一段内容，返回实际读到的字节数（最多 len 个）。
 *
 * 本地与挂载走同一签名：本地用文件句柄的定位读，挂载用驱动的 range 读，
 * 供日志查看器这类需要随机定位的场景使用。
 */
export async function read_at(abs_path: string, position: number, len: number): Promise<Buffer> {
    if (len <= 0) {
        return Buffer.alloc(0);
    }
    const res = resolve_local_path(abs_path);
    if (res.match) {
        const {driver, inner_path} = require_driver(res.real_path);
        const stream = await driver.read(inner_path, [position, position + len - 1]);
        const buf = await stream_to_buffer(stream, len);
        return buf.subarray(0, len);
    }
    const handle = await FileUtil.open(abs_path, "r");
    try {
        const buffer = Buffer.alloc(len);
        const {bytesRead} = await handle.read(buffer, 0, len, position);
        return buffer.subarray(0, bytesRead);
    } finally {
        await handle.close();
    }
}

/** 取文件字节大小；本地与挂载统一入口 */
export async function file_size(abs_path: string): Promise<number> {
    const res = resolve_local_path(abs_path);
    if (res.match) {
        const {driver, inner_path} = require_driver(res.real_path);
        const info = await driver.stat(inner_path);
        if (!info) {
            throw new Error("路径不存在");
        }
        return Number(info.size ?? 0);
    }
    const stat = await FileUtil.statSync(abs_path);
    return stat.size;
}

/** 只读文件句柄：与 fs.promises.FileHandle 的 read/close 签名一致，本地与挂载可互换 */
export interface ReadHandle {
    /** 从 position 处读取最多 length 字节写入 buffer 的 offset 处 */
    read(buffer: Buffer, offset: number, length: number, position: number): Promise<{bytesRead: number}>;

    close(): Promise<void>;
}

/**
 * 以只读方式打开文件，返回统一的句柄。
 *
 * 本地直接返回 fs 的 FileHandle（原本就是这个用法），
 * 挂载则用驱动的 range 读模拟出同样的定位读语义，
 * 这样日志查看器这类需要随机定位的代码无需区分挂载与本地。
 */
export async function open_read(abs_path: string): Promise<ReadHandle> {
    const res = resolve_local_path(abs_path);
    if (!res.match) {
        return FileUtil.open(abs_path, "r");
    }
    const {driver, inner_path} = require_driver(res.real_path);
    const info = await driver.stat(inner_path);
    if (!info) {
        throw new Error("路径不存在");
    }
    // 按 offset 分段取，单次请求不超过这个块大小，避免远端不接受超大 Range
    const chunk = 64 * 1024;
    const total = Number(info.size ?? 0);
    return {
        async read(buffer: Buffer, offset: number, length: number, position: number) {
            if (length <= 0 || position >= total) {
                return {bytesRead: 0};
            }
            // 请求范围不能超过文件末尾，否则远端会因 Range 越界而报错
            const end = Math.min(position + length - 1, total - 1);
            let bytesRead = 0;
            let cursor = position;
            while (cursor <= end) {
                const seg_end = Math.min(cursor + chunk - 1, end);
                const stream = await driver.read(inner_path, [cursor, seg_end]);
                const buf = await stream_to_buffer(stream, seg_end - cursor + 1);
                if (buf.length === 0) {
                    break;
                }
                buf.copy(buffer, offset + bytesRead, 0, buf.length);
                bytesRead += buf.length;
                cursor += buf.length;
            }
            return {bytesRead};
        },
        async close() {
            // 每次 read 都是独立的 range 请求，没有长连接需要释放
        },
    };
}
