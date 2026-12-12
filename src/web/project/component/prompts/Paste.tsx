import React, {useState} from 'react';
import {useAtom} from 'jotai';
import {$stroe} from "../../util/store";
import {fileHttp} from "../../util/config";
import {getRouterAfter, getRouterPath} from "../../util/WebPath";
import {useNavigate} from "react-router-dom";
import {useTranslation} from "react-i18next";
import {conflict_item, conflict_resolve} from "../../../../common/req/file.req";
import {RCode} from "../../../../common/Result.pojo";
import {new_task_id} from "../file/FileTaskProgress";
import {ConflictPrompt} from "./ConflictPrompt";
import {CardPrompt} from "../../../meta/component/Card";

export function Paste(props) {
    const {t} = useTranslation();

    const [showPrompt, setShowPrompt] = useAtom($stroe.showPrompt);
    const [copyedFileList, setCopyedFileList] = useAtom($stroe.copyedFileList);
    const [cutedFileList, setCutedFileList] = useAtom($stroe.cutedFileList);
    const navigate = useNavigate();
    // 冲突列表，null 表示还没检查过，空数组表示没有冲突
    const [conflict_list, set_conflict_list] = useState<conflict_item[] | null>(null);

    // 要粘贴的文件由后端从剪贴板取，前端只关心目标目录
    const is_cut = cutedFileList.length > 0;

    function close() {
        setShowPrompt({
            show: false, overlay: false, type: '', data: {}
        })
    }

    function cancel() {
        close();
        // 取消粘贴即放弃本次复制，清空前后端剪贴板
        setCopyedFileList([]);
        setCutedFileList([]);
        fileHttp.post('clipboard/set', {path_list: [], is_cut: false});
    }

    /** 每个文件带自己的策略发出去 */
    async function paste_per_file(result: conflict_item[]) {
        const per_file_conflict: Record<string, conflict_resolve> = {};
        for (const it of result) {
            per_file_conflict[it.key] = it.resolve;
        }
        await do_paste(per_file_conflict);
    }

    async function do_paste(per_file_conflict: Record<string, conflict_resolve>) {
        const body = {
            to: getRouterAfter('file', getRouterPath()),
            per_file_conflict,
            task_id: new_task_id(),
        };
        // 进度通过 WS 推送，这里只等 HTTP 完成
        if (is_cut) {
            await fileHttp.post('cut', body);
        } else {
            await fileHttp.post('copy', body);
        }
        // 只有真正粘贴完成才清空剪贴板，取消或切根目录不能清
        if (is_cut) {
            setCutedFileList([])
        } else {
            setCopyedFileList([])
        }
        fileHttp.post('clipboard/set', {path_list: [], is_cut: false});
        close();
        navigate(getRouterPath())
    }

    /** 先查冲突，有冲突就弹选择，没有就直接粘 */
    async function ok() {
        const rsp = await fileHttp.post('check/conflict', {
            to: getRouterAfter('file', getRouterPath()),
        });
        if (rsp.code === RCode.Success && Array.isArray(rsp.data) && rsp.data.length > 0) {
            set_conflict_list(rsp.data);
            return;
        }
        await do_paste({});
    }

    // 有冲突：显示冲突处理卡片，按钮在底部
    if (conflict_list !== null && conflict_list.length > 0) {
        return <CardPrompt title={t("解决冲突")}
                           context={<ConflictPrompt conflict={conflict_list} on_change={set_conflict_list}/>}
                           cancel={cancel} confirm={() => paste_per_file(conflict_list)}
                           cancel_t={t("取消")} confirm_t={t("确认")}/>;
    }

    return <CardPrompt title={t("粘贴")}
                       context={<p>{is_cut ? t("cut_cf") : t("cp_cf")}</p>}
                       cancel={cancel} confirm={ok}
                       cancel_t={t("取消")} confirm_t={t("确认")}/>;
}
