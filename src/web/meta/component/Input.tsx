import React, {useEffect, useRef, useState} from 'react';

import {MaterialIcon} from "material-icons";
import {UserAuth} from "../../../common/req/user.req";
import Awesomplete from "awesomplete";
import "awesomplete/awesomplete.css";
import {createPortal} from 'react-dom';
import {Icon} from "./Button";
import {use_click_outside} from "./use_click_outside";
import {use_floating} from "./use_floating";

export function InputTextIcon(props: {
    placeholder?: string,
    handleInputChange?: (event: string, target: any) => void,
    value?: string,
    icon: MaterialIcon,
    max_width?: string,
    handleEnterPress?: Function,
    // 点击左侧图标时的回调。传入后图标变成可点的「入口」，
    // 例如文件列表用它触发「全局递归搜索」。
    handleIconClick?: Function,
    type?: input_type,
    mobile_hidden?: boolean
}) {
    const inputRef = useRef(null);  // 创建一个 ref 引用
    const [value, setValue] = React.useState("");
    useEffect(() => {
        let v = props.value;
        if (v === undefined || v === null) {
            v = '';
        }
        inputRef.current.value = v;
        setValue(props.value || "");
    }, [props.value]);
    // 注意：不复用 id="search"（那是 header 专属搜索框，移动端会 display:none，
    // 且 id 需全局唯一），改用 class 共享视觉样式。
    // 需要移动端隐藏的调用方（如文件列表"搜索当前目录"）显式传 mobile_hidden，
    // 由 .filecat-search-box--mobile-hidden 在移动端 display:none。
    return <div className={"filecat-search-box" + (props. mobile_hidden ? " filecat-search-box--mobile-hidden" : "")}
                style={{"maxWidth": props.max_width}}>
        <div className="filecat-search-box__inner">
            {props.handleIconClick
                ? <span className="filecat-search-box__icon-btn" onClick={() => props.handleIconClick()}>
                    <Icon icon={props.icon}/>
                  </span>
                : <Icon icon={props.icon}/>}
            <input
                type={props.type}
                ref={inputRef}  // 使用 ref 关联到 input 元素
                placeholder={value || props.placeholder}
                onChange={(event) => {
                    if (props.handleInputChange) {
                        props.handleInputChange(event.target.value, event.target);
                    }
                    setValue(event.target.value);
                }}
                onKeyPress={(event) => {
                    // 检查是否是输入法回车键（macOS下输入法按回车选中文字）
                    if (event.key === 'Process' || event.nativeEvent.isComposing) {
                        return; // 忽略输入法回车键
                    }

                    if (event.key === 'Enter') {
                        if (props.handleEnterPress) {
                            props.handleEnterPress();
                        }
                    }
                }}
            />
        </div>
    </div>
}

export type input_type =
    | 'text' | 'password' | 'checkbox' | 'radio' | 'hidden'
    | 'button' | 'submit' | 'reset' | 'image' | 'file'
    | 'email' | 'number' | 'tel' | 'url' | 'search'
    | 'color' | 'date' | 'datetime-local' | 'time'
    | 'month' | 'week' | 'range' | 'textarea';

