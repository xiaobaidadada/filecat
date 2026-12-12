import React, {useEffect, useState} from 'react'
import {Column, Dashboard, Row, ShowTextDiv, TextLine} from "../../../meta/component/Dashboard";
import {Card, CardFull, TextTip} from "../../../meta/component/Card";
import CircleChart from "../../../meta/component/CircleChart";
import {CmdType, WsData} from "../../../../common/frame/WsData";
import {ws} from "../../util/ws";
import {DiskDevicePojo, DiskFilePojo, node_memory_usage, staticSysPojo, SysPojo} from "../../../../common/req/sys.pojo";
import {sysHttp} from "../../util/config";
import {HeaderPortal} from "../../../meta/component/HeaderPortal";
import {ActionButton, ButtonLittleStatus} from "../../../meta/component/Button";
import {Table} from "../../../meta/component/Table";
import {RCode} from "../../../../common/Result.pojo";
import {useTranslation} from "react-i18next";
import { useAtom } from 'jotai'; 
import {$stroe} from "../../util/store";
import {SysSoftware} from "../../../../common/req/setting.req";
import {NotyFail} from "../../util/noty";
import {DiskCheck} from "./info/DiskCheck";
import {DiskMount} from "./info/DiskMount";
import {SysEnum} from "../../../../common/req/user.req";
import {formatFileSize, formatSpeed} from '../../../../common/ValueUtil';

