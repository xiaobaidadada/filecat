import React, {useRef, useImperativeHandle, forwardRef, useState} from 'react';
import {useTranslation} from "react-i18next";
import {Icon, ActionButton, ButtonLittle} from "../../../../meta/component/Button";
import MdWysiwygEditor, {MdWysiwygHandle} from "../../file/component/md_editor/MdWysiwygEditor";
import {useAtom} from "jotai";
import {$stroe} from "../../../util/store";
import {debounce} from "../../../../../common/fun.util";
import {use_drag_resize} from "../../../util/useDragResize";
import {sanitize_pasted_files} from "./attachmentUtils";

/**
 * 待发送附件条（文件标签展示）
 */
export function AttachmentStrip({
                                    pendingAttachments,
                                    onRemove,
                                    on_preview,
                                }: {
    pendingAttachments: File[];
    onRemove: (index: number) => void;
    on_preview: (index: number) => void;
}) {
    // 图片附件生成预览地址，依赖列表变化时撤销旧的 object URL
    const preview_urls = React.useMemo(() => {
        return pendingAttachments.map(file => file.type.startsWith('image/') ? URL.createObjectURL(file) : '');
    }, [pendingAttachments]);
    React.useEffect(() => {
        return () => {
            preview_urls.forEach(url => {
                if (url) URL.revokeObjectURL(url);
            });
        };
    }, [preview_urls]);

    if (pendingAttachments.length === 0) return null;
    return (
        <div className="chat-attachment-strip">
            {pendingAttachments.map((file, index) => (
                <div key={`${file.name}_${index}`} className="chat-attachment-chip"
                     onClick={() => on_preview(index)}>
                    <div className="chat-attachment-chip__preview">
                        {preview_urls[index] ? (
                            <img className="chat-attachment-chip__thumb" src={preview_urls[index]} alt={file.name}/>
                        ) : (
                            <Icon icon={'attach_file'}/>
                        )}
                    </div>
                    <div className="chat-attachment-chip__footer">
                        <span title={file.name}>{file.name}</span>
                        <button type="button" onClick={(e) => { e.stopPropagation(); onRemove(index); }}>
                            <Icon icon={'close'}/>
                        </button>
                    </div>
                </div>
            ))}
        </div>
    );
}

export interface ChatInputHandle {
    getValue(): string;
    setValue(val: string): void;
    clear(): void;
}

/**
 * 聊天输入区域，顶部有拖动条可调整高度
 */
