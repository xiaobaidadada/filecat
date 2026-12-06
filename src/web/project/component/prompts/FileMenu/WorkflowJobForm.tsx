import React, {useState} from "react";
import {useTranslation} from "react-i18next";
import {InputRow, InputText, Select} from "../../../../meta/component/Input";
import {CronInput} from "../../setting/CronInput";
import {NotyFail, NotySuccess} from "../../../util/noty";
import {settingHttp} from "../../../util/config";
import {RCode} from "../../../../../common/Result.pojo";

/*
 * 添加 Workflow Job 的表单内容。
 * 字段值放在组件 state 里，CronInput/Select 这类受控组件才有正确回显；
 * 提交函数通过 submit_ref 交给弹窗底部按钮调用，弹窗按钮无需感知表单细节。
 */
export function WorkflowJobForm(props: {
    wf_path: string,
    default_note: string,
    user_id: string,
    submit_ref: React.MutableRefObject<() => any>
}) {
    const {t} = useTranslation();
    const [cron_str, set_cron_str] = useState("");
    const [open, set_open] = useState(false);
    const [sys_power_on, set_sys_power_on] = useState(false);
    const [user_id, set_user_id] = useState(props.user_id);
    const [note, set_note] = useState(props.default_note);

    const select_list = [{label: t("是"), value: true}, {label: t("否"), value: false}];

    // 每次渲染都刷新引用，保证底部按钮拿到的是最新 state
    props.submit_ref.current = async () => {
        // 开启的任务必须给 cron，否则后端校验不过、也无法执行
        if (open && !cron_str) {
            NotyFail(t("cron表达式") + " " + t("不能为空"));
            return false;
        }
        const rsq = await settingHttp.post("workflow_setting_add", {
            file_path: props.wf_path,
            cron_str: cron_str || undefined,
            open,
            sys_power_on,
            user_id,
            note
        });
        if (rsq.code === RCode.Success) {
            NotySuccess(t("添加成功"));
            return true;
        }
        NotyFail(t("添加失败"));
        return false;
    };

    return (
        <>
            <InputRow label={t("cron表达式")} label_width="6rem">
                <CronInput value={cron_str} onChange={set_cron_str}/>
            </InputRow>
            <InputRow label={t("是否开启")} label_width="6rem">
                <Select value={open} options={select_list} onChange={set_open}/>
            </InputRow>
            <InputRow label={t("系统启动执行")} label_width="6rem">
                <Select value={sys_power_on} options={select_list} onChange={set_sys_power_on}/>
            </InputRow>
            <InputRow label={t("用户id")} label_width="6rem">
                <InputText value={user_id} handleInputChange={set_user_id}/>
            </InputRow>
            <InputRow label={t("备注")} label_width="6rem">
                <InputText value={note} handleInputChange={set_note}/>
            </InputRow>
        </>
    );
}
