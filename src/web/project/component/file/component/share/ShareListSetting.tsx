import React, {useEffect, useState} from "react";
import {RowColumn} from "../../../../../meta/component/Dashboard";
import {CardFull} from "../../../../../meta/component/Card";
import {ActionButton} from "../../../../../meta/component/Button";
import Switch from "../../../../../meta/component/Button";import {Table} from "../../../../../meta/component/Table";
import {InputText, Select} from "../../../../../meta/component/Input";
import {useTranslation} from "react-i18next";
import {file_share_item} from "../../../../../../common/req/file.req";
import {settingHttp} from "../../../../util/config";
import {RCode} from "../../../../../../common/Result.pojo";
import {NotySuccess} from "../../../../util/noty";
import {routerConfig} from "../../../../../../common/RouterConfig";
import {copyToClipboard} from "../../../../util/FunUtil";
import {HeaderPortal} from "../../../../../meta/component/HeaderPortal";
import {useNavigate} from "react-router-dom";
import { useAtom } from 'jotai'; 
import {$stroe} from "../../../../util/store";
import {Global} from "../../../../util/global";
import {join_url} from "../../../../../../common/StringUtil";
import {move_element} from "../../../../../../common/ListUtil";


// 分享列表设置
export default function ShareListSetting() {
    const { t, i18n } = useTranslation();
    const navigate = useNavigate();

    const headers = [
        {title: t("编号"), maxWidth: "3.5rem"},
        {title: t("路径"), maxWidth: "12rem"},
        {title: t("过期小时"), maxWidth: "5rem"},
        {title: t("token"), maxWidth: "6rem"},
        {title: t("备注"), maxWidth: "6rem"},
        {title: t("剩余时间(h)"), maxWidth: "5rem"},
        {title: t("下载次数"), maxWidth: "5rem"},
        {title: "", maxWidth: "7rem"},
    ];
    const [rows,set_rows] = useState<file_share_item>([]);
    const [show_share_info, set_show_share_info] = useState(false);
    const [prompt_card, set_prompt_card] = useAtom($stroe.prompt_card);

    const add = ()=>{
        set_rows([...rows,{note:"",path:""}]);
    }
    const get_items = async () => {
        const result = await settingHttp.get("get_share_file_list");
        if (result.code === RCode.Success) {
            const  p:file_share_item[] = result.data ?? []
            const now = Date.now();
            for (const i of p) {
                try {
                    if (i.left_hour != null && i.left_hour > 0) {
                        const pastMs = now - i.time_stamp;  // 已过去毫秒
                        const leftMs = i.left_hour * 3600000 - pastMs; // 剩余毫秒
                        i.show_left_hour = parseFloat((leftMs / 3600000).toFixed(2)); // 转回小时
                    } else {
                        i.show_left_hour = i.left_hour
                    }
                } catch(err) {
                }
            }
            set_rows(p);
        }
    }
    const get_share_file_setting = async () => {
        const result = await settingHttp.get("share_file_setting/get");
        if (result.code === RCode.Success) {
            set_show_share_info(result.data?.show_share_info === true);
        }
    }
    const save_show_share_info = async (v: boolean) => {
        set_show_share_info(v);
        const r = await settingHttp.post("share_file_setting/set", {show_share_info: v});
        if (r.code === RCode.Success) {
            NotySuccess("success")
        }
    }
    useEffect(()=>{
        get_items();
        get_share_file_setting();
    },[])
    const save = async ()=>{
        const result = await settingHttp.post("set_share_file_list", rows);
        if (result.code === RCode.Success) {
            NotySuccess(t("保存成功"))
            get_items()
        }
    }
    const del = (index)=>{
        rows.splice(index, 1);
        set_rows([...rows]);
    }
    const info_click = ()=>{
        let context = <div>
            小时设置为-1或者不设置就没有过期时间
        </div>;
        set_prompt_card({open:true,title:"信息",context_div : (
                <div >
                    {context}
                </div>
            )})
    }
    return <div className="common-box " style={{ overflowY: "auto" }}>
        <HeaderPortal position={"right"}>
                                <ActionButton icon={"arrow_back"} title={t("上一页")} onClick={()=>{
                                navigate(-1);
                            }}/>
            </HeaderPortal>
        <RowColumn  widthPer={100}  maxWidth={"60rem"}>
            <CardFull self_title={<span className={" div-row "}><h2>{t("文件分享列表")}</h2>
            <ActionButton icon={"info"} title={t("提示")} onClick={info_click}/>
            </span>}
                      rightTopCom={<div className={"div-row"}><Switch checked={show_share_info}
                                                                       title={t("显示分享信息")}
                                                                       onChange={save_show_share_info}/><ActionButton icon={"add"} title={t("添加")} onClick={add}/><ActionButton icon={"save"} title={t("保存")} onClick={save}/></div>}>
                <Table headers={headers} onRowDrag={(from, to) => {
                    set_rows(move_element(rows, from, to));
                }} rows={rows.map((item:file_share_item, index) => {
                    const new_list = [
                        <div>
                            {index}
                        </div>,
                        <InputText value={item.path} handleInputChange={(value) => {
                            item.path = value;
                        }} no_border={true}/>,
                        <InputText value={item.left_hour} handleInputChange={(value) => {
                            item.left_hour = parseFloat(value);
                            item.time_stamp = Date.now()
                        }} no_border={true}/>,
                        <InputText value={item.token} handleInputChange={(value) => {
                            item.token = value;
                        }} no_border={true}/>,
                        <InputText value={item.note} handleInputChange={(value) => {
                            item.note = value;
                        }} no_border={true}/>,
                        <p>
                            {item.show_left_hour}
                        </p>,
                        <p>
                            {item.download_num}
                        </p>,
                        <div className={"div-row"}>
                            <ActionButton icon={"delete"} title={t("删除")} onClick={() => del(index)}/>
                            {
                                item.id &&
                                <ActionButton icon={"content_copy"} title={t("复制地址")} onClick={() => {
                                    const url = join_url(`${window.location.origin}${Global.base_url}`,`${routerConfig.share}/${item.id}`)
                                    copyToClipboard(url)
                                    NotySuccess(url)
                                }}/>
                            }
                            {
                                item.id &&
                                <ActionButton icon={"open_in_new"} title={t("打开新页面")} onClick={() => {
                                    const url = join_url(`${window.location.origin}${Global.base_url}`,`${routerConfig.share}/${item.id}`)
                                    window.open(url);
                                }}/>
                            }
                        </div>
                    ];
                    return new_list;
                })}/>
            </CardFull>
        </RowColumn>
    </div>

}