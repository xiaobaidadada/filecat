import React, {useEffect, useState} from 'react';
import {CmdType, WsData} from "../../../../../common/frame/WsData";
import {
    file_task_progress_pojo,
    file_task_status,
    file_task_type
} from "../../../../../common/req/file.req";
import {ws} from "../../../util/ws";
import {fileHttp} from "../../../util/config";
import {ActionButton} from "../../../../meta/component/Button";
import {useTranslation} from "react-i18next";
import {formatFileSize} from "../../../../../common/ValueUtil";

/**
 * 批量文件操作（复制/移动/删除）的进度浮层。
 *
 * 样式照上传组件 FilesUpload：右下角卡片，标题显示 已完成/总数，
 * 可折叠，展开后每个任务一条进度条 + 速度。
 *
 * 进度只是 WS 旁路推送：没有 WS 的用户照样能用这些功能，只是看不到进度。
 */
export function FileTaskProgress() {
    const {t} = useTranslation();
    const [tasks, set_tasks] = useState<file_task_progress_pojo[]>([]);
    const [open, set_open] = useState(true);

    useEffect(() => {
        const handler = (wsData: WsData<file_task_progress_pojo>) => {
            const pojo = wsData.context;
            set_tasks(prev => {
                const next = prev.filter(it => it.task_id !== pojo.task_id);
                next.push(pojo);
                return next;
            });
        };
        ws.addMsg(CmdType.file_task_progress, handler);
        return () => {
            ws.removeMsg(CmdType.file_task_progress);
        };
    }, []);

    // 任务完成后挂一会让人看清结果，有失败的多留一会
    useEffect(() => {
        const done_list = tasks.filter(it => it.status !== file_task_status.running);
        if (done_list.length === 0) {
            return;
        }
        const timers = done_list.map(it => setTimeout(() => {
            set_tasks(prev => prev.filter(t => t.task_id !== it.task_id));
        }, it.failed.length > 0 ? 2000 : 1000));
        return () => timers.forEach(clearTimeout);
    }, [tasks]);

    if (tasks.length === 0) {
        return null;
    }

    function type_text(type: file_task_type) {
        if (type === file_task_type.copy) return t("复制");
        if (type === file_task_type.move) return t("剪切");
        return t("删除");
    }

    /** 取消任务只是打标记，后端在下一个文件前停下，已处理的不回滚 */
    async function cancel_task(task_id: string) {
        await fileHttp.post("task/cancel", {task_id});
    }

    return (<div className={"file-task-progress" + (open ? "" : " file-task-progress--closed")}>
        <div className="file-task-progress__head">
            <h2 className="file-task-progress__title">
                {tasks.map(it => `${it.done}/${it.total}`).join("  ")}
            </h2>
            <ActionButton icon={open ? "keyboard_arrow_down" : "keyboard_arrow_up"}
                          title={t("收起")}
                          onClick={() => set_open(!open)}/>
        </div>
        {open && (<div className="file-task-progress__body">
            {tasks.map(it => {
                const percent = it.total > 0 ? Math.round(it.done * 100 / it.total) : 0;
                const running = it.status === file_task_status.running;
                const cancelled = it.status === file_task_status.cancel;
                const has_fail = it.failed.length > 0;
                return (<div className="file-task-item" key={it.task_id}>
                    <div className="file-task-item__row">
                        <i className={"material-icons file-task-item__icon" +
                            (running ? " file-task-item__icon--running" :
                                cancelled ? " file-task-item__icon--cancel" :
                                    has_fail ? " file-task-item__icon--fail" : " file-task-item__icon--done")}>
                            {running ? "sync" : cancelled ? "cancel" : (has_fail ? "error" : "check_circle")}
                        </i>
                        <span className="file-task-item__name">
                            {type_text(it.type)}{cancelled ? ` (${t("已取消")})` : ""}
                        </span>
                        <span className="file-task-item__stat">
                            {it.done}/{it.total}
                            {it.speed > 0 ? ` ${formatFileSize(it.speed)}/s` : ""}
                        </span>
                        {running && <ActionButton icon="close"
                                                  title={t("取消")}
                                                  onClick={() => cancel_task(it.task_id)}/>}
                    </div>
                    <div className="file-task-item__bar">
                        <div className="file-task-item__bar-inner" style={{width: `${percent}%`}}/>
                    </div>
                    {it.current && <div className="file-task-item__current">{it.current}</div>}
                    {has_fail && (<div className="file-task-item__fails">
                        {it.failed.map((f, i) => (<div key={i} className="file-task-item__fail-row">
                            <span className="file-task-item__fail-name">{f.name}</span>
                            <span className="file-task-item__fail-msg">{f.error}</span>
                        </div>))}
                    </div>)}
                </div>);
            })}
        </div>)}
    </div>);
}

/** 生成一个任务 id，让前端能认出这次操作对应的进度 */
export function new_task_id() {
    return `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}
