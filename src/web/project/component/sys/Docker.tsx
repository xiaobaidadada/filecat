import React, {useEffect, useRef, useState} from 'react'
import {Blank} from "../../../meta/component/Blank";
import {Column, Dashboard, Row, } from '../../../meta/component/Dashboard';
import {Card, CardFull, TextTip} from "../../../meta/component/Card";
import {Table} from "../../../meta/component/Table";
import {CmdType, WsData} from "../../../../common/frame/WsData";
import {ws} from "../../util/ws";
import {staticSysPojo, SysPojo} from "../../../../common/req/sys.pojo";
import {InputCheckbox, InputRadio, InputText} from "../../../meta/component/Input";
import {ActionButton, Button, ButtonLittleStatus, ButtonText} from "../../../meta/component/Button";
import {HeaderPortal} from "../../../meta/component/HeaderPortal";
import {DockerShell} from "../shell/DockerShell";
import { useAtom } from 'jotai';
import {$stroe} from "../../util/store";
import {PromptEnum} from "../prompts/Prompt";
import {useTranslation} from "react-i18next";
import {sysHttp, userHttp} from "../../util/config";
import {RCode} from "../../../../common/Result.pojo";
import {NotyFail, NotySuccess, NotyWaring} from "../../util/noty";
import {UserAuth, UserData} from "../../../../common/req/user.req";
import {use_auth_check} from "../../util/store.util";
import {useNavigate} from "react-router-dom";
import {routerConfig} from "../../../../common/RouterConfig";
import {SysEnum} from "../../../../common/req/user.req";

let filter = ""

let images_rows_p = [];
let all_selected = false;

