import React, {useMemo, useState} from 'react';
import {useTranslation} from "react-i18next";
import {conflict_item, conflict_resolve} from "../../../../common/req/file.req";
import {formatFileSize} from "../../../../common/ValueUtil";
import {ButtonIconText} from "../../../meta/component/Button";

/**
 * 冲突处理弹窗内容，照 filebrowser 的 ResolveConflict.vue。
 *
 * 两种模式：
 *  - 快速：四个按钮一键决定全部文件（覆盖全部 / 重命名全部 / 跳过全部 / 智能）
 *  - 逐文件：每个文件单独勾选源和目标，实时显示会得到什么结果
 *
 * 勾选语义跟 filebrowser 完全一致：
 *   只勾源      -> Override 覆盖目标
 *   只勾目标    -> Skip 跳过
 *   源和目标都勾 -> Rename 保留两份
 *   都不勾      -> Skip
 */
export function ConflictPrompt(props: {
    conflict: conflict_item[];
    /** 策略变化回调，父层持有真实数据 */
    on_change: (items: conflict_item[]) => void;
}) {
    const {t} = useTranslation();
    const [personalized, set_personalized] = useState(false);
    // 自己维护一份，父层不必为了刷新弹窗而重新渲染（confirm / prompt_card 都是静态快照）
    const [items, set_items] = useState<conflict_item[]>(props.conflict);

    const change = (next: conflict_item[]) => {
        set_items(next);
        props.on_change(next);
    };

    const origin_all_checked = useMemo(() => items.every(it => get_checked(it).includes("origin")), [items]);
    const dest_all_checked = useMemo(() => items.every(it => get_checked(it).includes("dest")), [items]);

    /** 把策略还原成「勾了哪几个」，用来渲染复选框 */
    function get_checked(it: conflict_item): string[] {
        if (it.resolve === conflict_resolve.overwrite) return ["origin"];
        if (it.resolve === conflict_resolve.rename) return ["origin", "dest"];
        return ["dest"];
    }

    /** 勾选结果反推策略 */
    function to_resolve(checked: string[]): conflict_resolve {
        if (checked.length === 2) return conflict_resolve.rename;
        if (checked.length === 1 && checked[0] === "origin") return conflict_resolve.overwrite;
        return conflict_resolve.skip;
    }

    function toggle_one(key: string, side: "origin" | "dest") {
        change(items.map(it => {
            if (it.key !== key) return it;
            const now = get_checked(it);
            const next = now.includes(side) ? now.filter(c => c !== side) : [...now, side];
            return {...it, resolve: to_resolve(next)};
        }));
    }

    /** 一次勾满/取消所有文件的某一侧 */
    function toggle_all(side: "origin" | "dest", checked: boolean) {
        change(items.map(it => {
            const now = get_checked(it);
            const next = checked
                ? (now.includes(side) ? now : [...now, side])
                : now.filter(c => c !== side);
            return {...it, resolve: to_resolve(next)};
        }));
    }

    function resolve_all(resolve: conflict_resolve) {
        change(items.map(it => ({...it, resolve})));
        set_personalized(true);
    }

    /** 智能：源比目标大就覆盖，否则跳过（跟 filebrowser 的 isSmallerOnServer 一致） */
    function resume() {
        change(items.map(it => ({
            ...it,
            resolve: (it.origin_size ?? 0) > it.dest_size ? conflict_resolve.overwrite : conflict_resolve.skip,
        })));
        set_personalized(true);
    }

    function human_time(ms?: number) {
        if (!ms) return t("未知时间");
        return new Date(ms).toLocaleString();
    }

    function human_size(size?: number) {
        if (size === undefined) return t("未知大小");
        return formatFileSize(size);
    }

    function result_tag(it: conflict_item) {
        if (it.resolve === conflict_resolve.rename) {
            return <span className="conflict-tag conflict-tag--rename">{t("重命名")}</span>;
        }
        if (it.resolve === conflict_resolve.overwrite) {
            return <span className="conflict-tag conflict-tag--override">{t("覆盖")}</span>;
        }
        return <span className="conflict-tag conflict-tag--skip">{t("跳过")}</span>;
    }

    if (!personalized) {
        return (<div className="conflict-body">
            <p className="conflict-desc">{t("冲突文件数", {n: items.length})}</p>
            <div className="conflict-actions">
                <ButtonIconText icon={"done_all"} text={t("全部覆盖")}
                                clickFun={() => resolve_all(conflict_resolve.overwrite)}/>
                <ButtonIconText icon={"folder_copy"} text={t("全部重命名")}
                                clickFun={() => resolve_all(conflict_resolve.rename)}/>
                <ButtonIconText icon={"undo"} text={t("全部跳过")}
                                clickFun={() => resolve_all(conflict_resolve.skip)}/>
                <ButtonIconText icon={"replay"} text={t("智能续传")} clickFun={resume}/>
                <ButtonIconText icon={"checklist"} text={t("逐个决定")} clickFun={() => set_personalized(true)}/>
            </div>
        </div>);
    }
    return (<div className="conflict-body">
        <div className="conflict-head">
            <label className="conflict-head__col">
                <input type="checkbox" checked={origin_all_checked}
                       onChange={e => toggle_all("origin", e.target.checked)}/>
                {t("源文件")}
            </label>
            <label className="conflict-head__col">
                <input type="checkbox" checked={dest_all_checked}
                       onChange={e => toggle_all("dest", e.target.checked)}/>
                {t("目标文件")}
            </label>
        </div>
        <div className="conflict-list">
            {items.map(it => {
                const checked = get_checked(it);
                return (<div key={it.key} className="conflict-row">
                    <div className="conflict-row__name">
                        <span className="conflict-row__filename" title={it.name}>{it.name}</span>
                        {result_tag(it)}
                    </div>
                    <div className="conflict-row__side">
                        <input type="checkbox" checked={checked.includes("origin")}
                               onChange={() => toggle_one(it.key, "origin")}/>
                        <div>
                            <p className="conflict-row__value">{human_time(it.origin_mtime)}</p>
                            <p className="conflict-row__value">{human_size(it.origin_size)}</p>
                        </div>
                    </div>
                    <div className="conflict-row__side">
                        <input type="checkbox" checked={checked.includes("dest")}
                               onChange={() => toggle_one(it.key, "dest")}/>
                        <div>
                            <p className="conflict-row__value">{human_time(it.dest_mtime)}</p>
                            <p className="conflict-row__value">{human_size(it.dest_size)}</p>
                        </div>
                    </div>
                </div>);
            })}
        </div>
    </div>);
}
