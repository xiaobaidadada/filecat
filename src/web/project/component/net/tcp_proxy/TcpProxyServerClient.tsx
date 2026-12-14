import React, {useContext, useEffect, useMemo, useRef, useState} from 'react'
import {Column, Dashboard, Row, TextLine} from "../../../../meta/component/Dashboard";
import {Card, CardFull, StatusCircle, TextTip} from "../../../../meta/component/Card";
import {ActionButton, ButtonText} from "../../../../meta/component/Button";
import {Rows, Table} from "../../../../meta/component/Table";
import {InputCheckbox, InputRadio, InputText, Select} from "../../../../meta/component/Input";
import {useTranslation} from "react-i18next";
import {cryptoHttp, settingHttp, tcpProxy, userHttp} from "../../../util/config";
import {RCode} from "../../../../../common/Result.pojo";
import {SysSoftware, TokenSettingReq} from "../../../../../common/req/setting.req";
import {GlobalContext} from "../../../GlobalProvider";
import { useAtom } from 'jotai'; 
import {$stroe} from "../../../util/store";
import {NotyFail, NotySuccess} from "../../../util/noty";
import {UserAuth, UserData} from "../../../../../common/req/user.req";
import {deleteList, move_element} from "../../../../../common/ListUtil";
import {have_empty_char, join_url} from "../../../../../common/StringUtil";
import {
    server_client_proxy, tcp_proxy_bridge_fig_item,
    tcp_proxy_sync_task_item,
    tcp_proxy_client_item,
    tcp_proxy_server_client,
    tcp_proxy_server_config
} from "../../../../../common/req/common.pojo";
import {ws} from "../../../util/ws";
import {CmdType} from "../../../../../common/frame/WsData";
import { getShortTime } from "../../../util/common_util";
import {Global} from "../../../util/global";
import {routerConfig} from "../../../../../common/RouterConfig";
import {copyToClipboard} from "../../../util/FunUtil";
import {HeaderPortal} from "../../../../meta/component/HeaderPortal";
import {use_select_config} from "../../../util/react.config";

let client_num_id_map:{[key:number]:tcp_proxy_server_client} = {}