let real_time_p = true;
export function Sys(props) {
    const {t} = useTranslation();

    const diskheaders = [
        {title: t("名字"), maxWidth: "7rem"},
        {title: t("厂商名称"), maxWidth: "7rem"},
        {title: t("类型"), maxWidth: "6rem"},
        {title: t("容量"), maxWidth: "6rem"},
    ];
    const filediskheaders = [
        {title: t("名字"), maxWidth: "8rem"},
        {title: t("物理硬盘"), maxWidth: "6rem"},
        {title: t("system"), maxWidth: "4rem"},
        {title: t("挂载位置"), maxWidth: "8rem"},
        {title: t("总容量"), maxWidth: "5.5rem"},
        {title: t("剩余容量"), maxWidth: "5.5rem"},
    ];
    const [userInfo, setUserInfo] = useAtom($stroe.user_base_info);

    const [memPercentage, setmemPercentage] = useState(0);
    const [memLeft, setMemLeft] = useState(0)
    const [memTotal, setMemTotal] = useState(0)
    // 磁盘 / 网络实时速率（字节/秒）
    const [diskRead, setDiskRead] = useState(0)
    const [diskWrite, setDiskWrite] = useState(0)
    const [netRx, setNetRx] = useState(0)
    const [netTx, setNetTx] = useState(0)
    const [currentLoad, setCurrentLoad] = useState(0)
    const [node_cpu_usage, setNodeCpuUsage] = useState(0)
    const [sys, setSys] = useState({} as any)
    const [base, setBase] = useState(false)
    const [disk, setDisk] = useState(false)
    const [fileDisk, setFileDisk] = useState(false)
    const [real_time, set_real_time] = useState(real_time_p);
    const [node_memory, setNodeMemory] = useState<node_memory_usage>(null)

    const [diskList, setDiskList] = useState([]);
    const [fileDiskList, setFileDiskList] = useState([]);
    const [user_base_info, setUser_base_info] = useAtom($stroe.user_base_info);
    const [disk_check, set_disk_check] = useAtom($stroe.disk);

    const  get_real_time_info = async ()=>{
        if (!real_time_p) {
            // ws.unConnect();
            // ws.sendData(CmdType.sys_cancel, {})
            return;
        }
        // 必须先注册监听再发请求，否则推送可能先于监听到达而被丢弃
        await ws.addMsg(CmdType.sys_getting, (wsData: WsData<SysPojo>) => {
            setCurrentLoad(wsData.context?.cpu_currentLoad)
            const memLeft = wsData.context?.memLeft;
            const memTotal = wsData.context?.memTotal;
            setMemLeft(memLeft);
            setMemTotal(memTotal);
            setmemPercentage(((memTotal - memLeft) / memTotal) * 100);
            setNodeMemory(wsData.context?.node_memory_usage)
            setDiskRead(wsData.context?.disk_read_sec ?? 0)
            setDiskWrite(wsData.context?.disk_write_sec ?? 0)
            setNetRx(wsData.context?.net_rx_sec ?? 0)
            setNetTx(wsData.context?.net_tx_sec ?? 0)
            setNodeCpuUsage(wsData.context?.node_cpu_usage)
        })
        await ws.send(new WsData(CmdType.sys_get));

        // ws.subscribeUnconnect(init);
    }
    const init = async () => {
        await get_real_time_info();
    }
    const getBase = async () => {
        const rsq1 = await sysHttp.get("base");

        if (rsq1.code === RCode.Success) {
            const data: staticSysPojo = rsq1.data;
            setSys(data)
        }
    }
    const getDisk = async () => {
        const rsq2 = await sysHttp.get("disk");
        if (rsq2.code === RCode.Success) {
            const data: DiskDevicePojo[] = rsq2.data;
            const list: any[][] = [];
            let have_smartmontools = true;
            if (!user_base_info.sysSoftWare || !user_base_info.sysSoftWare[SysSoftware.smartmontools] || !user_base_info.sysSoftWare[SysSoftware.smartmontools].installed) {
                have_smartmontools = false;
            }
            for (const disk of data ?? []) {
                list.push([<TextTip context={disk.name}/>, disk.typeName, disk.type, disk.total,
                    <ActionButton icon={"health_and_safety"} title={t("查看健康信息")} onClick={() => {
                        if (!have_smartmontools) {
                            NotyFail(t("没有安装smartmontools"))
                            return;
                        }
                        set_disk_check({type:"check",data:disk});
                    }}/>
                ]);
            }
            setDiskList(list);
        }
    }
    const getFileDisk = async () => {
        const rsq3 = await sysHttp.get("filedisk");
        if (rsq3.code === RCode.Success) {
            const data: DiskFilePojo[] = rsq3.data;
            const list: any[][] = [];
            for (const disk of data ?? []) {
                list.push([<TextTip context={disk.name}/>, <TextTip context={disk.device_name}/>, disk.fsType,
                    <TextTip context={disk.mount}/>, disk.total, disk.available]);
            }
            setFileDiskList(list);
        }
    }
    useEffect(() => {
        init();
        return () => {
            ws.sendData(CmdType.sys_cancel, {})
            // (async () => {
            //     if (ws.isAilive()) {
            //         ws.setPromise(async (resolve) => {
            //             await ws.unConnect();
            //             resolve();
            //         })
            //
            //     }
            // })();
        }
    }, []);
    return <div>

        <HeaderPortal position={"right"}>
                                {userInfo.sys === SysEnum.linux && (<ActionButton icon={"sd_card"} title={"硬盘挂载"} onClick={()=>{
                                set_disk_check({type:"mount"});
                            }}/>)}
                            <ButtonLittleStatus defaultStatus={false} text={t("基本信息")} clickFun={(v) => {
                                setBase(v)
                                if (v) {
                                    getBase();
                                }
                            }}/>
                            <ButtonLittleStatus defaultStatus={false} text={t("物理硬盘")} clickFun={(v) => {
                                setDisk(v);
                                if (v) {
                                    getDisk();
                                }
                            }}/>
                            <ButtonLittleStatus defaultStatus={false} text={t("文件硬盘")} clickFun={(v) => {
                                setFileDisk(v)
                                if (v) {
                                    getFileDisk();
                                }
                            }}/>
                            <ButtonLittleStatus defaultStatus={real_time} text={t("实时信息")} clickFun={(v) => {
                                set_real_time(v)
                                real_time_p = v;
                                get_real_time_info();
                            }}/>
            </HeaderPortal>
        <Dashboard>
            {real_time &&
                <Row>
                    <Column widthPer={33} maxWidth={"30rem"}>
                        <Card title={"Sys "+t("内存")}>
                            <Row>
                                <Column>
                                    <CircleChart percentage={memPercentage}/>
                                </Column>
                                <Column>
                                    <Row>
                                        <Column widthPer={100}>
                                            <div>
                                                <TextLine left={t("总容量")} center={`${memTotal}G`}/>
                                            </div>
                                        </Column>
                                        <Column widthPer={100}>
                                            <TextLine left={t("剩余")} center={`${memLeft}G`}/>
                                        </Column>
                                    </Row>
                                </Column>
                            </Row>
                        </Card>
                    </Column>
                    <Column widthPer={33} maxWidth={"30rem"}>
                        <Card title={"Sys "+"cpu"}>
                            <Row>
                                <Column>
                                    <CircleChart percentage={currentLoad}/>
                                </Column>
                                <Column>
                                    <Row>
                                        <TextLine left={t("使用率")} center={currentLoad+" %"}/>
                                    </Row>
                                </Column>
                            </Row>
                        </Card>
                    </Column>
                    <Column widthPer={33} maxWidth={"30rem"}>
                        <Card title={"FileCat"}>
                            <Row>
                                <Column>
                                    <ShowTextDiv content= {t("内存")}/>
                                    <ShowTextDiv content={ "total: "+formatFileSize(node_memory?.rss)}/>
                                    <ShowTextDiv content= {"object: "+formatFileSize(node_memory?.heapTotal)}/>
                                    <ShowTextDiv content=  {"obj-use: "+formatFileSize(node_memory?.heapUsed)}/>
                                    <ShowTextDiv content=  {"external: "+formatFileSize(node_memory?.external)}/>
                                    <ShowTextDiv content=  {"buffer: "+formatFileSize(node_memory?.arrayBuffers)}/>
                                </Column>
                                <Column>
                                    <ShowTextDiv content= {"cpu usage: "+node_cpu_usage+" %"}/>
                                </Column>
                            </Row>
                        </Card>
                    </Column>
                    <Column widthPer={33} maxWidth={"30rem"}>
                        <Card title={  `${t("网络")}/${t("磁盘")}`}>
                            <Row>
                                <Column>
                                    <ShowTextDiv content={ `${t("下行")}: `+formatSpeed(netRx)}/>
                                    <ShowTextDiv content={ `${t("上行")}: `+formatSpeed(netTx)}/>
                                </Column>
                                <Column>
                                    <ShowTextDiv content={ `${t("读取")}: `+formatSpeed(diskRead)}/>
                                    <ShowTextDiv content={ `${t("写入")}: `+formatSpeed(diskWrite)}/>
                                </Column>
                            </Row>
                        </Card>
                    </Column>

                </Row>}
            <Row>
                {base && <Column maxWidth={"30rem"}>
                    <Card title={t("基本信息")}>
                        <TextLine left={t("总内存")} right={sys.mem_total+" G"}/>
                        <TextLine left={`cpu ${t("制造商")}`} right={sys.cpu_manufacturer}/>
                        <TextLine left={`cpu ${t("品牌")}`} right={sys.cpu_brand}/>
                        <TextLine left={`cpu ${t("逻辑核心")}`} right={sys.cpu_core_num}/>
                        <TextLine left={`cpu ${t("物理核心")}`} right={sys.cpu_phy_core_num}/>
                        <TextLine left={`cpu ${t("最大")} GHz`} right={sys.cpu_speed_hz}/>
                        <TextLine left={`${t("当前系统")}:pid;ppid`} right={sys.pid_ppid}/>
                        <TextLine left={t('运行用户')} right={sys.user}/>
                    </Card>
                </Column>}
                {disk && <Column maxWidth={"50rem"}>
                    <CardFull title={t(`物理硬盘`)}>
                        <Table headers={diskheaders} rows={diskList}/>
                    </CardFull>
                </Column>}
                {fileDisk && <Column widthPer={60} maxWidth={"60rem"}>
                    <CardFull title={t(`文件硬盘`)}>
                        <Table headers={filediskheaders} rows={fileDiskList}/>
                    </CardFull>
                </Column>}
            </Row>
        </Dashboard>
        {disk_check && disk_check.type === "check" && <DiskCheck {...disk_check.data}/>}
        {disk_check && disk_check.type === "mount" && <DiskMount />}
    </div>
}
