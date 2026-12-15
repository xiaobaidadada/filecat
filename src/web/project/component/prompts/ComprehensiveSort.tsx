import React, {useState} from "react";
import {useAtom} from "jotai";
import {useNavigate} from "react-router-dom";
import {$stroe} from "../../util/store";
import {webPathJoin} from "../../../../common/ListUtil";
import {getRouterPath} from "../../util/WebPath";
import {CardPrompt} from "../../../meta/component/Card";
import {useTranslation} from "react-i18next";
import {Overlay} from "../../../meta/component/Dashboard";
import {userHttp} from "../../util/config";
import {Http_controller_router} from "../../../../common/req/http_controller_router";
import {NotySuccess} from "../../util/noty";
import {
    COMPREHENSIVE_SORT_DEFAULT,
    ComprehensiveSortKey,
    ComprehensiveSortRule
} from "../../../../common/req/user.req";
import {Table} from "../../../meta/component/Table";
import {InputCheckbox} from "../../../meta/component/Input";
import {GlobalContext} from "../../GlobalProvider";

// 每条规则的显示文案 key，供 8 种语言翻译
const RULE_LABEL: Record<ComprehensiveSortKey, string> = {
    [ComprehensiveSortKey.recent]: "综合排序-最近修改",
    [ComprehensiveSortKey.size_asc]: "综合排序-按大小顺序",
    [ComprehensiveSortKey.size_desc]: "综合排序-按大小逆序",
    [ComprehensiveSortKey.hidden]: "综合排序-隐藏文件",
    [ComprehensiveSortKey.common]: "综合排序-常见工程文件",
    [ComprehensiveSortKey.ext]: "综合排序-按后缀归组",
    [ComprehensiveSortKey.file_type]: "综合排序-按文件类型归组",
};

export function ComprehensiveSort() {
    const {t} = useTranslation();
    const navigate = useNavigate();
    const {initUserInfo, user_base_info} = React.useContext(GlobalContext);
    const [showPrompt, setShowPrompt] = useAtom($stroe.showPrompt);

    // 用用户已保存的配置初始化；没保存过则用内置默认值
    // 注意：只保留已知规则，防止旧数据里出现已删除的 key 导致渲染空白行
    const build_rules = (saved?: ComprehensiveSortRule[]): ComprehensiveSortRule[] => {
        if (!saved || !saved.length) {
            return COMPREHENSIVE_SORT_DEFAULT.map(v => ({...v}));
        }
        const list = saved.filter(v => RULE_LABEL[v.key]);
        // 新版本新增的规则若旧数据里没有，自动补到末尾，避免功能缺失
        for (const d of COMPREHENSIVE_SORT_DEFAULT) {
            if (!list.some(v => v.key === d.key)) {
                list.push({...d});
            }
        }
        return list.map(v => ({...v}));
    };

    const [rules, setRules] = useState<ComprehensiveSortRule[]>(
        () => build_rules(user_base_info?.user_data?.comprehensive_sort));

    // 直接向后端取一次最新配置覆盖本地状态。
    // context 里的 user_base_info 可能还没刷新（保存后刚 initUserInfo），
    // 靠它初始化会出现「保存成功但再打开还是旧值」。
    React.useEffect(() => {
        let alive = true;
        userHttp.get("userInfo/get").then(result => {
            if (!alive || !result) return;
            if (result.code !== 0) return;
            setRules(build_rules(result.data?.user_data?.comprehensive_sort));
        }).catch(() => {});
        return () => {
            alive = false;
        };
    }, []);

    const close = () => {
        setShowPrompt({show: false, type: "", overlay: false, data: {}});
    };

    // 拖拽调整优先级：把 from 位置的规则移动到 to 位置
    const on_row_drag = (from: number, to: number) => {
        if (from === to) return;
        setRules(prev => {
            const next = prev.slice();
            const [item] = next.splice(from, 1);
            next.splice(to, 0, item);
            return next;
        });
    };

    // 按 key 更新，避免闭包里拿到过期的 index
    const toggle = (key: ComprehensiveSortKey) => {
        setRules(prev => prev.map(v => v.key === key ? {...v, enable: !v.enable} : v));
    };

    const handleConfirm = async () => {
        await userHttp.post(Http_controller_router.user_save_private_attr, {
            
            comprehensive_sort: rules,
        });
        NotySuccess(t("保存成功"));
        await initUserInfo();
        close();
        // 重新进入当前路径，触发文件列表按新顺序重新加载
        navigate(webPathJoin(getRouterPath()));
    };

    const headers = [t("优先级"), t("规则"), t("启用")];
    const rows = rules.map((rule, index) => [
        index + 1,
        t(RULE_LABEL[rule.key]),
        <InputCheckbox
            selected={rule.enable}
            onchange={() => toggle(rule.key)}
        />,
    ]);

    return (
        <div>
            <CardPrompt
                title={t("综合排序优先级")}
                cancel={close}
                confirm={handleConfirm}
                cancel_t={t("取消")}
                confirm_t={t("确定")}
                context={
                    <Table headers={headers} rows={rows} onRowDrag={on_row_drag}/>
                }
            />
            <Overlay click={close}/>
        </div>
    );
}
