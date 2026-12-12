import React, {useEffect, useRef, useState} from 'react'
import {ActionButton} from "../../../../meta/component/Button";
import {MenuSelect, OverlayTransparent} from "../../../../meta/component/Dashboard";

// 可选分辨率，切换后按新尺寸重连远端
const RESOLUTION_LIST = [
    {r: "1280 x 720", v: {width: 1280, height: 720}},
    {r: "1366 x 768", v: {width: 1366, height: 768}},
    {r: "1600 x 900", v: {width: 1600, height: 900}},
    {r: "1920 x 1080", v: {width: 1920, height: 1080}},
    {r: "2560 x 1440", v: {width: 2560, height: 1440}},
];

// RDP 连接成功后的全屏面板：顶部固定操作栏 + 画布自适应区域
// 与未连接时的记录列表分离，不依赖顶部全局 Header
export function RdpPanel(props: {
    title: string,
    children?: React.ReactNode,
    on_fit: () => void,
    on_key: (codes: number[]) => void,
    on_resolution: (size: {width: number, height: number}) => void,
    on_wallpaper: (show: boolean) => void,
    show_wallpaper: boolean,
    on_smooth: (smooth: boolean) => void,
    smooth_drag: boolean,
    on_reconnect: () => void,
    on_close: () => void,
}) {
    const host_ref = useRef<HTMLDivElement>(null);
    const [menu, set_menu] = useState<null | "keys" | "resolution" | "wallpaper" | "smooth">(null);
    const [position, set_position] = useState({x: 0, y: 0});

    // 远端常用的浏览器无法直接发送的组合键
    const key_items = [
        {r: "Ctrl+Alt+Del", v: [0x001D, 0x0038, 0xE053]},
        {r: "Ctrl+Esc", v: [0x001D, 0x0001]},
        {r: "Alt+Tab", v: [0x0038, 0x000F]},
        {r: "Alt+F4", v: [0x0038, 0x003E]},
        {r: "Win", v: [0xE05B]},
        {r: "Win+D", v: [0xE05B, 0x0020]},
        {r: "Win+E", v: [0xE05B, 0x0012]},
        {r: "Win+R", v: [0xE05B, 0x0013]},
        {r: "Win+L", v: [0xE05B, 0x0026]},
    ];

    useEffect(() => {
        props.on_fit();
        window.addEventListener("resize", props.on_fit);
        return () => window.removeEventListener("resize", props.on_fit);
    }, []);

    const open_menu = (type: "keys" | "resolution" | "wallpaper" | "smooth", event: React.MouseEvent) => {
        set_position({x: event.clientX, y: event.clientY});
        set_menu(type);
    }

    return <div className={"rdp-panel"}>
        <div className={"rdp-panel__bar"}>
            <span className={"rdp-panel__title"}>{props.title}</span>
            <div className={"rdp-panel__ops"}>
                <ActionButton icon={"keyboard_alt"} title={"Send keys"} onClick={(e) => open_menu("keys", e)}/>
                <ActionButton icon={"aspect_ratio"} title={"Resolution"} onClick={(e) => open_menu("resolution", e)}/>
                <ActionButton icon={"wallpaper"} title={"Wallpaper"} onClick={(e) => open_menu("wallpaper", e)}/>
                <ActionButton icon={"speed"} title={"Smooth drag"} onClick={(e) => open_menu("smooth", e)}/>
                <ActionButton icon={"refresh"} title={"Reconnect"} onClick={props.on_reconnect}/>
                <ActionButton icon={"close"} title={"Disconnect"} onClick={props.on_close}/>
            </div>
        </div>
        <div className={"rdp-panel__host"} ref={host_ref}>
            {props.children}
        </div>
        {menu === "keys" && <OverlayTransparent click={() => set_menu(null)} children={
            <MenuSelect x={position.x} y={position.y}
                        items={key_items}
                        click={(v) => {
                            set_menu(null);
                            props.on_key(v);
                        }}/>
        }/>}
        {menu === "resolution" && <OverlayTransparent click={() => set_menu(null)} children={
            <MenuSelect x={position.x} y={position.y}
                        items={RESOLUTION_LIST}
                        click={(v) => {
                            set_menu(null);
                            props.on_resolution(v);
                        }}/>
        }/>}
        {menu === "smooth" && <OverlayTransparent click={() => set_menu(null)} children={
            <MenuSelect x={position.x} y={position.y}
                        items={[
                            {r: "Fast (outline drag)", v: false},
                            {r: "Smooth drag", v: true},
                        ]}
                        pre_value={props.smooth_drag}
                        click={(v) => {
                            set_menu(null);
                            props.on_smooth(v);
                        }}/>
        }/>}
        {menu === "wallpaper" && <OverlayTransparent click={() => set_menu(null)} children={
            <MenuSelect x={position.x} y={position.y}
                        items={[
                            {r: "Show wallpaper", v: true},
                            {r: "No wallpaper (faster)", v: false},
                        ]}
                        pre_value={props.show_wallpaper}
                        click={(v) => {
                            set_menu(null);
                            props.on_wallpaper(v);
                        }}/>
        }/>}
    </div>
}
