/**
 * ChatMessageList — 聊天消息列表组件
 * 负责渲染所有消息气泡，包括：
 * - 加载中动画气泡
 * - 普通消息气泡（委托给 renderMessageByType）
 * - 批量选择模式的 checkbox
 */
import React, { useMemo, useState } from "react";
import { Message } from "./chatTypes";
import { renderMessageByType } from "./RequestTypeRenderers";
import InteractiveCard from "../InteractiveCard";
import { format_duration_ms } from "../../../../../common/StringUtil";

interface ChatMessageListProps {
    messages: Message[];
    batchMode: boolean;
    selectedMsgIds: Set<number>;
    sending: boolean;
    chatContainerRef: React.RefObject<HTMLDivElement | null>;
    messagesEndRef: React.RefObject<HTMLDivElement | null>;
    onToggleMsgSelect: (id: number) => void;
    onDelete: (id: number) => void;
    /** 复制单条：传整条消息，由上层用统一的 message_to_text 提取（保证与气泡显示一致） */
    onCopy: (msg: Message) => void;
    /** 全部复制：当前会话的全部气泡按顺序拼接 */
    onCopyAll: () => void;
    onToggleBatchMode: () => void;
    /** 批量复制选中的气泡（按消息原始顺序） */
    onBatchCopy: () => void;
    /** 批量删除选中的气泡 */
    onBatchDelete: () => void;
    /** 顶部批量操作条是否显示（选中的都是聊天气泡、没选会话时） */
    showBatchBar: boolean;
    /** 交互卡片处理完成（回答/允许/拒绝）后回调，把该气泡转成只读 */
    on_interactive_resolved: (ask_id: string) => void;
    /** 把交互卡片的回答作为一条消息发出去，开启新一轮 */
    on_interactive_submit: (text: string) => void;
    /** 点击消息里的附件，在右侧打开预览 */
    on_attachment_click: (attachment: any) => void;
    t: (key: string) => string;
}



/**
 * 提取消息摘要：取文本第一行并截断，用于折叠状态的一行展示
 */
function messageSummary(msg: Message): string {
    const firstLine = (msg.text || '').split('\n').map(l => l.trim()).find(Boolean) || '';
    return firstLine.length > 80 ? firstLine.slice(0, 80) + '…' : firstLine;
}