export function TcpProxyServerClient() {
    const { t, i18n } = useTranslation();
    const {initUserInfo,reloadUserInfo} = useContext(GlobalContext);
    const [user_base_info,setUser_base_info] = useAtom($stroe.user_base_info);
    const [client_list, set_client_list] = useState([] as tcp_proxy_server_client[]);
    // 全量客户端的 id 顺序（含被过滤掉、不在表格里显示的），拖拽排序要用它做底
    const all_client_ids_ref = useRef<number[]>([]);

    /**
     * 拖动表格行调整客户端显示顺序。
     * 先本地重排让操作立刻有反馈，再存到后端，刷新后顺序才保持。
     * 不用 server_client_save 落盘，那条路径会断开并重连客户端。
     *
     * 列表可能是过滤后的子集，直接提交可见 id 会把隐藏项全挤到末尾，
     * 所以拿全量顺序做底，只交换被拖动的两项在其中的位置。
     */
    const client_row_drag = (from: number, to: number) => {
        const next = move_element(client_list, from, to);
        set_client_list(next);

        const moved = client_list[from];
        const target = client_list[to];
        if (!moved || !target) return;
        const full_ids = all_client_ids_ref.current;
        const from_at = full_ids.indexOf(moved.client_num_id);
        const to_at = full_ids.indexOf(target.client_num_id);
        if (from_at < 0 || to_at < 0) return;
        const ids = [...full_ids];
        ids.splice(from_at, 1);
        ids.splice(to_at, 0, moved.client_num_id);
        all_client_ids_ref.current = ids;
        tcpProxy.post("server_client_sort", {ids});
    };
    const [prompt_card, set_prompt_card] = useAtom($stroe.prompt_card);
    // const [is_save,set_is_is_save] = useState(false);
    const select_list = use_select_config()

    const [edit_client,set_edit_client] = useState<tcp_proxy_server_client>();
    const [client_filter_Key,set_client_filter_Key] = useState<string>(undefined)
    // 在线状态过滤：null 表示全部（'' 以外的任何值都按 truthy 判断在线）
    const [client_status_filter,set_client_status_filter] = useState<boolean | null>(null)

    const [all_client_options,set_all_client_options] = useState<{label:string,value:string}[]>([])

    const [edit_client_bridge_fig,set_edit_client_bridge_fig] = useState<tcp_proxy_bridge_fig_item[]>([])

    const headers = [
        {title: t("序号"), maxWidth: "4rem"},
        {title: t("名称"), maxWidth: "6rem"},
        {title: t("在线状态"), maxWidth: "5rem"},
        {title: t("时间"), maxWidth: "6rem"},
        {title: t("备注"), },
    ];
    const client_headers = [
        {title: t("序号"), maxWidth: "4rem"},
        {title: t("服务端口"), maxWidth: "4.5rem"},
        {title: t("转发ip"), maxWidth: "7rem"},
        {title: t("转发端口"), maxWidth: "4.5rem"},
        {title: t("开启"), maxWidth: "3.5rem"},
        {title: t("备注"), maxWidth: "5.5rem"},
    ];
    const client_bridge_headers = [
        {title: t("序号"), maxWidth: "4rem"},
        {title: t("服务端口"),},
        {title: t("fwd_nm"), maxWidth: "10rem"},
        {title: t("转发ip"),},
        {title: t("转发端口"),},
        {title: t("开启"), maxWidth: "3.5rem"},
        {title: t("备注"), },
    ];

    const getRelativeTimeText = (stamp?: number) => {
        if (stamp == null) {
            return "";
        }
        return getShortTime(stamp);
    }



    const get_server_bridge_get_one_fig = async (server_client_num_id:number) => {
        const r1 = await tcpProxy.post("server_bridge_get_one_fig",{
            server_client_num_id:server_client_num_id,
        })
        if(r1.code === RCode.Success) {
            const data_list : tcp_proxy_bridge_fig_item[]= r1.data
            for (const data of data_list) {
                data.client_name = client_num_id_map?.[data.client_num_id]?.client_name??''
            }
            set_edit_client_bridge_fig(data_list);
        }
    }

    const resolveClientOption = (value: string | number) => {
        return all_client_options.find((item) => String(item.value) === String(value));
    }

    // status_override：点击表头过滤时会「先 setState 再立即取数据」，
    // 此时闭包里的 client_status_filter 还是旧值，所以支持外部传入本次要用的过滤值
    const getItems = async (status_override?: boolean | null) => {
        const status_filter = status_override === undefined ? client_status_filter : status_override;


        const r2 = await tcpProxy.get("server_client_get")
        if(r2.code === RCode.Success) {
            const list:tcp_proxy_server_client[] = r2.data
            const new_list = []
            const options = []
            client_num_id_map = {}
            // 后端返回的就是持久化数组的顺序，先整体记下来供拖拽排序使用
            all_client_ids_ref.current = list.map(v => v.client_num_id);
            for (const item of list) {
                // 在线状态过滤：null 表示不过滤
                if (status_filter !== null && !!item.status !== status_filter) {
                    continue;
                }
                if(client_filter_Key) {
                    if(`${item.index}${item.client_name}${item.note}`.includes(client_filter_Key)) {
                        new_list.push(item)
                    }
                } else {
                    new_list.push(item)
                }
                options.push({
                    label: item.client_name,
                    value: item.client_num_id,
                })
                client_num_id_map[item.client_num_id] = item;
            }
            set_client_list(new_list);
            set_all_client_options(options)
        }



    }


    useEffect(() => {
        ws.addMsg(CmdType.tcp_forward_server_load,(d)=>{
            getItems();
        })
        getItems();
    }, []);

    const save_client_fig = async ()=>{
        const r = await tcpProxy.post("server_client_save",edit_client)
        if(r.code === RCode.Success) {
            NotySuccess(t("成功"))
        }
    }
    const server_client_del = async (client_num_id:number) => {
        const r = await tcpProxy.post("server_client_del",{client_num_id})
        if(r.code === RCode.Success) {
            NotySuccess(t("成功"))
            getItems()
        }
    }

    const bridge_add = async (item:tcp_proxy_bridge_fig_item) => {
        if(item.client_num_id == null) {
            NotyFail(t("未选择转发送 client"))
            return
        }
        const r = await tcpProxy.post("server_bridge_add_fig",item)
        if(r.code === RCode.Success) {
            NotySuccess(t("成功"))
            get_server_bridge_get_one_fig(item.server_client_num_id)

        }
    }

    const bridge_edit = async (item:tcp_proxy_bridge_fig_item) => {
        if(item.client_num_id == null) {
            NotyFail(t("未选择转发送 client"))
            return
        }
        const r = await tcpProxy.post("server_bridge_edit_fig",item)
        if(r.code === RCode.Success) {
            NotySuccess(t("成功"))
            get_server_bridge_get_one_fig(item.server_client_num_id)

        }
    }

    const bridge_del = async (id:string,server_client_num_id) => {
        const r = await tcpProxy.post("server_bridge_del_fig",{id})
        if(r.code === RCode.Success) {
            NotySuccess(t("成功"))
            get_server_bridge_get_one_fig(server_client_num_id)

        }
    }


    return (<React.Fragment>
        <HeaderPortal position={"right"}>
                                { edit_client && <span>{`${edit_client.client_name}${edit_client.note?`(${edit_client.note})`:''}`}</span>}
            </HeaderPortal>
        <Row>
        <Column widthPer={55}>
            <Dashboard>

                <CardFull self_title={<span className={" div-row "} >
                    <h2>{t("客户端列表")}</h2>
                    {/*<ActionButton icon={"info"} onClick={()=>{soft_ware_info_click()}} title={"信息"}/>*/}
                </span>}

              rightTopCom={<InputText placeholder={t("过滤")} value={client_filter_Key} handleInputChange={(value) => {
                  set_client_filter_Key(value);
              }} handlerEnter={()=>{
                  getItems()
              }}/>}
                          >
                    <Table headers={headers}
                           filter={{
                        title: t("在线状态"),
                        column: 2,
                        value: client_status_filter,
                        options: [
                            {label: t("全部"), value: null},
                            {label: t("在线"), value: true},
                            {label: t("离线"), value: false},
                        ],
                        onChange: (value) => {
                            set_client_status_filter(value)
                            // 传入本次要用的值，避免闭包里读到旧 state
                            getItems(value)
                        }
                    }} rows={client_list.map((item:tcp_proxy_server_client, index) => {
                        const new_list = [
                            <p>{index}</p>,
                            <TextTip>{item.client_name}</TextTip>,
                            <StatusCircle ok={item.status} />,
                            <TextTip>{getRelativeTimeText(item.status ? item.online_start_time : item.offline_time)}</TextTip>,
                            <TextTip>{item.note}</TextTip>,
                            <div>
                                <ActionButton icon={"edit"} title={t("编辑")} onClick={() => {
                                    set_edit_client({...item})
                                    get_server_bridge_get_one_fig(item.client_num_id)
                                }}/>
                                <ActionButton icon={"delete"} title={t("删除")} onClick={() => {
                                    set_prompt_card({
                                        open: true,
                                        title: "share file",
                                        confirm: async () => {
                                            set_prompt_card({open: false})
                                            await server_client_del(item.client_num_id)
                                        },
                                        context_div: (
                                            <div className="card-content">
                                                {t("确定删除这个吗客户端吗？")}
                                            </div>
                                        ),

                                    })
                                }}/>
                            </div>,
                        ];
                        return new_list;
                    })}
                           onRowDrag={client_row_drag}/>
                </CardFull>
            </Dashboard>

        </Column>
        <Column widthPer={50}>
            {
                (edit_client) ?
                <Dashboard>
                <Card self_title={<span
                        className={" div-row "}><h2>{`${'服务器'} ${t(`代理配置`)}`}</h2> </span>}
                          rightBottomCom={<div>
                              <ActionButton icon={"save"} title={t("保存")} onClick={save_client_fig}/>
                          </div>}>
                        <TextLine left={t('远程地址')} center={edit_client?.client_remote_address??""}/>
                        <TextLine
                            left={edit_client?.status ? t("在线时间") : t("离线时间")}
                            center={getRelativeTimeText(edit_client?.status ? edit_client?.online_start_time : edit_client?.offline_time)}
                        />
                        <InputText placeholder={"名称"} value={edit_client.client_name} handleInputChange={(d) => {
                            edit_client.client_name = d
                            set_edit_client({...edit_client})
                        }}/>

                        <form>
                            {t("fc_pxy")}:<Rows isFlex={true} columns={[
                            <InputRadio value={1} context={t("开启")} selected={edit_client.open_filecat} onchange={() => {
                                edit_client.open_filecat = !edit_client.open_filecat;
                                set_edit_client({...edit_client})
                            }}/>,
                            <InputRadio value={1} context={t("关闭")} selected={!edit_client.open_filecat} onchange={() => {
                                edit_client.open_filecat = !edit_client.open_filecat;
                                set_edit_client({...edit_client})
                            }}/>
                        ]}/>
                        </form>
                        {

                            (<React.Fragment>
                                    <form>
                                        {t("fc_pxyw")}:<Rows isFlex={true} columns={[
                                        <InputRadio value={1} context={t("开启")} selected={edit_client.filecat_use_local_page} onchange={() => {
                                            edit_client.filecat_use_local_page = !edit_client.filecat_use_local_page;
                                            set_edit_client({...edit_client})
                                        }}/>,
                                        <InputRadio value={1} context={t("关闭")} selected={!edit_client.filecat_use_local_page} onchange={() => {
                                            edit_client.filecat_use_local_page = !edit_client.filecat_use_local_page;
                                            set_edit_client({...edit_client})
                                        }}/>
                                    ]}/>
                                    </form>
                                    <InputText placeholderOut={t("fc_pxyr")} placeholder={"127.0.0.1:5567"} value={edit_client.filecat_proxy_host_port} handleInputChange={(d) => {
                                        edit_client.filecat_proxy_host_port = d
                                        set_edit_client({...edit_client})
                                    }}/>
                                    <ActionButton icon={'content_copy'} title={t('fc_pxyc')}  onClick={() => {
                                        const url = `${window.location.origin}?tcp_client_num_id=${edit_client.client_num_id}`
                                        copyToClipboard(url)
                                        NotySuccess(url)
                                    }}  />
                                    <ActionButton icon={'open_in_new'} title={t('fc_pxyo')} onClick={() => {
                                        const url = `${window.location.origin}?tcp_client_num_id=${edit_client.client_num_id}`
                                        window.open(url, '_blank')
                                    }} />
                                </React.Fragment>
                            )
                        }

                        <InputText placeholder={"备注"} value={edit_client.note} handleInputChange={(d) => {
                            edit_client.note = d
                            set_edit_client({...edit_client})
                        }}/>

                        <ActionButton icon={"add"} onClick={() => {
                            edit_client.proxy_fig_list.push({
                                open:false
                            })
                            set_edit_client({...edit_client})
                        }} title={t("添加")}/>
                        {t("代理")}
                        <Table headers={client_headers}
                               rows={edit_client.proxy_fig_list.map((item:tcp_proxy_client_item, index) => {
                            const new_list = [
                                <p>{index}</p>,
                                <InputText value={item.server_port} handleInputChange={(value) => {
                                    item.server_port = parseInt(value);
                                }} no_border={true}/>,
                                <InputText value={item.proxy_host} handleInputChange={(value) => {
                                    item.proxy_host = value;
                                }} no_border={true}/>,
                                <InputText value={item.proxy_port} handleInputChange={(value) => {
                                    item.proxy_port = parseInt(value);
                                }} no_border={true}/>,
                                <Select value={!!item.open} onChange={(value) => {
                                    item.open = value
                                    set_edit_client({...edit_client})
                                }}  options={select_list} no_border={true}/>,

                                <InputText value={item.note} handleInputChange={(value) => {
                                    item.note = value;
                                }} no_border={true}/>,
                                <div>
                                    <ActionButton icon={"delete"} title={t("删除")} onClick={() => {
                                        const new_list = []
                                        for (let i=0;i<(edit_client.proxy_fig_list.length??0);i++) {
                                            if(i!== index) {
                                                new_list.push(edit_client.proxy_fig_list[i])
                                            }
                                        }
                                        edit_client.proxy_fig_list = new_list
                                        set_edit_client({...edit_client})
                                    }}/>
                                </div>,
                            ];
                            return new_list;
                        })}/>
                    </Card>

                    <Card self_title={<span
                        className={" div-row "}><h2>{`${t('客户端')} ${t(`桥接配置`)}`}</h2>
                    <ActionButton title={"info"} icon={"info"} onClick={() => {
                        set_prompt_card({
                            open: true,
                            title: "Info",
                            confirm: async () => {
                                set_prompt_card({open: false})
                            },
                            context_div: (
                                <div className="card-content">
                                    {t("在客户端设置一个端口，访问这个端口把流量转发到另一个客户端所在网络环境内的第一个地址")}
                                </div>
                            ),

                        })
                    }} />
                    </span>}
                       >

                        <ActionButton icon={"add"} onClick={() => {
                            edit_client_bridge_fig.push({
                                open:false,server_client_num_id:edit_client.client_num_id
                            })
                            set_edit_client_bridge_fig([...edit_client_bridge_fig])
                        }} title={t("添加")}/>
                        {t("代理")}

                        <Table headers={client_bridge_headers}
                               rows={edit_client_bridge_fig.map((item:tcp_proxy_bridge_fig_item, index) => {
                            const new_list = [
                                <p>{index}</p>,

                                <InputText value={item.server_port} handleInputChange={(value) => {
                                    item.server_port = parseInt(value);
                                }} no_border={true}/>,
                                <InputText value={item.client_name} options={all_client_options} handleInputChange={(value) => {
                                    // item.server_client_name = value;
                                    // console.log(value)
                                    const selected = resolveClientOption(value);
                                    item.client_num_id = parseInt(String(selected.value));
                                    item.client_name = selected.label;
                                    set_edit_client_bridge_fig([...edit_client_bridge_fig])
                                }} no_border={true}/>,

                                <InputText value={item.client_proxy_host} handleInputChange={(value) => {
                                    item.client_proxy_host = value;
                                }} no_border={true}/>,
                                <InputText value={item.client_proxy_port} handleInputChange={(value) => {
                                    item.client_proxy_port = parseInt(value);
                                }} no_border={true}/>,
                                <Select value={!!item.open} onChange={(value) => {
                                    item.open = value
                                    set_edit_client_bridge_fig([...edit_client_bridge_fig])
                                }}  options={select_list} no_border={true}/>,
                                <InputText value={item.note} handleInputChange={(value) => {
                                    item.note = value;
                                }} no_border={true}/>,
                                <div>
                                    <ActionButton icon={"delete"} title={t("删除")} onClick={async () => {
                                        if(item.id == null) {
                                            const new_list = []
                                            for (let i=0;i<(edit_client_bridge_fig.length??0);i++) {
                                                if(i!== index) {
                                                    new_list.push(edit_client_bridge_fig[i])
                                                }
                                            }
                                            set_edit_client_bridge_fig([...new_list])
                                        } else {
                                            await bridge_del(item.id,item.server_client_num_id)
                                        }
                                    }}/>
                                    {
                                        item.id == null ?
                                            <ActionButton icon={"add"} title={t("添加")} onClick={async () => {
                                                await bridge_add(item)
                                            }}/> :
                                            <ActionButton icon={"save"} title={t("保存")} onClick={async () => {
                                                await bridge_edit(item)
                                            }}/>
                                    }
                                </div>,
                            ];
                            return new_list;
                        })}/>
                    </Card>

                </Dashboard> :

                <Dashboard>
                    {/*暂时空白显示*/}
                    </Dashboard>
            }
        </Column>
    </Row>
    </React.Fragment>)
}
