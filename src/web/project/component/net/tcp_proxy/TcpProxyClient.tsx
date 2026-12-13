import React, {useEffect, useState} from 'react'
import {tcpProxy} from "../../../util/config";
import {RCode} from "../../../../../common/Result.pojo";
import {NotyFail, NotySuccess} from "../../../util/noty";
import {Column, Row} from "../../../../meta/component/Dashboard";
import {Card, StatusCircle, TextTip} from "../../../../meta/component/Card";
import {InputRadio, InputText, Select} from "../../../../meta/component/Input";
import {ActionButton, ButtonText} from "../../../../meta/component/Button";
import {Rows, Table} from "../../../../meta/component/Table";
import {VirClientPojo} from "../../../../../common/req/net.pojo";
import {useTranslation} from "react-i18next";
import {CmdType, WsData} from "../../../../../common/frame/WsData";
import {ws} from "../../../util/ws";
import {
    tcp_proxy_bridge_fig_item, tcp_proxy_client_all_fig,
    tcp_proxy_client_fig,
    tcp_proxy_server_client, tcp_proxy_sync_task_item
} from "../../../../../common/req/common.pojo";
import {generateRandomHash} from "../../../../../common/StringUtil";
import {debounce} from "../../../../../common/fun.util";
import {use_select_config} from "../../../util/react.config";