const ChatInput = forwardRef<ChatInputHandle, {
    onSend: () => void;
    sending: boolean;
    /** 已发出暂停请求、但后端还在把当前这批工具跑完 */
    pausing?: boolean;
    onAbort: () => void;
    pendingAttachments: File[];
    onRemoveAttachment: (index: number) => void;
    on_preview_attachment: (index: number) => void;
    onOpenFilePicker: () => void;
    onAddFiles: (files: FileList | File[]) => void;
    onDrop: (e: React.DragEvent<HTMLDivElement>) => void;
    onDragOver: (e: React.DragEvent<HTMLDivElement>) => void;
    fileInputRef: React.RefObject<HTMLInputElement>;
    /** 只读：查看全部会话时禁止发送（输入框置灰、按钮禁用） */
    readonly?: boolean;
}>(({ onSend, sending, pausing = false, onAbort, pendingAttachments, onRemoveAttachment, on_preview_attachment, onOpenFilePicker, onAddFiles, onDrop, onDragOver, fileInputRef, readonly = false }, ref) => {
    const {t} = useTranslation();
    const mdRef = useRef<MdWysiwygHandle | null>(null);
    const areaRef = useRef<HTMLDivElement>(null);
    const [is_empty, set_is_empty] = useState(true);
    const [inputHeight, setInputHeight] = useAtom($stroe.ai_chat_input_height);

    useImperativeHandle(ref, () => ({
        getValue: () => mdRef.current?.get_markdown() ?? '',
        setValue: (val: string) => mdRef.current?.set_markdown(val),
        clear: () => mdRef.current?.set_markdown(''),
    }));

    // 输入框最小高度（em，约两行）；无最大值
    const MIN_INPUT_HEIGHT = 2;

    // 取当前 em 对应的像素值（与 heightStyle 的 em 单位保持一致，自适应字号）
    const get_em_px = () => {
        const el = areaRef.current;
        if (!el) return 16;
        return parseFloat(getComputedStyle(el).fontSize) || 16;
    };

    // 通用拖拽调高（垂直方向，绑 window，保持原有行为）
    const {dragging: isDragging, on_pointer_down, on_pointer_up} = use_drag_resize({
        direction: "vertical",
        // 起始高度直接取当前 em 数值（heightStyle 就是按它渲染的，二者一致）
        get_start_size: () => inputHeight,
        // 鼠标位移（px）换算成 em：1em = 当前字号像素
        px_to_unit: (delta_px) => delta_px / get_em_px(),
        min: MIN_INPUT_HEIGHT,
        on_change: (size) => setInputHeight(size),
    });

    // 最小高度 = 拖拽设定的高度；内容变多时自动撑高，到上限后内部滚动
    const MAX_INPUT_HEIGHT = 20;
    const heightStyle = { minHeight: `${inputHeight}em`, maxHeight: `${MAX_INPUT_HEIGHT}em` };

    return (
        <div
            ref={areaRef}
            className={`chat-input-area${readonly ? ' readonly' : ''}`}
            onDrop={readonly ? undefined : onDrop}
            onDragOver={readonly ? undefined : onDragOver}
        >
            {/* 顶部拖动条（只读时不显示） */}
            {!readonly && (
                <div
                    className={`chat-input-resize-handle${isDragging ? ' dragging' : ''}`}
                    onPointerDown={on_pointer_down}
                />
            )}
            <input
                ref={fileInputRef}
                type="file"
                multiple
                style={{display: "none"}}
                onChange={(e) => {
                    if (e.target.files?.length) {
                        onAddFiles(e.target.files);
                        e.currentTarget.value = "";
                    }
                }}
            />
            <div className="chat-input-card">
                <AttachmentStrip
                    pendingAttachments={pendingAttachments}
                    onRemove={onRemoveAttachment}
                    on_preview={on_preview_attachment}
                />
                <div
                    className="chat-input"
                    style={heightStyle}
                    data-empty={is_empty ? 'true' : 'false'}
                    data-placeholder={t('chat_input_placeholder')}
                    onMouseDown={(e) => {
                        // 点在输入框的 padding 等非编辑区时不让焦点丢失，转交给编辑器
                        const el = e.target as HTMLElement;
                        if (el.closest(".ProseMirror")) {
                            return;
                        }
                        e.preventDefault();
                        mdRef.current?.focus();
                    }}
                    onPaste={(e) => {
                        // 截图粘贴时浏览器把图片放在 files 或 items 里，两种都要兼容：
                        // Chrome/Safari 直接给 files，部分应用只给 items（需要 getAsFile 取出）
                        const from_files: File[] = Array.from(e.clipboardData?.files ?? []);
                        const from_items: File[] = Array.from(e.clipboardData?.items ?? [])
                            .filter((item: DataTransferItem) => item.kind === "file")
                            .map((item: DataTransferItem) => item.getAsFile())
                            .filter((f): f is File => !!f);
                        const files = from_files.length > 0 ? from_files : from_items;
                        if (files.length > 0) {
                            e.preventDefault();
                            onAddFiles(sanitize_pasted_files(files));
                        }
                    }}
                >
                    <MdWysiwygEditor
                        ref={mdRef}
                        value=""
                        editable={!readonly}
                        on_change={(markdown) => set_is_empty(markdown.trim() === '')}
                        on_enter={() => {
                            if (readonly) {
                                return false;
                            }
                            onSend();
                            return true;
                        }}
                    />
                </div>
                <div className="chat-input-actions">
                    <div className="chat-input-actions__left" />
                    <div className="chat-input-actions__right">
                        {!readonly && <ActionButton title={t("添加文件")} icon={"attach_file"} onClick={onOpenFilePicker}/>}
                        {/* 发送中 → 暂停按钮；暂停中 → 黄色等待按钮；空闲 → 发送按钮；只读 → 禁用发送 */}
                        {readonly ? (
                            <button className="little-button button" disabled={true}>{t("发送")}</button>
                        ) : pausing ? (
                            // 暂停已请求，但后端在等当前这批工具跑完；此时点它没有意义，置为不可点
                            <ButtonLittle color={"var( --icon-yellow)"} text={t("暂停中")} clickFun={() => {}} />
                        ) : sending ? (
                            <ButtonLittle color={"var( --icon-red)"} text={t("暂停")} clickFun={onAbort} />
                        ) : (
                            <ButtonLittle  text={t("发送")} clickFun={onSend} />
                        )}
                    </div>
                </div>
            </div>
            {/* 拖动时全屏遮罩，防止鼠标跑出元素丢失事件 */}
            {isDragging && <div className="chat-input-overlay" onPointerUp={on_pointer_up} />}
        </div>
    );
});

export default ChatInput;