function Input(props: {
    placeholder?: string,
    placeholderOut?: string,
    type?: input_type,
    handleInputChange?: (event: string, target: any) => void,
    value?: string,
    handlerEnter?: (v) => void,
    focus?: boolean,
    no_border?: boolean,
    left_placeholder?: React.ReactNode,
    right_placeholder?: React.ReactNode,
    disabled?: boolean,
    maxWidth?: string,
    width?: string,
    options?: (string | { label: string, value: string })[]
}) {
    const inputRef = useRef<HTMLInputElement>(null);
    const [value, setValue] = React.useState("");
    const [css, setCss] = React.useState("input input--block awesomplete");
    const [passwordVisible, setPasswordVisible] = useState(false);
    const isPassword = props.type === "password";

    // 同步外部传入的 value
    useEffect(() => {
        setValue(props.value == null ? "" : props.value);
        if (props.focus && inputRef.current) {
            inputRef.current.focus();
        }
        if (props.no_border) {
            setCss("input input--block awesomplete input--no_border");
        }
    }, [props.value, props.focus, props.no_border]);

    // 使用 Ref 绕过 useEffect 的闭包陷阱，确保永远能调用到最新的回调函数
    const handlerRef = useRef(props.handleInputChange);
    useEffect(() => {
        handlerRef.current = props.handleInputChange;
    }, [props.handleInputChange]);

    // 监听 options 变化，动态初始化或销毁 Awesomplete
    useEffect(() => {
        if (props.options != null && inputRef.current && Array.isArray(props.options)) {
            // 格式化数据
            const listData = props.options.map(item => {
                if (typeof item === 'object' && item !== null) {
                    return {label: item.label, value: item.value};
                }
                return String(item);
            });


            const awesomplete = new Awesomplete(inputRef.current, {
                list: listData,
                minChars: 0,
                maxItems: listData.length,
                autoFirst: true,
                filter: (text, input) => {
                    if ( input.trim() === "") {
                        return true;
                    }
                    return Awesomplete.FILTER_CONTAINS(text, input);
                },
                sort: (a, b) => {
                    if ( inputRef.current?.value.trim() === "") {
                        return 0;
                    }
                    return a.label < b.label ? -1 : 1;
                }
            });

            /**
             * 把下拉列表宽度对齐到输入框。
             *
             * 结构是 div.awesomplete > ul，而 ul 在 .card-content 里被设为
             * position:fixed（避免被祖先 overflow 裁掉）。fixed 元素脱离文档流后
             * 宽度不再跟随父级，库的 min-width:100% 会按视口算，实测算出 1532px，
             * 下拉直接横跨整屏。只能量好输入框宽度显式写进去。
             */
            const sync_dropdown_width = () => {
                const input = inputRef.current;
                if (!input) {
                    return;
                }
                // 本项目把 .awesomplete 类加在 input 上，所以 closest 会返回 input 本身。
                // awesomplete 库生成的 ul 挂在 input 的父级 div 下，从父级找。
                const box = input.parentElement;
                const ul = box?.querySelector(":scope > ul") as HTMLElement | null;
                if (!ul) {
                    return;
                }
                ul.style.width = `${input.getBoundingClientRect().width}px`;
            };

            // 聚焦时：强制展示全部选项（不论输入框当前有没有值），
            // 避免「只匹配到当前已选值」导致其它选项看不见。
            const handleFocus = () => {
                awesomplete.evaluate();
                // evaluate 之后 ul 才被填充，下一帧再量
                requestAnimationFrame(sync_dropdown_width);
            };

            // 选中下拉项时的逻辑
            const handleSelect = (event: any) => {
                // awesomplete 的 event.text 可能是对象（{label,value}）也可能是纯字符串，
                // 这里统一做安全取值，避免异常格式导致读取属性报错。
                const text = event?.text;
                const selectedText = text?.label ?? text?.value ?? text;
                const selectedValue = text?.value ?? text;

                setValue(selectedText);

                requestAnimationFrame(() => {
                    if (inputRef.current) inputRef.current.value = selectedText;
                });

                if (handlerRef.current) {
                    handlerRef.current(selectedValue, inputRef.current);
                }
            };

            inputRef.current.addEventListener("focus", handleFocus);
            inputRef.current.addEventListener("awesomplete-selectcomplete", handleSelect);
            inputRef.current.addEventListener("awesomplete-open", sync_dropdown_width);
            window.addEventListener("resize", sync_dropdown_width);

            return () => {
                if (inputRef.current) {
                    inputRef.current.removeEventListener("focus", handleFocus);
                    inputRef.current.removeEventListener("awesomplete-selectcomplete", handleSelect);
                    inputRef.current.removeEventListener("awesomplete-open", sync_dropdown_width);
                }
                window.removeEventListener("resize", sync_dropdown_width);
                awesomplete.destroy();
            };
        }
    }, [props.options]);

    return (
        <React.Fragment>
            {props.placeholderOut && <p>{props.placeholderOut}</p>}
            <div style={{
                display: "flex",
                alignItems: "center",
                width: props.width,
                maxWidth: props.maxWidth
            }}>
                {props.left_placeholder && (
                    <div style={{flex: "0 0 auto", marginRight: "4px"}}>
                        {props.left_placeholder}
                    </div>
                )}

                <div style={{position: "relative", flex: 1, display: "flex", alignItems: "center"}}>
                    {props.type === "color" ? (
                        /* 取色器：色块负责调起系统调色板，旁边的文字实时显示色值。
                           组件内部就排好「色块 + 色值」，调用方不需要再套布局容器。 */
                        <>
                            <input
                                className={css + " input--color"}
                                type={"color"}
                                disabled={!!props.disabled}
                                value={value}
                                ref={inputRef}
                                onClick={(event) => event.stopPropagation()}
                                onChange={(event) => {
                                    const val = event.target.value;
                                    setValue(val);
                                    if (props.handleInputChange) {
                                        props.handleInputChange(val, event.target);
                                    }
                                }}
                            />
                            <span className={"input--color-value"}>{value}</span>
                        </>
                    ) : (
                    <input
                        style={{flex: 1, minWidth: 0, paddingRight: isPassword ? "2.4em" : undefined}}
                        onClick={(event) => event.stopPropagation()}
                        disabled={!!props.disabled}
                        className={css}
                        type={isPassword && passwordVisible ? "text" : props.type}
                        placeholder={props.placeholder}
                        onChange={(event) => {
                            const val = event.target.value;
                            setValue(val);
                            if (props.handleInputChange) {
                                props.handleInputChange(val, event.target);
                            }
                        }}
                        onKeyPress={(event) => {
                            // 检查是否是输入法回车键（macOS下输入法按回车选中文字）
                            if (event.key === 'Process' || event.nativeEvent.isComposing) {
                                return; // 忽略输入法回车键
                            }

                            if (event.key === 'Enter' && props.handlerEnter) {
                                props.handlerEnter(event.currentTarget.value);
                            }
                        }}
                        value={value}
                        ref={inputRef}
                    />
                    )}
                    {isPassword && (
                        <i
                            className="material-icons input-password-toggle"
                            style={{
                                position: "absolute",
                                right: "8px",
                                cursor: "pointer",
                                fontSize: "1.2em",
                                userSelect: "none",
                                lineHeight: 1,
                            }}
                            onMouseDown={(e) => {
                                e.preventDefault(); // 防止 input 失焦
                                setPasswordVisible(!passwordVisible);
                            }}
                            onMouseUp={(e) => {
                                e.preventDefault(); // 防止 input 失焦
                            }}
                            aria-label={passwordVisible ? "隐藏密码" : "显示密码"}
                        >
                            {passwordVisible ? "visibility_off" : "visibility"}
                        </i>
                    )}
                </div>

                {props.right_placeholder && (
                    <div style={{flex: "0 0 auto", marginLeft: "4px"}}>
                        {props.right_placeholder}
                    </div>
                )}
            </div>
        </React.Fragment>
    );
}

