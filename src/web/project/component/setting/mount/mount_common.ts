/** 挂载相关组件共用的类型与常量 */

// 凭据类型与字段元信息前后端共用，定义在 src/common，这里转发出来供挂载组件使用
export * from "../../../../../common/credential.pojo";

// 仅取类型，不产生运行时循环依赖
import type {MountFormValue} from "./MountForm";
import i18n from "i18next";
import {getDefaultStore} from "jotai";
import {$stroe} from "../../../util/store";
import {mountHttp} from "../../../util/config";
import {NotyFail, NotySuccess} from "../../../util/noty";

/** 凭据下的子账号（百度网盘、内网穿透 FileCat 使用「一凭据多账号」） */
export interface MountAccountRow {
    /** 账号唯一 id（百度用 uk，内网穿透用生成 id） */
    id: string;
    /** 账号备注（用户自己起；为空时展示账号名） */
    note?: string;
    /** 账号名（百度账号名 / 对端 FileCat 登录名） */
    account_name?: string;
    /** 密码（SSH / WebDAV / SMB 等） */
    password?: string;
    /** SSH 私钥内容；填了优先用私钥，否则用密码 */
    private_key?: string;
    /** S3 Secret Key */
    secret_key?: string;
    /** 本地目录源路径（绝对路径）；仅本地目录类型使用 */
    path?: string;
    /** 昵称（如百度网盘昵称） */
    nickname?: string;
    avatar_url?: string;
    /** OAuth token（百度用；有 token 即表示已授权） */
    token?: {
        access_token: string;
        refresh_token: string;
        expires_at: number;
        obtained_at: number;
    };
    enabled?: boolean;
}

/** 凭据 */
export interface CredentialRow {
    id: string;
    type: string;
    /** 备注（便于挂载时辨认） */
    note: string;
    /** 子账号列表；「一凭据多账号」的类型才有（百度、内网穿透） */
    accounts?: MountAccountRow[];
    enabled?: boolean;
    /** 前端标记：新加的行，尚未保存 */
    is_new?: boolean;

    // WebDAV
    webdav_url?: string;
    // SSH / SFTP
    ssh_host?: string;
    ssh_port?: number;
    ssh_private_key?: string;
    // FTP / FTPS
    ftp_host?: string;
    ftp_port?: number;
    ftp_secure?: boolean;
    // SMB
    smb_server?: string;
    // S3
    s3_endpoint?: string;
    s3_region?: string;
    s3_force_path_style?: boolean;
    // 百度网盘（应用配置）
    baidu_app_id?: string;
    baidu_app_key?: string;
    baidu_secret_key?: string;
    // 内网穿透
    tcp_client_num_id?: string;
    tcp_base_url?: string;
    // Everything HTTP Server
    everything_url?: string;
}

/** 挂载记录 */
export interface MountRow {
    id: string;
    driver: string;
    mount_path: string;
    credential_id: string;
    /** 引用的子账号 id（一凭据多账号的类型需要：百度、内网穿透） */
    account_id?: string;
    /** 挂载备注；为空时展示本地目录名 */
    note?: string;
    root_dir?: string;
    readonly?: boolean;
    color?: string;
    enabled?: boolean;
    /** 转发到对端：该挂载目录下的终端、workflow 等请求在对端 FileCat 执行 */
    ai_forward_to_remote?: boolean;
    /** 检测挂载可用性 */
    check_status?: boolean;
    /** 前端标记：新加的行，尚未保存 */
    is_new?: boolean;
}

/** 驱动元信息 */
export interface DriverMeta {
    type: string;
    name: string;
    has_root: boolean;
    /** 位置选择方式：share 可远程列出供挑选，dir 手填路径，local 从凭据的映射里挑 */
    location?: "dir" | "share" | "local" | "none";
    /** 远程可列出时的列表语义 */
    location_label?: "smb_share" | "s3_bucket";
}

/**
 * 驱动类型 → 需要的凭据类型（与后端 DRIVER_CREDENTIAL_TYPE 保持一致）。
 */
export const DRIVER_CREDENTIAL_TYPE: Record<string, string> = {
    webdav: "webdav",
    sftp: "ssh",
    ftp: "ftp",
    smb: "smb",
    s3: "s3",
    baidu: "baidu",
    local: "local",
    tcp_proxy: "tcp_proxy",
    everything: "everything",
};

/**
 * 当前驱动类型可选的凭据来源：按驱动所要求的凭据类型严格过滤，不匹配的不出现。
 */
export function credential_options(driver: string, creds: CredentialRow[]) {
    const need = DRIVER_CREDENTIAL_TYPE[driver];
    return creds.filter(c => c.type === need).map(c => ({title: c.note, value: c.id}));
}

/**
 * 某个凭据可选的具体账号。
 * 除本地目录（用 sources 描述多个目录）外，其余凭据都是「一份连接信息 + 若干账号」。
 * 账号可以为空：SMB/WebDAV 服务端允许匿名，此时不选账号也能连。
 */
export function account_options(credential_id: string, creds: CredentialRow[]) {
    const cred = creds.find(c => c.id === credential_id);
    const list = (cred?.accounts ?? []).map(a => {
        // 有备注时同时显示账号名，格式「账号名（备注）」，方便辨认
        const name = a.account_name || a.nickname || a.id;
        const title = a.note ? `${name}（${a.note}）` : name;
        return {title, value: a.id};
    });
    // 有账号可选时，额外给一个「不使用账号」项，用于免密服务
    return list.length ? [{title: "not use account", value: ""}, ...list] : list;
}

