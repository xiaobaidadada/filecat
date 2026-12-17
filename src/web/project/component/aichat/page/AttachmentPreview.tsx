/**
 * 附件预览面板 —— 点开附件卡片后占据聊天页右半边。
 * 图片走 ExtendedImage（缩放/拖拽/旋转），文本走 Markdown 渲染。
 */
import React from "react";
import { Icon } from "../../../../meta/component/Button";
import { ExtendedImage } from "../../file/component/ExtendedImage";
import Md from "../../file/component/markdown/Md";

/** 预览用的附件数据，输入框待发送附件和消息附件都转成这个结构 */
export type attachment_preview_data = {
    name: string;
    kind: "text" | "image" | "binary";
    content: string;
};

export default function AttachmentPreview({
    attachment,
    on_close,
}: {
    attachment: attachment_preview_data;
    on_close: () => void;
}) {
    return (
        <div className="chat-attachment-preview">
            <div className="chat-attachment-preview__header">
                <Icon icon={'attach_file'}/>
                <span className="chat-attachment-preview__name" title={attachment.name}>{attachment.name}</span>
                <button className="chat-attachment-preview__close" title="关闭" onClick={on_close}>
                    <Icon icon={'close'}/>
                </button>
            </div>
            <div className="chat-attachment-preview__body">
                {attachment.kind === "image" && <ExtendedImage path={attachment.content}/>}
                {attachment.kind === "text" && (
                    <div className="chat-attachment-preview__text">
                        <Md context={attachment.content}/>
                    </div>
                )}
                {attachment.kind === "binary" && (
                    <div className="chat-attachment-preview__binary">
                        <Icon icon={'insert_drive_file'}/>
                        <span>{attachment.name}</span>
                    </div>
                )}
            </div>
        </div>
    );
}