export function InputText(props: {
    placeholder?: string,
    placeholderOut?: string,
    handleInputChange?: (value: string) => void,
    value?: any,
    handlerEnter?: (v) => void,
    no_border?: boolean,
    left_placeholder?: React.ReactNode,
    right_placeholder?: React.ReactNode
    disabled?: boolean,
    maxWidth?: string,
    width?: string,
    options?: (string | { label: string, value: string })[] // 使用了 必须每次更新state才算修改，这是为啥 ?
    type?: input_type
}) {
    return Input({
        ...props
    });
}

/**
 * 多行输入框（textarea）通用组件。
 * 视觉与 InputText 保持一致（复用 input / input--block 样式），
 * 额外叠加 input--textarea 获得等宽字体、最小高度与纵向拖拽缩放。
 * 取值方式二选一：
 * - value + handleInputChange：受控用法（推荐，与 InputText 一致）
 * - onChange：需要事件对象时使用（如 e.target、按键判断）
 */
export function InputTextarea(props: {
    placeholder?: string,
    /** 受控值；传入后组件完全受控 */
    value?: string,
    /** 受控用法下的值变化回调，参数为最新字符串 */
    handleInputChange?: (value: string) => void,
    /** 需要事件对象时使用（受控/非受控都可传） */
    onChange?: (event: React.ChangeEvent<HTMLTextAreaElement>) => void,
    onBlur?: (event: React.FocusEvent<HTMLTextAreaElement>) => void,
    onKeyDown?: (event: React.KeyboardEvent<HTMLTextAreaElement>) => void,
    rows?: number,
    disabled?: boolean,
    readOnly?: boolean,
    /** 拼写检查，代码类内容一般传 false */
    spellCheck?: boolean,
    /** 额外 class，追加到基础样式之后 */
    className?: string,
    /** 行内样式，可覆盖高度等 */
    style?: React.CSSProperties,
    maxWidth?: string,
    width?: string,
    /** 挂载后自动聚焦 */
    focus?: boolean,
    /** 透传 ref，拿到原生 textarea 元素 */
    textareaRef?: React.Ref<HTMLTextAreaElement>,
}) {
    const ref = useRef<HTMLTextAreaElement>(null);

    // 外部 value 变化时同步 DOM 值（非受控场景也能正确显示初始值）
    useEffect(() => {
        if (ref.current) {
            ref.current.value = props.value == null ? "" : props.value;
        }
    }, [props.value]);

    useEffect(() => {
        if (props.focus && ref.current) {
            ref.current.focus();
        }
    }, [props.focus]);

    // 合并内部 ref 与外部传入的 ref
    const setRef = (el: HTMLTextAreaElement | null) => {
        (ref as any).current = el;
        const r = props.textareaRef;
        if (typeof r === "function") r(el);
        else if (r) (r as any).current = el;
    };

    const css = ["input", "input--block", "input--textarea", props.className].filter(Boolean).join(" ");
    const style: React.CSSProperties = {
        ...(props.width ? {width: props.width} : {}),
        ...(props.maxWidth ? {maxWidth: props.maxWidth} : {}),
        ...props.style,
    };

    return <textarea
        ref={setRef}
        className={css}
        style={style}
        placeholder={props.placeholder}
        rows={props.rows}
        disabled={props.disabled}
        readOnly={props.readOnly}
        spellCheck={props.spellCheck}
        value={props.value}
        onChange={(event) => {
            if (props.handleInputChange) {
                props.handleInputChange(event.target.value);
            }
            if (props.onChange) {
                props.onChange(event);
            }
        }}
        onBlur={props.onBlur}
        onKeyDown={props.onKeyDown}
    />;
}

