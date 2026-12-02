import React, {useState} from 'react';
import {useAtom} from 'jotai';
import {$stroe} from "../../util/store";
import {InputText, Select} from "../../../meta/component/Input";
import {getRouterPath} from "../../util/WebPath";
import {useNavigate} from "react-router-dom";
import {useTranslation} from "react-i18next";
import {CardPrompt} from "../../../meta/component/Card";
import {create_file, normalize_dir} from "../../util/file_new";

export function FileNew(props) {
    const {t} = useTranslation();
    const [showPrompt, setShowPrompt] = useAtom($stroe.showPrompt);
    const [name, setName] = useState("");
    // 右键菜单进来时会带上预选格式，顶部按钮进来则为空
    const [format, setFormat] = useState<string>(showPrompt.data?.format ?? "");
    const navigate = useNavigate();

    const select_item = [
        {title: `${t("empty")}`, value: ""},
        {title: `excalidraw${t("格式")}`, value: ".draw"},
        {title: `${t("思维导图")}`, value: ".mind"},
        {title: `${t("时间线")}`, value: ".timeline"},
        {title: `workflow${t("格式")}`, value: ".act"},
        {title: `url${t("格式")}`, value: ".url"},
        {title: `Word${t("文档")}`, value: ".docx"},
        {title: `Excel${t("表格")}`, value: ".xlsx"},
        {title: `PPT${t("演示文稿")}`, value: ".pptx"},
        {title: `SQLite${t("数据库")}`, value: ".sqlite"},
    ]
    const cancel = () => {
        setShowPrompt({show: false, type: "", overlay: false, data: {}})
    }
    const dirnew = async () => {
        if (!name) {
            cancel()
            return;
        }
        const ok = await create_file(normalize_dir(showPrompt.data.dir), name, format);
        if (ok) {
            cancel();
            if (showPrompt.data.call) {
                showPrompt.data.call();
            } else {
                navigate(getRouterPath());
            }
        }
    }

    return (<CardPrompt title={t("创建文件")} cancel={cancel} confirm={dirnew} cancel_t={t("取消")}
                        confirm_t={t("创建")}
                        context={[
                            <div className="card-content">
                                <InputText placeholderOut={t("输入文件名")} value={name}
                                           handleInputChange={(value) => setName(value)}/>
                                <Select value={format} onChange={(value: string) => {
                                    setFormat(value);
                                }} options={select_item}/>
                            </div>]}
                        confirm_enter={dirnew}
    />)
}
