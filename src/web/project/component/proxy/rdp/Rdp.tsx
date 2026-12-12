import React, {useEffect, useRef, useState} from 'react'
import {InputTextIcon} from "../../../../meta/component/Input";
import {ActionButton} from "../../../../meta/component/Button";
import {HeaderPortal} from "../../../../meta/component/HeaderPortal";


import {Mstsc} from './client/js/mstsc.js';
import {RdpPanel} from './RdpPanel';
import {CmdType} from "../../../../../common/frame/WsData";
import {ws} from '../../../util/ws';
import {NavIndexContainer} from "../../navindex/component/NavIndexContainer";
import {rdpHttp} from "../../../util/config";
import {RCode} from "../../../../../common/Result.pojo";
import {useTranslation} from "react-i18next";
import {NotyFail} from "../../../util/noty";
import {loadJsFileOnce} from "../../../util/file";
import {use_auth_check} from "../../../util/store.util";
import {UserAuth} from "../../../../../common/req/user.req";


// require('./client/js/rle');
let load;
// 远端渲染分辨率默认值，实际值由面板选择后覆盖
const RDP_DEFAULT_SIZE = {width: 1280, height: 720};
export function Rdp() {
    const { t } = useTranslation();
    const {check_user_auth} = use_auth_check();

    const [address, setAddress] = useState(undefined);
    const [port, set_port] = useState(3389);
    const [username, setUsername] = useState(undefined);
    const [password, setPassword] = useState(undefined);
    const [status, setStatus] = useState<boolean>(false);
    const [screen, setScreen] = useState(RDP_DEFAULT_SIZE);
    // 壁纸默认关闭以减少传输量
    const [show_wallpaper, set_show_wallpaper] = useState(false);
    // 平滑拖动默认关闭，开启后窗口拖动时画面实时跟随
    const [smooth_drag, set_smooth_drag] = useState(false);
    const loadfile = async ()=> {
        try {
            await loadJsFileOnce("rle.js");
            load = true;
        } catch (e) {
            NotyFail(t("加载资源失败"));
            return;
        }

    }
    // 连接实例与连接参数跨渲染保持，避免每次渲染被重置
    const client_ref = useRef<any>(null);
    const last_conn = useRef<any>(null);
    useEffect(() => {
        if(!load)
        loadfile();
        return ()=>{
            if (client_ref.current) {
                client_ref.current.close();
                client_ref.current = null;
            }
        }
    }, []);
    // 连接成功后切换到面板，canvas 要先挂载再建立连接
    const go = (item?: any) => {
        const ip = address ? address : item?.address;
        const name = username ? username : item?.username;
        const pass = password ? password : item?.password;
        const p = port ? port : item?.port;
        if (!ip || !name) {
            NotyFail(t("ip或者账号不允许为空"));
            return;
        }
        last_conn.current = {address: ip, port: p, username: name, password: pass};
        setStatus(true);
    }

    // status 生效后 canvas 已挂载，此时建立连接
    useEffect(() => {
        if (!status) return;
        const cfg = last_conn.current;
        if (!cfg) return;
        // 分辨率变化会重建会话，先释放旧连接避免叠加
        if (client_ref.current) {
            client_ref.current.close();
            client_ref.current = null;
        }
        client_ref.current = Mstsc.client.create(Mstsc.$("rdpwebview"));
        const canvas: any = Mstsc.$("rdpwebview");
        canvas.style.display = 'block';
        canvas.width = screen.width;
        canvas.height = screen.height;
        client_ref.current.connect(cfg.address, "", cfg.port, cfg.username, cfg.password, function (err) {
            setStatus(false);
        }, {show_wallpaper: show_wallpaper, smooth_drag: smooth_drag});
        requestAnimationFrame(() => requestAnimationFrame(fit_canvas));
    }, [status, screen, show_wallpaper, smooth_drag]);

    // 画布等比缩放到面板可用区域
    const fit_canvas = () => {
        const canvas: any = Mstsc.$("rdpwebview");
        if (!canvas) return;
        const host = canvas.parentElement;
        if (!host) return;
        const box_w = host.clientWidth;
        const box_h = host.clientHeight;
        if (!box_w || !box_h) return;
        const scale = Math.min(box_w / canvas.width, box_h / canvas.height);
        const draw_w = canvas.width * scale;
        const draw_h = canvas.height * scale;
        canvas.style.width = draw_w + "px";
        canvas.style.height = draw_h + "px";
        canvas.style.left = ((box_w - draw_w) / 2) + "px";
        canvas.style.top = ((box_h - draw_h) / 2) + "px";
    }

    // Ctrl+Alt+Del 会被浏览器截获，只能由按钮发送扫描码
    // 按顺序按下再逆序抬起，组成一次组合键
    const send_keys = (codes: number[]) => {
        if (!client_ref.current) return;
        codes.forEach((code) => {
            ws.sendData(CmdType.scancode, {code: code, isPressed: true}).catch(() => {
            })
        });
        codes.slice().reverse().forEach((code) => {
            ws.sendData(CmdType.scancode, {code: code, isPressed: false}).catch(() => {
            })
        });
    }

    const close = async () => {
        await ws.sendData(CmdType.rdp_disconnect, "").catch(() => {
        })
        var canvas:any = Mstsc.$("rdpwebview");
        if (canvas) {
            const context = canvas.getContext('2d');
            context.clearRect(0, 0, canvas.width, canvas.height);
            canvas.style.display = 'none';
        }
        setStatus(false);
    }
    // 性能标志与分辨率都在连接时协商，改动后需重连才能生效
    const reconnect_with = async (patch: {size?: {width: number, height: number}, wallpaper?: boolean, smooth?: boolean}) => {
        setStatus(false);
        await ws.sendData(CmdType.rdp_disconnect, "").catch(() => {
        })
        if (client_ref.current) {
            client_ref.current.close();
            client_ref.current = null;
        }
        // 尺寸不变时 canvas 不会重置，需手动清掉旧画面避免残留
        const canvas: any = Mstsc.$("rdpwebview");
        if (canvas) {
            canvas.getContext('2d').clearRect(0, 0, canvas.width, canvas.height);
        }
        if (patch.size) setScreen(patch.size);
        if (patch.wallpaper !== undefined) set_show_wallpaper(patch.wallpaper);
        if (patch.smooth !== undefined) set_smooth_drag(patch.smooth);
        // 等 canvas 重新挂载后再连
        setTimeout(() => setStatus(true), 100);
    }

    const change_resolution = (size: {width: number, height: number}) => reconnect_with({size});
    const change_wallpaper = (wallpaper: boolean) => reconnect_with({wallpaper});
    const change_smooth = (smooth: boolean) => reconnect_with({smooth});

    // 断开旧会话后按当前参数重连
    const reconnect = async () => {
        await ws.sendData(CmdType.rdp_disconnect, "").catch(() => {
        })
        if (client_ref.current) {
            client_ref.current.close();
            client_ref.current = null;
        }
        go();
    }
    const getItems = async () => {
        const result = await rdpHttp.get("tag");
        if (result.code === RCode.Success) {
            return result.data;
        }
        return [];
    }
    const saveItems = async (items) => {
        const rsq = await rdpHttp.post("tag/save", items);
        if (rsq.code !== RCode.Success) {
            NotyFail(t("网络错误"))
        }
    }
    const clickItem = async (item: any) => {
        setPassword(item.password);
        setUsername(item.username);
        setAddress(item.address);
        set_port(item.port)
        go(item);
    }
    return <div>
        {status && <RdpPanel title={`${address}:${port}`} on_fit={fit_canvas}
                             on_key={send_keys} on_resolution={change_resolution} on_wallpaper={change_wallpaper} on_smooth={change_smooth}
                             show_wallpaper={show_wallpaper} smooth_drag={smooth_drag}
                             on_reconnect={reconnect} on_close={close}>
            <canvas id="rdpwebview" style={{"display": "none"}}/>
        </RdpPanel>}
        {!status && <div>
            <HeaderPortal position={"right"}>
                <InputTextIcon placeholder={t("地址")} icon={"network_ping"} value={address} max_width={"15rem"}
                               handleInputChange={(v) => setAddress(v)}/>
                <InputTextIcon placeholder={t("端口")} icon={"outlet"} value={port} max_width={"10rem"}
                               handleInputChange={(v) => set_port(v ? parseInt(v) : undefined)}/>
                <InputTextIcon placeholder={t("账号")} icon={"manage_accounts"} value={username} max_width={"15rem"}
                               handleInputChange={(v) => setUsername(v)}/>
                <InputTextIcon placeholder={t("密码")} icon={"password"} value={password} max_width={"15rem"}
                               handleInputChange={(v) => setPassword(v)}/>
                <ActionButton icon={"play_arrow"} title={t("连接")} onClick={() => go()}/>
            </HeaderPortal>
            <NavIndexContainer have_auth_edit={check_user_auth(UserAuth.rdp_proxy_tag_update)} getItems={getItems}
                               save={saveItems} clickItem={clickItem} items={[
                {key: "name", preName: t("名字")},
                {key: "address", preName: t("地址")},
                {key: "port", preName: t("端口")},
                {key: "username", preName: t("账号")},
                {key: "password", preName: t("密码")},
                {key: "color", preName: "color"}]}/>
        </div>}
    </div>
}
