import React, {useEffect, useState} from "react";

/**
 * 数字输入组件：左右两侧是 -/+ 按钮，中间是数字输入框
 */
export function NumberInput(props: {
    value: number,
    onChange: (value: number) => void,
    min?: number,
    max?: number,
    step?: number,
    disabled?: boolean,
    width?: string,
    placeholder?: string,
}) {
    const step = props.step ?? 1;
    // 输入中的原始文本，允许暂时为空（否则退格删不干净）
    const [text, set_text] = useState(String(props.value ?? ""));
    useEffect(() => {
        set_text(String(props.value ?? ""));
    }, [props.value]);

    const clamp = (v: number) => {
        let n = v;
        if (props.min !== undefined && n < props.min) n = props.min;
        if (props.max !== undefined && n > props.max) n = props.max;
        return n;
    };

    const update = (v: number) => {
        props.onChange(clamp(v));
    };

    const on_input = (event: React.ChangeEvent<HTMLInputElement>) => {
        const raw = event.target.value;
        set_text(raw);
        if (raw === "") return;
        const n = parseInt(raw, 10);
        if (isNaN(n)) return;
        update(n);
    };

    const on_blur = () => {
        if (text === "") {
            update(props.min !== undefined ? props.min : 0);
            return;
        }
        // 归一到合法值（比如输入超范围或非数字）
        set_text(String(clamp(parseInt(text, 10))));
    };

    return (
        <div className="number-input" style={{width: props.width}}>
            <InputStepButton
                icon="remove"
                disabled={props.disabled}
                onClick={() => update(props.value - step)}
            />
            <input
                className="input number-input__value"
                value={text}
                disabled={props.disabled}
                placeholder={props.placeholder}
                onChange={on_input}
                onBlur={on_blur}
            />
            <InputStepButton
                icon="add"
                disabled={props.disabled}
                onClick={() => update(props.value + step)}
            />
        </div>
    );
}

function InputStepButton(props: { icon: string, disabled?: boolean, onClick: () => void }) {
    return (
        <div
            className={`number-input__btn ${props.disabled ? "number-input__btn--disabled" : ""}`}
            onClick={() => {
                if (!props.disabled) props.onClick();
            }}
        >
            <span className="material-icons">{props.icon}</span>
        </div>
    );
}