export function InputPassword(props: {
    placeholder?: string,
    handleInputChange?: (value: string) => void,
    handleEnterPress?: () => void,
    maxWidth?: string,
    width?: string,
    value?: any,
}) {
    return Input({
        placeholder: props.placeholder,
        type: "password",
        handleInputChange: props.handleInputChange,
        handlerEnter: props.handleEnterPress,
        maxWidth: props.maxWidth,
        width: props.width,
        value: props.value,
    });
}

export interface SelectProps {
    /**
     * 选项列表。
     * 可选 group 字段：相同 group 的选项会被归为同一组，组之间渲染分组标题与分割线
     * （用于「同一供应商的模型聚合」这类需要分组展示的场景，效果类似左侧菜单的分组）。
     */
    options: { title?: string, label?: string, value: any, color?: string, group?: string }[];
    onChange: (value: any) => void;
    defaultValue?: any,
    no_border?: boolean,
    value?: any,
    tip?: any,
    width?: string, // 自动扩容可以写 auto
    disabled?: boolean,
    /**
     * 下拉列表高度上限（rem）。超过后列表内部滚动，未超过时按内容高度显示。
     * 不传则不限制高度，只保证不溢出视口。
     */
    max_height?: number,
    /**
     * 额外外边距，用于在 Header 等「多个组件并排」的布局中与相邻元素拉开间隔。
     * 例如 "0 0 0 1em"（左侧留 1em）或 "0 1em 0 0"（右侧留 1em）。
     */
    margin?: string,
    /**
     * 精简外观：去掉触发框的内边距与背景，视觉上就是「一段可点击的文字 + 展开箭头」。
     * 用于表头筛选这类需要把「列名」本身当作触发器的场景，避免在表头里出现输入框式的外观。
     */
    bare?: boolean,
    /**
     * 触发框固定显示的文字（不随选中值变化）。
     * 典型用于表头筛选：触发框始终显示列名，选中值只影响下拉里的选中态。
     * 不传时按原逻辑显示当前选中项。
     */
    trigger_label?: string,
    /**
     * 未选中任何选项时触发框显示的提示文字。
     * 不传则显示空字符串（此时触发框是一个没有任何文字的空白框，用户无法辨认用途）。
     */
    placeholder?: string
}

