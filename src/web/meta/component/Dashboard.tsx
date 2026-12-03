import React, {useEffect, useLayoutEffect, useMemo, useRef, useState} from 'react';
import {Link, NavLink, Route, Routes, useLocation, useMatch, useNavigate} from "react-router-dom";
import SimpleRoutes from "./SimpleRoutes";
import {ActionButton, Button} from "./Button";
import { have_key_by_router_key_list} from "../../project/util/WebPath";
import {joinPaths, webPathJoin} from "../../../common/ListUtil";
// 1. 定义每个配置项的类型，支持传入 React 组件
export interface MenuOption {
    rto: string;
    name: string;
    component: React.ComponentType<any> | React.ReactNode; // 支持直接传组件类或渲染好的 React 节点
    index?: number;
    tip?: string; // 选中该项后在菜单下方显示的一行提示文字
}

export function Menu(props: { optionList: MenuOption[], father_route: string }) {

    // 订阅路由变化：直接用 window.location 判断会拿不到响应式更新，
    // 导致从父级路由（如 /setting）跳到子路由后仍沿用旧的「无匹配」状态、默认高亮第一项。
    const location = useLocation();

    const optionList = [...props.optionList].sort(
        (a, b) => (a.index ?? 0) - (b.index ?? 0)
    );
    const components = optionList.map(v=>v.component);
    const have_key = have_key_by_router_key_list(props.optionList.map(v=>v.rto), location.pathname)

    return (
        <div className="dashboard">
            <div className="menu not-select-div">
                <div className="wrapper">
                    <ul>
                        {optionList.map((v, index) => {
                            const isDefaultActive = have_key === false && index === 0;
                            return (
                                <NavLink
                                    key={v.rto}
                                    to={joinPaths(props.father_route,v.rto)}
                                    // 根据需要设置 end
                                    end={v.rto === "/"}
                                    className={({ isActive }) =>
                                        `${isActive || isDefaultActive ? "active-link" : ""}`.trim()
                                    }
                                >
                                    {({ isActive }) => (
                                        <li className={isActive || isDefaultActive ? "active" : ""}>
                                            {v.name}
                                            {v.tip && (isActive || isDefaultActive) && (
                                                <span className="menu_tip">{v.tip}</span>
                                            )}
                                        </li>
                                    )}
                                </NavLink>
                            );
                        })}
                    </ul>
                </div>
            </div>

            <div className="scroll-div-y">
                <div style={{ padding: ".5rem" }}>
                    <SimpleRoutes
                        rtos={optionList.map(v => joinPaths(v.rto,"*"))}
                        children={components}
                    />
                </div>
            </div>
        </div>
    );
}

// 普通容器 行列必须要在这个里面
export function Dashboard(props) {
    return <div className={"dashboard"}>
        {props.children}
    </div>
}

// 容器内的列
export const Column = (props:{
    widthPer?: number,
    minWidth?:string,
    maxWidth?:string,
    maxHeight?:string,
    children?: React.ReactNode
}) => {
    const style = {
        "width": props.widthPer ? `${props.widthPer}%` : "50%"
    }
    if (props.minWidth) {
        style['minWidth'] = props.minWidth ;
    }
    if(props.maxWidth) {
        style['maxWidth'] = props.maxWidth ;
    }
    if(props.maxHeight) {
        style['maxHeight'] = props.maxHeight ;
    }
    return <div className={"column"} style={style}>{props.children}</div>
}

export function Row(props) {
    return <div className={"row"}>{props.children}</div>
}

export function RowColumn(props?:{
    widthPer?: number,
    minWidth?:string,
    maxWidth?:string,
    children?: React.ReactNode}) {
    return (<div className={"row"}>
        <Column {...props}>
            {(props.children)}
        </Column>
    </div>)
}

export function SelfCenter(props) {
    return (<div className={"center "}>
        {props.children}
    </div>)
}

export function WinCenter(props) {
    return (<div className={"self_win_center "}>
        {props.children}
    </div>)
}

// Flex 流式布局的容器
export function FlexContainer(props) {
    return (
        <div className={"flex"}>
            {props.children}
        </div>
    )
}