/**
 * 该凭据类型的挂载是否需要选账号。
 * 本地目录用 sources 选目录，不需要账号；其余凭据有账号才需要选，没有账号就是匿名访问。
 */
export function need_account_of(credential_id: string, creds: CredentialRow[]) {
    const cred = creds.find(c => c.id === credential_id);
    if (!cred) {
        return false;
    }
    // local 的账号就是源目录映射，同样必须选
    return (cred.accounts ?? []).length > 0;
}

/** 挂载目录默认标识色 */
export const DEFAULT_COLOR = "#4a9eff";

/**
 * 组装挂载保存请求体（设置页与右键弹窗共用）。
 * @param id 编辑时传挂载 id，新增传空
 * @param mount_path 挂载点绝对路径
 * @param form 表单值
 * @param need_account 该凭据是否需要选账号；不需要时不提交 account_id
 */
export function build_mount_save_body(
    id: string,
    mount_path: string,
    form: MountFormValue,
    need_account: boolean,
) {
    return {
        id: id || undefined,
        driver: form.driver,
        mount_path,
        credential_id: form.credential_id,
        account_id: need_account ? form.account_id || undefined : undefined,
        root_dir: form.root_dir,
        note: form.note,
        color: form.color,
        readonly: form.readonly,
        enabled: true,
        // 非内网穿透驱动不支持转发，切走时显式置 false，避免残留脏值
        ai_forward_to_remote: form.driver === "tcp_proxy" && Boolean(form.ai_forward_to_remote),
        check_status: Boolean(form.check_status),
    };
}

/**
 * 保存或更新一条挂载配置（设置页与右键弹窗共用）。
 * 保存成功后，若挂载总开关处于关闭状态，弹确认面板询问是否开启。
 * @returns 是否保存成功（调用方据此决定刷新或关闭弹框）
 */
export async function save_mount(params: {
    id?: string;
    mount_path: string;
    form: MountFormValue;
    need_account: boolean;
}): Promise<boolean> {
    const {id, mount_path, form, need_account} = params;
    if (!form.credential_id) {
        NotyFail(i18n.t("请选择凭据"));
        return false;
    }
    if (need_account && !form.account_id) {
        NotyFail(i18n.t("请选择账号"));
        return false;
    }
    if (!mount_path.trim()) {
        NotyFail(i18n.t("munt_rq"));
        return false;
    }
    try {
        await mountHttp.post(id ? "update" : "add",
            build_mount_save_body(id || "", mount_path, form, need_account));
    } catch (e) {
        // Http 层已提示
        return false;
    }
    NotySuccess(i18n.t("保存成功"));
    // 总开关没开时，提示用户去开启（确定=开启，取消=不做任何事）
    try {
        const rsp = await mountHttp.post("enabled/get", {});
        if (rsp?.data !== true) {
            const store = getDefaultStore();
            store.set($stroe.confirm, {
                open: true,
                title: i18n.t("挂载总开关未开启"),
                sub_title: i18n.t("是否开启挂载总开关"),
                handle: async () => {
                    store.set($stroe.confirm, {
                        open: false
                    });
                    const r = await mountHttp.post("enabled/set", {enabled: true});
                    store.set($stroe.mount_enabled, r?.data === true);
                    NotySuccess(i18n.t("挂载已启用"));
                },
            });
        }
    } catch (e) {
        // Http 层已提示
    }
    return true;
}

/** 表格/表单里下拉用的启用/停用选项（文案走 t()） */
export function mount_enable_options(t: (s: string) => string) {
    return [
        {title: t("启用"), value: true},
        {title: t("停用"), value: false},
    ];
}

/**
 * 驱动元信息（「挂载类型」下拉用）。
 *
 * name 直接是英文，不走 i18n：这些都是品牌名和通用技术名词（WebDAV / SFTP / SMB / S3 等），
 * 各语言下都保持原样，翻译反而是噪音。
 * 位置字段形态各驱动不同：
 *  · smb  —— 先选共享名，再可选共享内子路径
 *  · s3   —— 先选存储桶，再可选 Key 前缀
 *  · local —— 从凭据的目录映射里挑
 *  · 其它 —— 一个远端起始目录
 */
export const DRIVER_META_LIST: DriverMeta[] = [
    {type: "webdav", name: "WebDAV", has_root: true, location: "dir"},
    {type: "sftp", name: "SSH / SFTP", has_root: true, location: "dir"},
    {type: "ftp", name: "FTP / FTPS", has_root: true, location: "dir"},
    {type: "smb", name: "SMB / Windows share", has_root: true, location: "share", location_label: "smb_share"},
    {type: "s3", name: "S3 compatible storage", has_root: true, location: "share", location_label: "s3_bucket"},
    {type: "baidu", name: "Baidu Netdisk", has_root: true, location: "dir"},
    {type: "local", name: "Local directory", has_root: true, location: "local"},
    {type: "tcp_proxy", name: "Tunneled FileCat", has_root: true, location: "dir"},
    {type: "everything", name: "Everything", has_root: false, location: "dir"},
];


/** 时间戳 → yyyy-MM-dd HH:mm */
export function fmt_time(ts?: number): string {
    if (!ts) {
        return "-";
    }
    const d = new Date(ts);
    const p = (n: number) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}