// export function Select(props: SelectProps) {
//     return (
//         <div style={{
//             display: "flex",
//             alignItems: "center", // 让前置 tip 和下拉框在水平方向完美居中对齐
//             width: props.width || "100%",
//         }}>
//             {props.tip && (
//                 <p className={`input input_left`}>
//                     {props.tip}
//                 </p>
//             )}
//
//             {/* 🌟 核心：外层增加一个相对定位的容器 */}
//             <div style={{
//                 position: "relative",
//                 flex: 1,
//                 display: "flex",
//                 alignItems: "center"
//             }}>
//                 <select
//                     defaultValue={props.defaultValue}
//                     value={props.value}
//                     disabled={!!props.disabled}
//                     className={`input input--block ${props.no_border ? "input--no_border" : ""}`}
//                     onChange={(event) => props.onChange(event.target.value)}
//                     style={{
//                         // margin: 0, // 消除 input--block 默认的下边距干扰
//                         cursor: props.disabled ? "not-allowed" : "pointer"
//                     }}
//                 >
//                     {props.options.map((item, index) => {
//                         return <option key={index} value={item.value} style={{ color: item.color || '' }} >{item.title ?? item.value}</option>;
//                     })}
//                 </select>
//
//                 {/* 🌟 核心：在此处放置你的 MaterialIcon，并通过内联样式将其固定在右侧 */}
//                 <i
//                     className="material-icons"
//                     style={{
//                         position: "absolute",
//                         right: "12px",
//                         pointerEvents: "none", // 💡 穿透点击：点击图标依然能打开下拉菜单
//                         color: props.disabled ? "#9ca3af" : "#666", // 随禁用状态变灰
//                         fontSize: "18px" // 根据 UI 调整现代化的图标大小
//                     }}
//                 >
//                     expand_more {/* 或者使用 arrow_drop_down */}
//                 </i>
//             </div>
//         </div>
//     );
// }

