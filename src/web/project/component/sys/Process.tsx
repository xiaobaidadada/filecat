import React, {useEffect, useState} from 'react'
import {Blank} from "../../../meta/component/Blank";
import {Column, Dashboard, Row} from '../../../meta/component/Dashboard';
import {CardFull, TextTip} from "../../../meta/component/Card";
import {Table} from "../../../meta/component/Table";
import {CmdType, WsData} from "../../../../common/frame/WsData";
import {ws} from "../../util/ws";
import {InputText} from "../../../meta/component/Input";
import {ActionButton} from "../../../meta/component/Button";
import {HeaderPortal} from "../../../meta/component/HeaderPortal";
import {formatFileSize} from "../../../../common/ValueUtil";
import {sort} from "../../../../common/ListUtil";
import {useTranslation} from "react-i18next";
import {use_auth_check} from "../../util/store.util";
import {UserAuth} from "../../../../common/req/user.req";

let filter = ""
// 排序状态：key 为空表示不排序，asc 表示升序
let sortKey: "mem" | "cpu" | "" = "";
let sortAsc = false;
export function Process(props) {
    const { t } = useTranslation();

    const [rows, setRows] = useState([]);
    const [optRow, setOptRow] = useState([]);
    const [count, setCount] = useState(0);
    const [filterKey,setFilterKey] = useState("");
    // 触发重排的版本号，点击排序按钮时自增
    const [sortVersion, setSortVersion] = useState(0);
    // 记录原始数据，排序在本地进行，不需要等下一次推送
    const [rawRows, setRawRows] = useState<any[]>([]);

    /** 点击排序按钮：同列切换升降序，不同列切到新列并默认降序 */
    const toggleSort = (key: "mem" | "cpu") => {
        if (sortKey === key) {
            sortAsc = !sortAsc;
        } else {
            sortKey = key;
            sortAsc = false;
        }
        setSortVersion(v => v + 1);
    };

    const sortBtn = (key: "mem" | "cpu") => (
        <ActionButton icon={"sort"}
                      title={sortKey === key ? (sortAsc ? t("升序") : t("降序")) : t("sort")}
                      onClick={() => toggleSort(key)}/>
    );

    const {check_user_auth} = use_auth_check();

    const init = async () => {
        setRows([]);
        setCount(0);
        setOptRow([]);
        const data = new WsData(CmdType.process_get);
        await ws.send(data)
        ws.addMsg(CmdType.process_getting, (wsData: WsData<any>) => {
            const renders: any[] = [];
            if (filter) {
                for (const row of wsData.context) {
                    for (const col of row) {
                        if (`${col}`.includes(filter)) {
                            renders.push(row);
                            break;
                        }
                    }
                }

            } else {
                renders.push(...wsData.context);
            }
            setRawRows(renders);
            setCount(renders.length)
        })
    }
    useEffect(() => {
        setFilterKey(filter)
        init();
        // return () => {
        //     (async () => {
        //         if (ws.isAilive()) {
        //             ws.setPromise(async (resolve) => {
        //                 await ws.unConnect();
        //                 resolve();
        //             });
        //         }
        //     })();
        // }
    }, []);
    useEffect(() => {
        filter = filterKey;
    }, [filterKey]);

    // 排序 + 构建渲染行；rawRows、排序状态变化时重算
    useEffect(() => {
        const renders = rawRows.slice();
        if (sortKey) {
            // 内存是字节数，cpu 是字符串，统一转数字比较
            const colIdx = sortKey === "mem" ? 3 : 4;
            sort(renders, (v) => Number(v[colIdx]) || 0, sortAsc);
        }
        const displayRows = renders.map((row) => {
            const nextRow = row.map((cell, index2) => (
                <TextTip context={index2 === 3 ? formatFileSize(cell) : cell}/>
            ));
            nextRow.push(<ActionButton icon={"place"} title={t("选中")} onClick={() => {
                setOptRow(nextRow);
            }}/>);
            return nextRow;
        });
        setRows(displayRows);
    }, [rawRows, sortVersion]);

    const headers = [
        {title: "pid", maxWidth: "5rem"},
        {title: t("名字"), maxWidth: "9rem"},
        {title: t("创建用户"), maxWidth: "6rem"},
        {title: (<span>{t("内存")}{sortBtn("mem")}</span>), maxWidth: "5.5rem"},
        {title: (<span>cpu%{sortBtn("cpu")}</span>), maxWidth: "5.5rem"},
        {title: t("选择"), maxWidth: "4rem"},
    ];

    const close = () => {
        const obj = new WsData(CmdType.process_close);
        obj.context = {pid: optRow[0].props.context};
        setOptRow([])
        ws.send(obj);
    }
    return <div>
        <HeaderPortal position={"right"}>
                                {optRow.length > 0 && <div>
                                {optRow[1].props.context}
                            </div>}
                            {(optRow.length > 0 && check_user_auth(UserAuth.sys_process_close)) && <div>
                                <ActionButton icon={"stop"} title={t("停止")} onClick={close}/>
                            </div>}
            </HeaderPortal>
        <Dashboard>
            {rows.length === 0 && !filter ? (<Blank context={t("ld_wait")}/>) : (
                <Row>
                    <Column widthPer={80} maxWidth={"150rem"}>
                        <CardFull title={`${t('进程')} (${count})`}
                                  rightTopCom={<InputText placeholder={t("过滤")} value={filterKey} handleInputChange={(value) => {
                                      setFilterKey(value);
                                  }}/>}>
                            <Table headers={headers} rows={rows}/>
                        </CardFull>
                    </Column>
                </Row>
            )}

        </Dashboard>
    </div>


}
