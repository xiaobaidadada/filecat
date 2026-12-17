import React, {useContext} from 'react';
import {useAtom} from 'jotai';
import {useTranslation} from "react-i18next";
import {$stroe} from "../../util/store";
import {ZoomControl} from "../../../meta/component/ZoomControl";
import {GlobalContext} from "../../GlobalProvider";
import {userHttp} from "../../util/config";
import {Http_controller_router} from "../../../../common/req/http_controller_router";
import {NotySuccess} from "../../util/noty";
import {InputRadio} from "../../../meta/component/Input";
import {ai_chat_content_align} from "../../../../common/req/user.req";

/** ai 聊天记录缩放的取值范围与默认值 */
export const AI_CHAT_ZOOM_MIN = 30;
export const AI_CHAT_ZOOM_MAX = 200;
export const AI_CHAT_ZOOM_DEFAULT = 100;
/** ai 聊天内容区最大宽度（em）取值范围与默认值 */
export const AI_CHAT_CONTENT_MAX_WIDTH_MIN = 20;
export const AI_CHAT_CONTENT_MAX_WIDTH_MAX = 200;
export const AI_CHAT_CONTENT_MAX_WIDTH_DEFAULT = 48;
/** ai 聊天内容区对齐方式默认值 */
export const AI_CHAT_CONTENT_ALIGN_DEFAULT: ai_chat_content_align = "center";

/** 对齐方式单选：自身订阅 atom，选中态随点击重新渲染（prompt_card 里的静态 JSX 不会更新） */
function AiChatAlignRadio() {
    const {t} = useTranslation();
    const [ai_chat_content_align, set_ai_chat_content_align] = useAtom($stroe.ai_chat_content_align);
    return (
        <div className="ai-chat-zoom-setting__align">
            {([
                {value: "left", label: t("靠左")},
                {value: "center", label: t("居中")},
                {value: "right", label: t("靠右")},
            ] as {value: ai_chat_content_align, label: string}[]).map(item => (
                <React.Fragment key={item.value}>
                    <InputRadio name="ai_chat_content_align" value={item.value}
                                context={item.label} selected={item.value === ai_chat_content_align}
                                onchange={(value) => set_ai_chat_content_align(value as ai_chat_content_align)}/>
                </React.Fragment>
            ))}
        </div>
    );
}

/**
 * 打开 ai 聊天内容与缩放的设置弹窗。
 * 包含：字体缩放、内容区宽度百分比、内容区对齐方式。
 * 弹窗内改动即时反映到聊天区（atom 直接驱动样式），
 * 取消则回滚到打开前的值，确认才写入个人数据。
 */
export function use_ai_chat_zoom() {
    const {t} = useTranslation();
    const [, set_prompt_card] = useAtom($stroe.prompt_card);
    const [ai_chat_zoom, set_ai_chat_zoom] = useAtom($stroe.ai_chat_zoom);
    const [ai_chat_content_max_width, set_ai_chat_content_max_width] = useAtom($stroe.ai_chat_content_max_width);
    const [ai_chat_content_align, set_ai_chat_content_align] = useAtom($stroe.ai_chat_content_align);
    const {initUserInfo} = useContext(GlobalContext);

    const open = () => {
        // 打开时的值，取消时用它回滚
        const origin_zoom = ai_chat_zoom;
        const origin_width = ai_chat_content_max_width;
        const origin_align = ai_chat_content_align;
        const close = () => set_prompt_card({open: false});
        set_prompt_card({
            open: true,
            title: t("缩放调整"),
            // 这里不能传受控的 value：prompt_card 保存的是开弹窗那一刻的 element，
            // 外部值变化不会传导进来，控件会一直显示旧值
            context_div: (
                <div className="ai-chat-zoom-setting">
                    <div className="ai-chat-zoom-setting__label">{t("字体")}</div>
                    <ZoomControl defaultValue={ai_chat_zoom} onChange={set_ai_chat_zoom}
                                 min={AI_CHAT_ZOOM_MIN} max={AI_CHAT_ZOOM_MAX}/>

                    <div className="ai-chat-zoom-setting__label">{t("最大宽度")}</div>
                    <ZoomControl defaultValue={ai_chat_content_max_width} onChange={set_ai_chat_content_max_width}
                                 min={AI_CHAT_CONTENT_MAX_WIDTH_MIN} max={AI_CHAT_CONTENT_MAX_WIDTH_MAX} unit="em"/>

                    <div className="ai-chat-zoom-setting__label">{t("对齐方式")}</div>
                    <AiChatAlignRadio/>
                </div>
            ),
            cancel: () => {
                set_ai_chat_zoom(origin_zoom);
                set_ai_chat_content_max_width(origin_width);
                set_ai_chat_content_align(origin_align);
                close();
            },
            // prompt_card 保存的是开弹窗那一刻的闭包，读不到之后变化的值，
            // 因此用函数式更新取出当前值
            confirm: async () => {
                let zoom = AI_CHAT_ZOOM_DEFAULT;
                set_ai_chat_zoom(v => {
                    zoom = v < AI_CHAT_ZOOM_MIN || v > AI_CHAT_ZOOM_MAX ? AI_CHAT_ZOOM_DEFAULT : v;
                    return zoom;
                });
                let content_width = AI_CHAT_CONTENT_MAX_WIDTH_DEFAULT;
                set_ai_chat_content_max_width(v => {
                    content_width = v < AI_CHAT_CONTENT_MAX_WIDTH_MIN || v > AI_CHAT_CONTENT_MAX_WIDTH_MAX ?
                        AI_CHAT_CONTENT_MAX_WIDTH_DEFAULT : v;
                    return content_width;
                });
                let content_align = AI_CHAT_CONTENT_ALIGN_DEFAULT;
                set_ai_chat_content_align(v => {
                    content_align = v;
                    return v;
                });
                await userHttp.post(Http_controller_router.user_save_private_attr, {
                    ai_chat_zoom: zoom,
                    ai_chat_content_max_width: content_width,
                    ai_chat_content_align: content_align,
                });
                NotySuccess(t("缩放调整成功"));
                initUserInfo();
                close();
            },
        });
    };

    return {open};
}