export function Select(props: SelectProps) {
    const [open, setOpen] = useState(false);
    const triggerRef = useRef<HTMLDivElement>(null);
    const dropdownRef = useRef<HTMLDivElement>(null);

    const selected = props.options.find(o => o.value === (props.value ?? props.defaultValue));
    // 没有选中项时退化为 placeholder，避免触发框变成一个没有任何文字的空白框
    const selected_label = selected?.title ?? selected?.label ?? selected?.value ?? props.placeholder ?? "";
    const show_placeholder = !selected && !!props.placeholder;

    // 点击外部关闭：触发器与 portal 出来的下拉都算内部
    use_click_outside(open, [triggerRef, dropdownRef], () => setOpen(false));

    // 浮层定位：下方放不下自动翻到上方，左右越界平移回来，尺寸量好前保持隐藏
    const pos = use_floating({
        active: open,
        trigger_ref: triggerRef,
        floating_ref: dropdownRef,
        max_height: props.max_height,
    });

    // 下拉实际样式：位置来自通用定位，宽度跟随触发框与内容。
    // 高度由 CSS 的 max-height 决定（rem），这里只透传变量：
    //   --floating-max-height：调用方通过 <Select max_height={rem}/> 指定
    //   --floating-available：视口内剩余空间兜底
    const dropdownStyle: React.CSSProperties = {
        position: "fixed",
        top: pos.top,
        left: pos.left,
        // 不设 width（交给 CSS width:max-content 由最宽选项决定）；
        // 仅设 minWidth 保证列表不窄于触发框
        minWidth: triggerRef.current?.getBoundingClientRect().width,
        maxWidth: "calc(100vw - 1rem)",
        ...pos.css_vars,
        zIndex: 9999,
        // 尺寸量好之前先隐藏，避免先出现在错误位置再跳过去
        visibility: pos.ready ? "visible" : "hidden",
    };


    const handleOpen = () => {
        if (props.disabled) return;
        setOpen(!open); // 只负责开关，位置计算交给 use_floating
    };

    return (
        <div className={"select_wrapper" + (props.bare ? " select_wrapper--bare" : "")} style={{
            width: props.width || '100%',
            // 支持调用方通过 margin 在并排布局中拉开间隔
            margin: props.margin,
        }}>
            {props.tip && <span className="select_tip">{props.tip}</span>}
            <div className="select_container">
                <div
                    ref={triggerRef}
                    className={[
                        "input input--block",
                        (props.no_border || props.bare) ? "input--no_border" : "",
                        "select_trigger",
                        props.bare ? "select_trigger--bare" : "",
                        props.disabled ? "select_trigger--disabled" : "",
                    ].join(" ")}
                    onClick={handleOpen}
                >
                    <span className={"select_trigger__label" + (show_placeholder ? " select_trigger__label--placeholder" : "")} style={{color: show_placeholder ? undefined : (selected?.color || "inherit")}}>
                        {/* 传了 trigger_label 时触发框固定显示该文字（如表头筛选始终显示列名），否则显示选中项 */}
                        {props.trigger_label ?? selected_label}
                    </span>
                    <i className={["material-icons", "select_trigger__icon", open ? "select_trigger__icon--open" : ""].join(" ")}>
                        expand_more
                    </i>
                </div>
                {open && createPortal(
                    <div ref={dropdownRef} className="select_dropdown" data-layer="popup" style={dropdownStyle}>

                        {props.options.map((item, index) => {
                            // 与上一个选项的 group 不同时，先渲染一条分组标题（含分割线）
                            const prev = index > 0 ? props.options[index - 1] : undefined;
                            const showGroup = !!item.group && item.group !== prev?.group;
                            return (
                                <React.Fragment key={index}>
                                    {showGroup && (
                                        <div className="select_group">
                                            <span className="select_group__title">{item.group}</span>
                                        </div>
                                    )}
                                    <div
                                        className={["select_option", item.value === (props.value ?? props.defaultValue) ? "select_option--selected" : ""].join(" ")}
                                        style={{color: item.color}}
                                        onClick={() => {
                                            props.onChange(item.value);
                                            setOpen(false);
                                        }}
                                    >
                                        {item.title ?? item.label ?? item.value}
                                    </div>
                                </React.Fragment>
                            );
                        })}
                    </div>,
                    document.body
                )}
            </div>
        </div>
    );
}