export function TextLine(props: {
    right?: any,
    left?: any,
    center?: any
}) {
    return <div className="grid_three">
        <div className="grid_three_item">{props.left}</div>
        <div className="grid_three_item">{props.center}</div>
        <div className="grid_three_item">{props.right}</div>
    </div>

}

export function ShowTextDiv (props:{content:string}) {
    return <div className={"show_data_text_div"}>
        {props.content}
    </div>
}


export function MenuSelect(props: { x: number, y: number, items?: any, click?: (v,item) => void ,pre_value?: any}) {
    const divRef = useRef(null);
    const [visible, setVisible] = useState(false); // 控制显示与否
    const [position, setPosition] = useState({ top: props.y, left: props.x });

    // 确保 div 不超出屏幕的函数
    const adjustPosition = () => {
        const divElement = divRef.current;
        const { innerWidth, innerHeight } = window;
        if (divElement) {
            const rect = divElement.getBoundingClientRect();

            let newTop = position.top;
            let newLeft = position.left;

            // 检查右侧是否超出屏幕
            if (rect.right > innerWidth) {
                newLeft = innerWidth - rect.width;
            }
            // 检查左侧是否超出屏幕
            if (rect.left < 0) {
                newLeft = 0;
            }
            // 检查底部是否超出屏幕
            if (rect.bottom > innerHeight) {
                newTop = innerHeight - rect.height;
            }
            // 检查顶部是否超出屏幕
            if (rect.top < 0) {
                newTop = 0;
            }

            // 更新位置
            setPosition({ top: newTop, left: newLeft });
            setVisible(true); // 位置调整后再显示
        }
    };
    // 在组件挂载后获取宽高并调整位置
    useEffect(() => {
        adjustPosition();
    }, [props]);
    return <div
        ref={divRef}
        className={"menu_select"}
        style={{
            position: 'fixed',
            top: `${position.top}px`,
            left: `${position.left}px`,
            zIndex: 1002,
            visibility: visible ? 'visible' : 'hidden', // 使用 visibility 控制显示
            // display: visible ? 'block' : 'none', // 通过 display 控制显示
        }}
    >
        <Dropdown items={props.items} click={props.click} pre_value={props.pre_value}/>
    </div>
}

export function DropdownTag(props: {
    items?: { r: React.ReactNode, v: any }[],
    click?: (v) => void,
    pre_value?: any,
    title?: any
}) {
    const [show, setShow] = React.useState(false);
    const [position, setPosition] = useState({ top: 0, left: 0 });

    const click = () => {
        setShow(false);
    }


    return <div className={"dropdown_start"}>
        <ActionButton icon={"more_vert"} title={props.title} onClick={(event) => {
            setPosition({top: event.clientY, left: event.clientX})
            setShow(!show)
        }}/>
        {show && <OverlayTransparent click={click}/>}
        {show && <MenuSelect x={position.left} y={position.top}
                               items={props.items} click={props.click}/> }
    </div>

}