export function Docker(props) {
    const { t } = useTranslation();
    const navigate = useNavigate();
    const [user_base_info] = useAtom($stroe.user_base_info);
    const [images_selected,set_images_selected] = useState({});
    const [rows, setRows] = useState([]);
    const [rows_images, set_rows_images] = useState([]);
    const {check_user_auth} = use_auth_check();

    const [shellShow, setShellShow] = useAtom($stroe.dockerShellShow);
    const [showPrompt, setShowPrompt] = useAtom($stroe.showPrompt);
    const [show_confirm, set_show_confirm] = useAtom($stroe.confirm);
    const [filterKey,setFilterKey] = useState(filter);
    const [headers, setHeaders] = useState([
        {title: "id", maxWidth: "5rem"},
        {title: t("名字"), maxWidth: "6rem"},
        {title: t("镜像"), maxWidth: "7rem"},
        {title: t("命令"), maxWidth: "7rem"},
        {title: t("状态"), maxWidth: "6rem"},
        {title: t("内存"), maxWidth: "5rem"},
        {title: "cpu%", maxWidth: "4.5rem"},
        {title: t("选择"), maxWidth: "4rem"},
    ]);


    const [optRow, setOptRow] = useState([]);
    const [images_filterkey, set_images_filterkey] = useState(undefined);
    const [show_iamges,set_show_iamges] = useState(false);


    // 镜像选项函数
    const select = (name)=>{
        // state中必须要保存的是新的对象才会触发一些事件否则也是无用的，不能让set等于 images_selected
        const set = {};
        Object.assign(set, images_selected);
        if (set[name]) {
            delete set[name];
        } else {
            set[name] = 1;
        }
        set_images_selected(set);
    }
    // useState 内部的函数不能访问其它state
    const headers_images = [
        {title: "id", maxWidth: "5rem"},
        {title: t("name"), maxWidth: "7rem"},
        {title: t("create时间"), maxWidth: "7rem"},
        {title: t("大小"), maxWidth: "5rem"},
        {title: <span>选中<ActionButton icon={"check_box"} title={"全选"} onClick={() => {
            all_selected = !all_selected;
            const set = {}
            for (let i = 0; i < rows_images.length; i++) {
                if (all_selected) {
                    set[rows_images[i][0].props.context] = 1;
                } else {
                    break;
                }
            }
            set_images_selected(set);
        }}/></span>, maxWidth: "6rem"},
    ];

    // 统一把后端推送的容器数组转成表格行
    const build_rows = (context: any[]) => {
        const renders: any[] = [];
        if (filter) {
            for (const row of context) {
                for (const col of row) {
                    if (`${col}`.includes(filter)) {
                        renders.push(row);
                        break;
                    }
                }
            }
        } else {
            renders.push(...context);
        }
        return renders.map((row) => {
            const nextRow = row.map((cell) => (<TextTip context={cell}/>));
            nextRow.push((<ActionButton icon={"place"} title={"选中"} onClick={() => {
                setOptRow(nextRow);
            }}/>));
            return nextRow;
        });
    }

    // 推送处理器放在 ref 里，保证 addMsg / off_message 拿到同一个函数引用
    const handler_ref = useRef<(wsData: WsData<SysPojo>) => void>(() => {});

    const init = async () => {
        setRows([]);
        setOptRow([]);
        // 先移除旧处理器，避免路由来回切换时重复注册导致重复 setRows
        ws.off_message(`message_${CmdType.docker_getting}`, handler_ref.current);
        const handler = (wsData: WsData<SysPojo>) => {
            setRows(build_rows(wsData.context ?? []));
        };
        handler_ref.current = handler;
        ws.addMsg(CmdType.docker_getting, handler);
        const data = new WsData(CmdType.docker_get);
        await ws.send(data);
    }
    useEffect(() => {
        setFilterKey(filter);
        init();
        return () => {
            (async () => {
                // 卸载时移除推送处理器，否则下次进入页面会叠加多个处理器
                ws.off_message(`message_${CmdType.docker_getting}`, handler_ref.current);
                setShellShow({show: false, type: "", dockerId: ''})
                // if (ws.isAilive()) {
                //     ws.setPromise(async (resolve) => {
                //         await ws.unConnect();
                //         resolve();
                //     });
                //
                // }
            })();
        }
    }, []);
    useEffect(() => {
        filter = filterKey;
    }, [filterKey]);
    const closeGet = () => {
        const data2 = new WsData(shellShow.type === "logs" ? CmdType.docker_shell_logs_cancel : CmdType.docker_shell_exec_cancel);
        data2.context = ""
        ws.send(data2);
    }
    const logs = () => {
        if (shellShow.show) {
            setShellShow({show: false, type: "", dockerId: ''})
            closeGet()
        } else {
            setShellShow({show: true, dockerId: optRow[0].props.context, type: "logs"});
        }
    }
    const exec = () => {
        if (shellShow.show) {
            setShellShow({show: false, type: "", dockerId: ''})
            closeGet()
        } else {
            setShellShow({show: true, dockerId: optRow[0].props.context, type: "exec"});
        }
    }
    const dswitch = (type) => {
        const obj = new WsData(CmdType.docker_switch);
        obj.context = {
            type: type,
            dockerId: optRow[0].props.context,
        };
        setOptRow([])
        ws.send(obj);
    }
    const del = ()=> {
        setShowPrompt({show:true,overlay:true,type:PromptEnum.DockerDel,data:{dockerId: optRow[0].props.context,name: optRow[1].props.context,}})
    }
    // 搜索镜像
    const search_image = ()=>{
        const left_rows = [];
        if (!images_filterkey) {
            set_rows_images(images_rows_p);
            return;
        }
        for (const list of rows_images) {
            if(list[0].props.context.includes(images_filterkey) || list[1].props.context.includes(images_filterkey)) {
                left_rows.push(list);
            }
        }
        set_rows_images(left_rows);
    }
    // 加载镜像
    const  load_images = async ()=> {
        const rsq = await sysHttp.get("docker/images");
        if (rsq.code === RCode.Success) {
            const data :any[] = rsq.data ??[];
            const list:any[][] = [];
            for (let i=0; i<data.length; i++) {
                const  value = data[i];
                const row = [<TextTip context={value[0]}/>,<TextTip context={value[1]}/>,value[2],value[3],""];
                list.push(row);
            }
            images_rows_p = list;
            set_rows_images(list);
        }
    }
    // 删除容器
    const delete_image = async ()=>{
        set_show_confirm({
            open: true,
            title: t("doc_icf"),
            // sub_title: ``,
            handle: async () => {
                const keys = Object.keys(images_selected);
                const checkRsq = await sysHttp.post("docker/check/delete",{ids:keys});
                if (checkRsq.code === RCode.Success ) {
                    if (checkRsq.data.length === 0) {
                        const rsq = await sysHttp.post("docker/delete",{ids:keys});
                        if (rsq.code === RCode.Success) {
                            NotySuccess(t("删除完成"));
                            load_images();
                            set_show_confirm({open:false,handle:null});
                        }
                    } else {
                        NotyWaring(`有镜像正在运行${JSON.stringify(checkRsq.data)}`)
                    }
                }
            }
        })


    }
    // 更新容器
    const updat_list = async ()=>{
        const data = new WsData(CmdType.docker_get);
        await ws.send(data)
    }
    return <div>
        <HeaderPortal>
                                <ButtonLittleStatus defaultStatus={false} text={t("doc_img")} clickFun={(v) => {
                            set_show_iamges(v);
                            if (v) {
                                // ws.unConnect();
                                load_images();
                                setOptRow([]);
                            } else {
                                init();
                                set_rows_images([]);
                                set_images_selected({});
                            }
                        }}/>
            </HeaderPortal>
            <HeaderPortal position={"right"}>
                                {/* Docker daemon 配置修改依赖 /etc/docker/daemon.json 与 systemctl restart，仅 Linux 可用 */}
                            {user_base_info.sys === SysEnum.linux && <ActionButton icon={"settings"} title={t("doc_cfg")} onClick={() => navigate(routerConfig.docker_setting_page)} />}
                            {Object.keys(images_selected).length >0  && <ActionButton icon={"delete"} title={t("删除镜像")} onClick={delete_image}/>}
                            {optRow.length > 0 && <div>
                                {optRow[1].props.context}
                            </div>}
                            {optRow.length > 0 && <div>
                                {check_user_auth(UserAuth.docker_container_update) && <ActionButton  icon={"delete"} title={t("删除容器")} onClick={del}/>}
                
                                <ActionButton icon={"print"} title={t("打印日志")} onClick={logs}/>
                                {check_user_auth(UserAuth.docker_container_update) && <ActionButton icon={"personal_video"} title={t("执行命令")} onClick={exec}/>}
                                {(check_user_auth(UserAuth.docker_container_update) && optRow[4].props.context.includes("Up") ) && <ActionButton icon={"stop"} title={t("停止")} onClick={() => dswitch("stop")}/>}
                                {(check_user_auth(UserAuth.docker_container_update) && !optRow[4].props.context.includes("Up") ) &&  <ActionButton icon={"play_arrow"} title={t("开启")} onClick={() => {
                                    dswitch("start")
                                }}
                                />}
                
                            </div>}
                            {(rows.length !== 0 || filterKey) && !show_iamges && (
                                <ActionButton icon={"refresh"} title={t("列表更新")} onClick={updat_list}/>
                            )}
            </HeaderPortal>
        <Dashboard>
            {show_iamges &&
                <Row>
                    <Column widthPer={80} maxWidth={"20rem"}>
                        <CardFull title={`${t('镜像')} (${rows_images.length})`}
                                  rightTopCom={<InputText placeholder={t('过滤镜像')} value={images_filterkey}
                                                          handleInputChange={(value) => {
                                                           set_images_filterkey(value);
                                                       }} handlerEnter={search_image}/>}>
                            <Table headers={headers_images} rows={rows_images.map((value, index) => {
                                value[4] =
                                    <InputCheckbox  context={t("")} selected={images_selected[value[0].props.context]}
                                                   onchange={() => {
                                                       select(value[0].props.context)
                                                   }}/>; // 只有这样才会生效，如果在前面的http请求函数后是不会生效的，因为任何state修改过后，整个组件的所有元素都会被重新渲染，而在前面函数中填充的组件不在这个显示的组件(指的是这个组件返回的jfx html组件代码)运行内，就不会再次渲染了
                                return value;
                            })}/>
                        </CardFull>
                    </Column>
                </Row>
            }
            {rows.length === 0 && !filterKey && !show_iamges && <Blank context={t("dc_nne")}/>}
            {(rows.length !== 0 || filterKey) && !show_iamges && (
                <Row>
                    <Column widthPer={80}>
                        <CardFull title={`${t("容器")} (${rows.length})`}
                                  rightTopCom={<InputText placeholder={t("过滤")} value={filterKey}
                                                          handleInputChange={(value) => {
                                                           setFilterKey(value)
                                                       }}/>}>
                            <Table headers={headers} rows={rows}/>
                        </CardFull>
                    </Column>
                </Row>
            )}

        </Dashboard>
        <DockerShell/>
    </div>


}