/**
 * 通用「标签 + 控件」行组件。
 *
 * 横向（默认）：左侧固定宽度的 label，右侧自适应控件，用于"字段一行"的紧凑布局。
 * 纵向（vertical）：label 在上、控件在下并占满宽度，各字段之间左边缘天然对齐，
 * 适合控件本身就是块级内容（下拉、按钮组）或字段较多时逐条阅读的表单。
 * @param props
 */
export function InputRow(props: {
    label: string,
    label_width?: string,
    required?: boolean,
    input_max_width?: string,
    vertical?: boolean,
    /**
     * 把 children 区域也变成水平 flex 容器（子元素水平排列并垂直居中对齐）。
     * 用于「一行里放多个控件」的场景（如 输入框 + 单位文字 + 按钮），
     * 调用方就不必再自己套一层 div 做 flex 排列。
     */
    row?: boolean,
    children?: any
    // React 内置属性：显式声明才能让调用方直接在 <InputRow key={...}> 上使用。
    // 内联字面量类型不会自动带上 key，不写会报 TS2322。
    key?: React.Key
}) {
    const input_css: any = {flex: 1, minWidth: 0}
    if(props.input_max_width) {
        input_css['maxWidth'] = props.input_max_width;
    }
    // row 模式下 children 容器水平排列，子元素较多时换行
    if(props.row) {
        input_css['display'] = 'flex';
        input_css['alignItems'] = 'center';
        input_css['gap'] = '0.4rem';
        input_css['flexWrap'] = 'wrap';
    }
    const star = props.required && <span style={{color: 'red', marginRight: '0.15rem'}}>*</span>;

    if (props.vertical) {
        return <div style={{display: 'flex', flexDirection: 'column', gap: '0.3rem'}}>
            <label style={{whiteSpace: 'nowrap'}}>{star}{props.label}</label>
            <div style={input_css}>{props.children}</div>
        </div>
    }

    const css: any = {
        whiteSpace: 'nowrap',
        flex: '0 0 auto',
        // width: props.width || '5.5rem',
        textAlign: 'right'
    }
    if(props.label_width) {
        css['width'] = props.label_width;
    }
    return <div style={{display: 'flex', alignItems: 'center', gap: '0.4rem'}}>
        <label style={css}>{star}{props.label}</label>
        <div style={input_css}>{props.children}</div>
    </div>
}

export function InputRadio(props: {
    value: any,
    context: any,
    onchange?: (value: string) => void,
    selected?: boolean,
    name?: string
}) {
    return <label className="input_radio_row">
        <input type="radio" checked={props.selected ?? false} name={props.name ?? "common_name"} value={props.value}
               className={"input_radio"}
               onChange={() => {
                   if (props.onchange) props.onchange(props.value)
               }}/>
        {props.context}
    </label>
}

export function InputCheckbox(props: {
    key?: React.Key,
    context?: any,
    onchange?: () => void,
    selected?: boolean,
    is_disable?: boolean,
}) {
    return <label className="input_radio_row">
        <input type="checkbox" disabled={!!props.is_disable} checked={!!props.selected}
               onChange={() => {
                   if (props.onchange) {
                       props.onchange();
                   }
               }}/>
        {props.context && props.context}
    </label>
}

/**
 * 分组标题行：左侧全选 checkbox + 右侧标题。
 * 标题是独立成行的（不像 InputCheckbox 那样和同行的普通选项混在一起），
 * 所以用 h3 渲染，视觉上作为下面一组选项的标题。
 */
export function InputCheckboxTitle(props: {
    key?: React.Key,
    title: React.ReactNode,
    onchange?: () => void,
    selected?: boolean,
    is_disable?: boolean,
}) {
    return <label className="input_checkbox_title">
        <input type="checkbox" disabled={!!props.is_disable} checked={!!props.selected}
               onChange={() => {
                   if (props.onchange) {
                       props.onchange();
                   }
               }}/>
        <h3>{props.title}</h3>
    </label>
}

