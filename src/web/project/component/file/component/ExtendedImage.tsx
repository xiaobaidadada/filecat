import React, {useCallback, useEffect, useRef, useState} from 'react';

/** 缩放下限与上限 */
const MIN_SCALE = 0.2;
const MAX_SCALE = 8;
/** 每点滚轮/每次按钮的缩放倍率 */
const WHEEL_STEP = 1.15;
const BUTTON_STEP = 1.25;

interface ViewState {
    /** 缩放倍率，1 表示适应容器 */
    scale: number;
    /** 相对容器中心的平移量（px） */
    x: number;
    y: number;
    /** 旋转角度（度），顺时针 */
    rotate: number;
}

const INITIAL_STATE: ViewState = {scale: 1, x: 0, y: 0, rotate: 0};

/**
 * 图片查看器：支持滚轮/双指缩放、拖拽平移、90° 旋转、重置与关闭。
 * 同一份组件同时用于文件预览浮层和 Studio 内嵌查看。
 */
export function ExtendedImage(props: { path: string, on_close?: () => any }) {
    const [view, set_view] = useState<ViewState>(INITIAL_STATE);
    /** 图片在容器里「适应显示」时的基准尺寸（px），缩放变换以此为 1 倍 */
    const [base_size, set_base_size] = useState<{ w: number, h: number } | null>(null);
    /** 是否正在拖拽 */
    const [dragging, set_dragging] = useState(false);
    const container_ref = useRef<HTMLDivElement>(null);
    /** 拖拽起点与当时的平移量 */
    const drag_ref = useRef({start_x: 0, start_y: 0, origin_x: 0, origin_y: 0});
    /** 双指缩放起点 */
    const pinch_ref = useRef({dist: 0, scale: 1});

    // 换图片时重置视图
    useEffect(() => {
        set_view(INITIAL_STATE);
        set_base_size(null);
    }, [props.path]);

    /** 按容器可用区域计算图片「适应显示」的基准尺寸 */
    const fit_to_container = (img: HTMLImageElement) => {
        const el = container_ref.current;
        if (!el) {
            return;
        }
        const rect = el.getBoundingClientRect();
        // 留出工具条空间，避免图片被工具条压住
        const avail_w = Math.max(rect.width, 1);
        const avail_h = Math.max(rect.height - 56, 1);
        const ratio = Math.min(avail_w / img.naturalWidth, avail_h / img.naturalHeight, 1);
        set_base_size({w: img.naturalWidth * ratio, h: img.naturalHeight * ratio});
    };

    // 容器尺寸变化（Studio 面板伸缩、窗口缩放）时重新适应
    useEffect(() => {
        const el = container_ref.current;
        if (!el) {
            return;
        }
        let timer: any = null;
        const observer = new ResizeObserver(() => {
            const img = el.querySelector(".image-ex-img") as HTMLImageElement | null;
            if (!img || !img.naturalWidth) {
                return;
            }
            // 拖拽伸缩时会有大量回调，防抖后统一重算
            clearTimeout(timer);
            timer = setTimeout(() => fit_to_container(img), 80);
        });
        observer.observe(el);
        return () => {
            clearTimeout(timer);
            observer.disconnect();
        };
    }, []);


    const clamp_scale = (v: number) => Math.min(MAX_SCALE, Math.max(MIN_SCALE, v));

    /** 保存最新 scale，供原生滚轮监听读取（避免闭包拿到旧值） */
    const scale_ref = useRef(1);
    useEffect(() => {
        scale_ref.current = view.scale;
    }, [view.scale]);

    /** 以容器内某个光标点为中心缩放，保持该点下的图像内容不动 */
    const zoom_at = useCallback((next_scale: number, client_x?: number, client_y?: number) => {
        set_view(prev => {
            const scale = clamp_scale(next_scale);
            const ratio = scale / prev.scale;
            if (ratio === 1) {
                return prev;
            }
            const el = container_ref.current;
            if (!el || client_x === undefined || client_y === undefined) {
                return {...prev, scale};
            }
            const rect = el.getBoundingClientRect();
            // 光标相对容器中心的位置
            const cx = client_x - rect.left - rect.width / 2;
            const cy = client_y - rect.top - rect.height / 2;
            return {
                ...prev,
                scale,
                // 让光标下的内容保持不动
                x: cx - (cx - prev.x) * ratio,
                y: cy - (cy - prev.y) * ratio,
            };
        });
    }, []);

    // 滚轮缩放：React 的 onWheel 是 passive 监听器，preventDefault 无效会连带滚动页面，
    // 这里手动挂非 passive 的原生监听
    useEffect(() => {
        const el = container_ref.current;
        if (!el) {
            return;
        }
        const handler = (e: WheelEvent) => {
            e.preventDefault();
            const factor = e.deltaY < 0 ? WHEEL_STEP : 1 / WHEEL_STEP;
            zoom_at(scale_ref.current * factor, e.clientX, e.clientY);
        };
        el.addEventListener("wheel", handler, {passive: false});
        return () => el.removeEventListener("wheel", handler);
    }, []);

    const on_pointer_down = (e: React.PointerEvent) => {
        // 只响应左键/触摸
        if (e.button !== 0) {
            return;
        }
        drag_ref.current = {
            start_x: e.clientX,
            start_y: e.clientY,
            origin_x: view.x,
            origin_y: view.y,
        };
        set_dragging(true);
        (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    };

    const on_pointer_move = (e: React.PointerEvent) => {
        if (!dragging) {
            return;
        }
        set_view(prev => ({
            ...prev,
            x: drag_ref.current.origin_x + (e.clientX - drag_ref.current.start_x),
            y: drag_ref.current.origin_y + (e.clientY - drag_ref.current.start_y),
        }));
    };

    const on_pointer_up = (e: React.PointerEvent) => {
        if (!dragging) {
            return;
        }
        set_dragging(false);
        (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId);
    };

    /** 双指缩放（触摸板/手机） */
    const on_touch_move = (e: React.TouchEvent) => {
        if (e.touches.length !== 2) {
            pinch_ref.current.dist = 0;
            return;
        }
        const [a, b] = [e.touches[0], e.touches[1]];
        const dist = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
        if (!pinch_ref.current.dist) {
            pinch_ref.current = {dist, scale: view.scale};
            return;
        }
        zoom_at(pinch_ref.current.scale * (dist / pinch_ref.current.dist),
            (a.clientX + b.clientX) / 2, (a.clientY + b.clientY) / 2);
    };

    const rotate = (delta: number) => {
        set_view(prev => ({...prev, rotate: (prev.rotate + delta + 360) % 360}));
    };

    const reset = () => set_view(INITIAL_STATE);

    const zoom_button = (factor: number) => zoom_at(view.scale * factor);

    return <div className={"image-ex-container"}
                ref={container_ref}
                onPointerDown={on_pointer_down}
                onPointerMove={on_pointer_move}
                onPointerUp={on_pointer_up}
                onPointerCancel={on_pointer_up}
                onTouchMove={on_touch_move}
                onDoubleClick={reset}>
        <div className={"image-ex-stage"}
             style={{
                 // 基准尺寸由 fit_to_container 算出，缩放变换以此为 1 倍；
                 // translate(-50%,-50%) 让 stage 以自身中心对齐容器中心
                 width: base_size ? base_size.w : undefined,
                 height: base_size ? base_size.h : undefined,
                 transform: `translate(-50%, -50%) translate(${view.x}px, ${view.y}px) rotate(${view.rotate}deg) scale(${view.scale})`,
                 transition: dragging ? "none" : "transform .12s ease-out",
             }}>
            <img className={"image-ex-img"}
                 src={props.path}
                 alt={""}
                 draggable={false}
                 style={{display: base_size ? "block" : "none"}}
                 onLoad={e => fit_to_container(e.currentTarget)}/>
        </div>
        <div className={"image-ex-toolbar"} onPointerDown={e => e.stopPropagation()}>
            <button className={"image-ex-btn"} title={"缩小"} onClick={() => zoom_button(1 / BUTTON_STEP)}>
                <i className={"material-icons"}>zoom_out</i>
            </button>
            <span className={"image-ex-scale"} onClick={reset} title={"点击还原"}>
                {Math.round(view.scale * 100)}%
            </span>
            <button className={"image-ex-btn"} title={"放大"} onClick={() => zoom_button(BUTTON_STEP)}>
                <i className={"material-icons"}>zoom_in</i>
            </button>
            <button className={"image-ex-btn"} title={"向左旋转"} onClick={() => rotate(-90)}>
                <i className={"material-icons"}>rotate_left</i>
            </button>
            <button className={"image-ex-btn"} title={"向右旋转"} onClick={() => rotate(90)}>
                <i className={"material-icons"}>rotate_right</i>
            </button>
            <button className={"image-ex-btn"} title={"重置"} onClick={reset}>
                <i className={"material-icons"}>restart_alt</i>
            </button>
            {props.on_close && <button className={"image-ex-btn"} title={"关闭"} onClick={props.on_close}>
                <i className={"material-icons"}>close</i>
            </button>}
        </div>
    </div>
}