export function TcpProxyClient(props) {
    const {t} = useTranslation();


    // const [serverIp, setServerIp] = useState("");
    // const [client_name, set_client_name] = useState("");
    // const [serverPort, setServerPort] = useState(undefined);
    // const [isOpen,setIsOpen] = useState(false);
    // // const [isUdp, setIsUdp] = useState(false);
    // const [key,setKey] = useState("");
    // const [connet_state,set_connet_state] = useState<boolean>(false);
    const [clients, set_clients] = useState<tcp_proxy_client_fig[]>([]);

    const [client_proxy_list, set_client_proxy_list] = useState<{
        client_proxy_port: number,
        client_proxy_host: string
    }[]>([]);
    const [bridge_list, set_bridge_list] = useState<tcp_proxy_bridge_fig_item[]>([]);
    const [client_sync_task_list, set_client_sync_task_list] = useState<tcp_proxy_sync_task_item[]>([]);

    // const client_headers = ["index","host","port"]
    const client_bridge_headers = [
        {title: t("序号"), maxWidth: "4rem"},
        {title: t("服务端口"), maxWidth: "6rem"},
        {title: t("转发客户端名称"), maxWidth: "10rem"},
    ];
    const client_sync_task_headers = [
        {title: t("序号"), maxWidth: "4rem"},
        {title: t("原客户端"), maxWidth: "10rem"},
        {title: t("目标客户端"), maxWidth: "10rem"},
        {title: t("待同步文件数量"), maxWidth: "8rem"},
    ];

    const all_client_headers = [
        {title: t("序号"), maxWidth: "4rem"},
        {title: t("port"), maxWidth: "5rem"},
        {title: t("host"),maxWidth: "7rem"},
        {title: t("名称"), maxWidth: "7rem"},
        {title: t("key"), maxWidth: "7rem"},
        {title: t("在线"), maxWidth: "3.5rem"},
        {title: t("开启"), maxWidth: "4.5rem"},
        {title: t("备注"), maxWidth: "7rem"},
    ];
    const select_list = use_select_config()

    const init = async () => {
        const result = await tcpProxy.get("client_get");
        if (result.code === RCode.Success) {
            const data = result.data as tcp_proxy_client_all_fig;
            set_clients(data.list)
        }

        // setServerPort(data.serverPort);
        // setServerIp(data.serverIp);
        // setKey(data.key);
        // setIsOpen(data.open);
        // set_client_name(data.client_name);
        // if(data.open) {
        //     const data1 = new WsData(CmdType.tcp_proxy_client_status);
        //     const r1 = await ws.send(data1);
        //     if(r1.code === RCode.Success)  {
        //         const state = r1.context.status;
        //         // console.log(r)
        //         set_connet_state(state);
        //
        //     }
        // }

        // const result1 = await tcpProxy.get("client_tcp_proxy_get");
        // if (result1.code === RCode.Success) {
        //     set_client_proxy_list(result1.data)
        // }

        const result2 = await tcpProxy.get("client_bridge_get_all_fig");
        if (result2.code === RCode.Success) {
            set_bridge_list(result2.data)
        }

        const result3 = await tcpProxy.get("client_sync_task_get");
        if (result3.code === RCode.Success) {
            set_client_sync_task_list(result3.data)
        }

    }

    useEffect(() => {

        init();
        ws.sendData(CmdType.tcp_proxy_client_status, {}).then(() => {
            // 服务器会频繁推送穿透客户端状态，这里用防抖(500ms)合并，
            // 避免每次推送都触发 init() 连发多个查询请求
            const handler = debounce(() => init(), 500);
            ws.addMsg(CmdType.tcp_proxy_client_status, handler)
        })

        // 组件卸载时清理该状态消息的监听器。
        // 因为该页面在 Menu 中会被反复卸载/重新挂载，若不清理，
        // ws.addMsg（EventEmitter.on，末尾追加）会累积大量监听器，
        // 导致一次状态推送触发多次 init()，进而发出成倍重复请求。
        return () => {
            ws.removeMsg(CmdType.tcp_proxy_client_status)
        }

    }, []);
    const del_client = async (index: number) => {
        const result = await tcpProxy.post("client_del", {index});
        if (result.code !== RCode.Success) {
            NotyFail(t("网络错误"))
            return;
        }
        NotySuccess(t("保存成功"))
        init()
    }
    const save = async (item: tcp_proxy_client_fig) => {
        const pojo = new tcp_proxy_client_fig();
        // pojo.is_new = item.is_new
        pojo.index = item.index

        pojo.key = item.key;
        pojo.serverIp = item.serverIp;
        pojo.serverPort = item.serverPort;
        pojo.open = item.open;
        pojo.client_name = item.client_name;
        pojo.client_num_id = item.client_num_id;
        // pojo.model = isUdp?VirServerEnum.udp:VirServerEnum.tcp;
        const result = await tcpProxy.post("client_save", pojo);
        if (result.code !== RCode.Success) {
            NotyFail(t("网络错误"))
            return;
        }
        NotySuccess(t("保存成功"))
    }


    return <div>
        <Row>

            <Column widthPer={33} maxWidth={"30rem"}>

                <Card title={""} rightBottomCom={<ButtonText text={t('保存')} clickFun={() => {
                    clients[0].index = 0
                    save(clients[0])
                }}/>} rightTopCom={<div>{t("连接状态")}<StatusCircle ok={!!clients[0]?.status}/></div>}>

                    <InputText placeholder={`${t("服务器")} ip`} value={clients[0]?.serverIp}
                               handleInputChange={(d) => {
                                   clients[0].serverIp = d
                               }}/>
                    <InputText type={"number"} placeholder={`${t("服务器")} port`} value={clients[0]?.serverPort}
                               handleInputChange={(d) => {
                                   const v = parseInt(d);
                                   if (!isNaN(v) && v >= 0 && v <= 65535) {
                                       clients[0].serverPort = v;
                                   }
                               }}/>
                    <InputText placeholder={t("名称")} value={clients[0]?.client_name} handleInputChange={(d) => {
                        clients[0].client_name = d
                    }}/>
                    <InputText type={"password"} placeholder={"key "} value={clients[0]?.key}
                               handleInputChange={(d) => {
                                   clients[0].key = d
                               }}/>
                    <form>
                        {t("状态")}
                        <Rows isFlex={true} columns={[
                            <InputRadio value={1} context={t("开启")} selected={clients[0]?.open} onchange={() => {
                                clients[0].open = !clients[0].open
                                set_clients([...clients])
                            }}/>,
                            <InputRadio value={1} context={t("关闭")} selected={!clients[0]?.open} onchange={() => {
                                clients[0].open = !clients[0].open
                                set_clients([...clients])
                            }}/>
                        ]}/>
                    </form>
                </Card>


            </Column>

            <Column widthPer={67} maxWidth={"60rem"}>
                <Card self_title={<span
                    className={" div-row "}><h2>{t(`更多服务器`)}</h2> </span>}>

                    <ActionButton icon={"add"} onClick={() => {
                        clients.push({
                            open: false,
                            is_new: true
                        })
                        set_clients([...clients])
                    }} title={t("添加")}/>
                    {t("代理")}

                    <Table headers={all_client_headers}
                           rows={clients.slice(1).map((item: tcp_proxy_client_fig, index) => {
                               const new_list = [
                                   <p>{index}</p>,
                                   <InputText type={"number"} value={item.serverPort} handleInputChange={(value) => {
                                       const v = parseInt(value);
                                       if (!isNaN(v) && v >= 0 && v <= 65535) {
                                           item.serverPort = v;
                                       }
                                   }} no_border={true}/>,
                                   <InputText value={item.serverIp} handleInputChange={(value) => {
                                       item.serverIp = value
                                   }} no_border={true}/>,
                                   <InputText value={item.client_name} handleInputChange={(value) => {
                                       item.client_name = value;
                                   }} no_border={true}/>,
                                   <InputText type={"password"} value={item.key} handleInputChange={(value) => {
                                       item.key = value;
                                   }} no_border={true}/>,
                                   <StatusCircle ok={!!item.status}/>,
                                   <Select value={!!item.open} onChange={(value) => {
                                       item.open = value
                                       set_clients([...clients])
                                   }} options={select_list} no_border={true}/>,
                                   <InputText value={item.note} handleInputChange={(value) => {
                                       item.note = value;
                                   }} no_border={true}/>,
                                   <div>
                                       <ActionButton icon={"delete"} title={t("删除")} onClick={async () => {
                                           if (item.is_new) {
                                               const new_list = []
                                               for (let i = 0; i < (clients.length ?? 0); i++) {
                                                   if (i !== index) {
                                                       new_list.push(clients[i])
                                                   }
                                               }
                                               set_clients([...new_list])
                                           } else {
                                               await del_client(index + 1)
                                               // await bridge_del(item.id,item.server_client_num_id)
                                           }
                                       }}/>
                                       {
                                           item.is_new ?
                                               <ActionButton icon={"add"} title={t("添加")} onClick={async () => {
                                                   // await bridge_add(item)
                                                   item.index = index + 1;
                                                   await save(item)
                                               }}/> :
                                               <ActionButton icon={"save"} title={t("保存")} onClick={async () => {
                                                   // await bridge_edit(item)
                                                   item.index = index + 1;
                                                   await save(item)
                                               }}/>
                                       }
                                   </div>,
                               ];
                               return new_list;
                           })}/>
                </Card>
            </Column>
        </Row>
        <Row>

            {
                !!bridge_list?.length &&
                <Column widthPer={40} maxWidth={"40rem"}>
                    <Card title={t("br_port")}>
                        <Table headers={client_bridge_headers}
                               rows={bridge_list.map((item, index) => {
                            const new_list = [
                                <p>{index}</p>,
                                <TextTip>{item.server_port}</TextTip>,
                                <TextTip>{item.client_name}</TextTip>,
                            ];
                            return new_list;
                        })}/>
                    </Card>
                </Column>
            }

            {
                !!client_sync_task_list?.length &&
                <Column widthPer={40} maxWidth={"40rem"}>
                    <Card title={t("文件同步列表")}>
                        <Table headers={client_sync_task_headers}
                               rows={client_sync_task_list.map((item, index) => {
                            const new_list = [
                                <p>{index}</p>,
                                <TextTip>{item.source_client_name}</TextTip>,
                                <TextTip>{item.target_client_name}</TextTip>,
                                <TextTip>{item.running_num}</TextTip>,
                            ];
                            return new_list;
                        })}/>
                    </Card>
                </Column>
            }
        </Row>
    </div>
}
