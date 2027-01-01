import React, {useEffect} from 'react';

import {useLocation, useMatch, useNavigate} from "react-router-dom";
import { useAtom } from 'jotai'; 
import {$stroe} from "../../util/store";
import {fileHttp} from "../../util/config";
import {fileReq} from "../../../../common/req/file.req";
import {getByIndexs} from "../../../../common/ListUtil";
import {getRouterAfter, getRouterPath} from "../../util/WebPath";
import {getFileNameByLocation, getFilesByIndexs} from "../file/FileUtil";
import {useTranslation} from "react-i18next";
import {RCode} from "../../../../common/Result.pojo";
import {NotyFail} from "../../util/noty";
import {new_task_id} from "../file/component/FileTaskProgress";

export function FilesDelete(props) {
    const { t } = useTranslation();

    let location = useLocation();
    const navigate = useNavigate();
    const [showPrompt, setShowPrompt] = useAtom($stroe.showPrompt);
    const [selectedFileList,setSelectedFileList] = useAtom($stroe.selectedFileList);
    const [nowFileList,setNowFileList] = useAtom($stroe.nowFileList);


    function cancel(){
        setShowPrompt({
            show:false,overlay: false,type: '',data: {}
        })
    }
    async function confirm() {
        if (showPrompt.data.path) {
           const r = await fileHttp.post('delete/one', {path: showPrompt.data.path});
           if (r.code === RCode.PROTECT_FILE) {
               NotyFail(t("保护路径不能删除"));
           }
        } else {
            cancel()
            const files = getFilesByIndexs(nowFileList, selectedFileList);
            // 一次请求删多个，进度走 WS 推送
            await fileHttp.post('delete/multi', {
                files: files.map(it => getFileNameByLocation(it.name)),
                task_id: new_task_id(),
            });
        }
        setShowPrompt({
            show:false,overlay: false,type: '',data: {}
        })
        if (showPrompt.data.call) {
            showPrompt.data.call();
        } else {
            navigate(getRouterPath())
            setSelectedFileList([])
        }

    }

    return (
        <div className="card floating">
            <div className="card-content">
                <p>
                    {!showPrompt.data?.filename? t("del_f"):t(`删除`)+` ${showPrompt.data.filename} ?`}
                </p>

            </div>
            <div className="card-action">
                <button
                    className="button button--flat button--grey" onClick={cancel}
                >
                    {t("取消")}
                </button>
                <button
                    className="button button--flat button--red" onClick={confirm}
                >
                    {t("删除")}
                </button>
            </div>
        </div>
    )
}