const ChatMessageList: React.FC<ChatMessageListProps> = ({
    messages,
    batchMode,
    selectedMsgIds,
    sending,
    chatContainerRef,
    messagesEndRef,
    onToggleMsgSelect,
    onDelete,
    onCopy,
    onCopyAll,
    onToggleBatchMode,
    onBatchCopy,
    onBatchDelete,
    showBatchBar,
    on_interactive_resolved,
    on_interactive_submit,
    on_attachment_click,
    t,
}) => {
    // 记录当前处于折叠状态的消息 id 集合
    const [collapsedIds, setCollapsedIds] = useState<Set<number>>(new Set());

    // 可折叠的消息（排除加载中的气泡）
    const collapsibleIds = useMemo(
        () => messages.filter(m => !m.is_loading).map(m => m.id),
        [messages]
    );

    // 切换单条消息的折叠/展开
    const toggleCollapse = (id: number) => {
        setCollapsedIds(prev => {
            const next = new Set(prev);
            next.has(id) ? next.delete(id) : next.add(id);
            return next;
        });
    };

    // 全部折叠；若已全部折叠则全部展开
    const collapseAll = () => {
        setCollapsedIds(prev => {
            if (prev.size > 0 && collapsibleIds.every(id => prev.has(id))) {
                return new Set();
            }
            return new Set(collapsibleIds);
        });
    };

    return (
        <div className="chat-messages" ref={chatContainerRef} data-sending={sending ? "true" : "false"}>
            {/* 批量操作条：只在「选中的都是聊天气泡、没勾会话」时出现，
                避免与会话列表那套批量选择混淆 */}
            {showBatchBar && (
                <div className="chat-message-batch-bar">
                    <span className="batch-bar-count">{t("已选")} {selectedMsgIds.size}</span>
                    <button onClick={onBatchCopy}>{t("复制所选")}</button>
                    <button onClick={onBatchDelete} className="danger">{t("删除所选")}</button>
                    <button onClick={onToggleBatchMode}>{t("取消")}</button>
                </div>
            )}
            {messages.map(msg => {
                const collapsed = collapsedIds.has(msg.id);
                // 纯交互卡片（无正文）一旦处理完，整条气泡就没什么可显示的了，直接跳过
                if (msg.interactive?.resolved && !msg.text && !msg.is_loading) {
                    return null;
                }
                return (
                    <div
                        key={msg.id}
                        className={`chat-message ${msg.sender} ${batchMode ? 'batch-mode' : ''} ${msg.is_loading ? 'is-loading' : ''} ${collapsed ? 'collapsed' : ''}`}
                    >
                        {/* 批量选择模式的 checkbox */}
                        {batchMode && (
                            <input
                                type="checkbox"
                                className="chat-message-checkbox"
                                checked={selectedMsgIds.has(msg.id)}
                                onChange={() => onToggleMsgSelect(msg.id)}
                            />
                        )}

                        {/* 交互卡片：命令确认 / AI 提问，就地渲染在气泡里
                            resolved 后立即不渲染，不必等后端消息回推 */}
                        {msg.interactive && !msg.interactive.resolved ? (
                            <InteractiveCard interactive={msg.interactive} on_resolved={on_interactive_resolved}
                                             on_submit={on_interactive_submit}/>
                        ) : msg.is_loading ? (
                            <div className="ai-loading-bubble">
                                <div className="ai-loading-dots">
                                    <span className="ai-loading-dot" />
                                    <span className="ai-loading-dot" />
                                    <span className="ai-loading-dot" />
                                </div>
                                <span className="ai-loading-text">{msg.text}</span>
                            </div>
                        ) : (
                            <>
                                {/* 折叠状态：只显示一行摘要；展开状态：显示完整正文 */}
                                {collapsed ? (
                                    <div className="chat-message-summary" title={msg.text} onClick={() => toggleCollapse(msg.id)}>
                                        <span className="chat-message-summary-icon">▸</span>
                                        <span className="chat-message-summary-text">{messageSummary(msg) || t("（无内容）")}</span>
                                    </div>
                                ) : (
                                    <div className="chat-message-body">
                                        {renderMessageByType(msg, on_attachment_click)}
                                    </div>
                                )}
                                {/* 消息操作条：鼠标悬浮才显示；折叠按钮与删除/复制等在同一行，气泡再窄也不换行。
                                    批量模式下勾选交给左上/右上角的复选框，这里不再放"选择"文字按钮。 */}
                                <div className="message-actions">
                                    <button onClick={() => onDelete(msg.id)}>{t("删除")}</button>
                                    <button onClick={() => onCopy(msg)}>{t("复制")}</button>
                                    <button onClick={onCopyAll}>{t("全部复制")}</button>
                                    <button onClick={onToggleBatchMode}>{t("多选")}</button>
                                </div>

                                {/* 消息底部操作条：折叠/全部折叠 + 本轮耗时，鼠标悬浮才显示 */}
                                <div className="message-collapse-bar">
                                    <button onClick={() => toggleCollapse(msg.id)}>
                                        {t(collapsed ? "展开" : "折叠")}
                                    </button>
                                    <button onClick={collapseAll}>{t("全部折叠")}</button>
                                    {/* 本轮回复耗时：仅 bot 消息且有耗时数据时显示 */}
                                    {msg.sender === 'bot' && msg.elapsed_ms != null && (
                                        <span className="message-elapsed">{format_duration_ms(msg.elapsed_ms)}</span>
                                    )}
                                </div>
                            </>
                        )}
                    </div>
                );
            })}
            <div ref={messagesEndRef} />
        </div>
    );
};

export default ChatMessageList;
