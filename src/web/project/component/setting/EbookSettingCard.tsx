import React, {useEffect, useState} from "react";
import {useTranslation} from "react-i18next";
import {useAtom} from "jotai";
import {$stroe} from "../../util/store";
import {Card} from "../../../meta/component/Card";
import {ActionButton, ButtonText} from "../../../meta/component/Button";
import {InputRadio} from "../../../meta/component/Input";
import {NumberInput} from "../../../meta/component/NumberInput";
import {Rows} from "../../../meta/component/Table";
import {settingHttp} from "../../util/config";
import {RCode} from "../../../../common/Result.pojo";
import {NotySuccess} from "../../util/noty";
import {
    EBOOK_SETTING_DEFAULT,
    ebook_progress_key_type,
    ebook_setting_pojo,
} from "../../../../common/req/common.pojo";
import {using_tip} from "../prompts/prompts.util";

/** 电子书阅读器设置 card：进度开关、最多保存数量、记录方式 */
export default function EbookSettingCard() {
    const {t} = useTranslation();
    const tip = using_tip();
    const [user_base_info, set_user_base_info] = useAtom($stroe.user_base_info);
    const [setting, set_setting] = useState<ebook_setting_pojo>({...EBOOK_SETTING_DEFAULT});

    // 设置直接从全局 userInfo 里拿，不用单独查
    useEffect(() => {
        if (user_base_info?.ebook_setting) {
            set_setting({...EBOOK_SETTING_DEFAULT, ...user_base_info.ebook_setting});
        }
    }, []);

    const save = async () => {
        const rsq = await settingHttp.post("ebook_setting/save", setting);
        if (rsq.code === RCode.Success) {
            // 同步到全局用户信息，阅读器不用刷新页面就能拿到新开关
            set_user_base_info({...user_base_info, ebook_setting: rsq.data});
            NotySuccess(t("修改成功"));
        }
    };

    return (
        <Card self_title={<span className={" div-row "}><h2>{t("电子书阅读器")}</h2>
            <ActionButton icon={"info"} title={t("信息")}
                          onClick={() => tip(t("ebook_setting_tip"))}/></span>}
              rightBottomCom={<ButtonText text={t('确定修改')} clickFun={save}/>}>
            <div className={"form_group"}>
                <div className={"form_label"}>{t("ebook_progress_open")}</div>
                <Rows isFlex={true} columns={[
                    <InputRadio name={"ebook_progress_open"} value={1} context={t("开启")}
                                selected={setting.progress_open}
                                onchange={() => set_setting({...setting, progress_open: true})}/>,
                    <InputRadio name={"ebook_progress_open"} value={0} context={t("关闭")}
                                selected={!setting.progress_open}
                                onchange={() => set_setting({...setting, progress_open: false})}/>,
                ]}/>
            </div>
            <div className={"form_group"}>
                <div className={"form_label"}>{t("ebook_max_num")}</div>
                <NumberInput value={setting.max_book_num} min={1}
                             onChange={(value) => set_setting({...setting, max_book_num: value})}/>
            </div>
            <div className={"form_group"}>
                <div className={"form_label"}>{t("ebook_key_type")}</div>
                <Rows isFlex={true} columns={[
                    <InputRadio name={"ebook_key_type"} value={ebook_progress_key_type.path}
                                context={t("ebook_key_path")}
                                selected={setting.progress_key_type === ebook_progress_key_type.path}
                                onchange={() => set_setting({
                                    ...setting,
                                    progress_key_type: ebook_progress_key_type.path
                                })}/>,
                    <InputRadio name={"ebook_key_type"} value={ebook_progress_key_type.name}
                                context={t("ebook_key_name")}
                                selected={setting.progress_key_type === ebook_progress_key_type.name}
                                onchange={() => set_setting({
                                    ...setting,
                                    progress_key_type: ebook_progress_key_type.name
                                })}/>,
                ]}/>
            </div>
        </Card>
    );
}