export function DropdownItem(props: {
    item: any,
    click?: (v: any, item: any) => void,
    context: React.ReactNode,
    pre_value?: any,
    value?: any,
    c?: React.ReactNode
}) {
    const [isOpen, setIsOpen] = useState(false);
    const [alignLeft, setAlignLeft] = useState(false); // 决定子菜单是向左还是向右弹出
    // 子菜单相对父项的垂直偏移：默认 -0.5rem（对齐父项顶部），
    // 若子菜单会超出视口底部，则上移，保证整块子菜单都在屏幕内
    const [childTop, setChildTop] = useState<number | null>(null);
    const itemRef = useRef<HTMLDivElement>(null);
    const childRef = useRef<HTMLDivElement>(null);
    const timerRef = useRef<NodeJS.Timeout | null>(null);

    // 关键逻辑：检测屏幕剩余空间
    const checkPosition = () => {
        if (itemRef.current) {
            const rect = itemRef.current.getBoundingClientRect();
            // 假设子菜单宽度约为 160px (10rem)，加上父级宽度，判断右侧剩余空间
            const spaceRight = window.innerWidth - rect.right;
            if (spaceRight < 160) {
                setAlignLeft(true); // 右侧空间不足，向左弹出
            } else {
                setAlignLeft(false); // 默认向右弹出
            }
        }
    };

    // 子菜单渲染后测量其高度，若底部超出视口则整体上移（对齐父项底边再兜底夹取）。
    // 用 useLayoutEffect 在绘制前算好，避免出现"先闪到屏幕外再跳回来"。
    useLayoutEffect(() => {
        if (!isOpen || !childRef.current || !itemRef.current) {
            setChildTop(null);
            return;
        }
        const child = childRef.current.getBoundingClientRect();
        const parent = itemRef.current.getBoundingClientRect();
        // 默认偏移 -0.5rem（与 CSS 一致），即子菜单顶部与父项顶部基本对齐
        const default_offset = -8;
        const default_top = parent.top + default_offset;
        const overflow_bottom = default_top + child.height - window.innerHeight;
        if (overflow_bottom > 0) {
            // 上移量：优先让子菜单底部与视口底部留 8px 间隙
            setChildTop(default_offset - overflow_bottom - 8);
        } else if (default_top < 0) {
            // 顶部超出则往下贴
            setChildTop(default_offset - default_top + 8);
        } else {
            setChildTop(null);
        }
    }, [isOpen, props.c]);

    const handleMouseEnter = () => {
        if (timerRef.current) clearTimeout(timerRef.current);
        checkPosition(); // 鼠标移入时校验位置
        setIsOpen(true);
    };

    const handleMouseLeave = () => {
        timerRef.current = setTimeout(() => {
            setIsOpen(false);
        }, 10);
    };

    return (
        <div
            ref={itemRef}
            className={`dropdown_item ${props.value !== undefined && props.value === props.pre_value ? "dropdown_selected" : ""}`}
            onMouseEnter={handleMouseEnter}
            onMouseLeave={handleMouseLeave}
            onClick={(e) => {
                e.stopPropagation();
                if (props.click && props.value !== undefined) props.click(props.value, props.item);
            }}
        >

            <span>{props.context}</span>

            {isOpen && props.c && (
                <div
                    ref={childRef}
                    className="dropdown_item_children"
                    style={{
                        // 根据空间动态调整左右偏移
                        left: alignLeft ? 'auto' : '100%',
                        right: alignLeft ? '100%' : 'auto',
                        // 垂直位置：null 时沿用 CSS 默认值
                        ...(childTop !== null ? {top: `${childTop}px`} : {}),
                    }}
                >
                    {props.c}
                </div>
            )}
        </div>
    );
}

export function Dropdown(props: {
    items?: { r: React.ReactNode, v: any, items?: any[] }[],
    click?: (v: any, item: any) => void,
    pre_value?: any
}) {
    return (
        <div className="dropdown">
            {props.items && props.items.map((v, index) => (
                <React.Fragment key={index}>
                    <DropdownItem
                        value={v.v}
                        item={v}
                        click={props.click}
                        context={v.r}
                        pre_value={props.pre_value}
                        // 递归嵌套子菜单
                        c={v.items ? <Dropdown items={v.items} click={props.click} pre_value={props.pre_value} /> : null}
                    />
                </React.Fragment>
            ))}
        </div>
    );
}

export function Overlay(props: { click: () => void, className?: string }) {
    return <div className={`overlay ${props.className ?? ""}`.trim()} onClick={props.click}></div>
}

export function OverlayTransparent(props: { click: () => void, children?: React.ReactNode }) {
    return <div className="overlay_trans" onClick={props.click}>{props.children}</div>
}

export function DivOverlayTransparent(props: { click: () => void, children?: React.ReactNode }) {
    return <div className="overlay_trans_container" onClick={props.click}>
        <div className={"overlay_trans_overlay "}></div>
        <div className={"overlay_trans_content"}>{props.children}</div>
    </div>
}

export function FullScreenDiv(props: { isFull?: boolean; children?: React.ReactNode; more?:boolean}) {
    let className = props.isFull ? "full_screen " : "not_screen ";
    if(props.more) {
        className += " full_screen_more ";
    }
    return <div className={className} >
        {props.children}
    </div>
}

export function FullScreenContext(props: { children?: React.ReactNode; }) {
    return <div className={"full_screen_context"}>
        {props.children}
    </div>
}
