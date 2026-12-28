import React, {useContext, useEffect, useRef, useState} from 'react'
import {Column, Dashboard, Row, RowColumn} from "../../../meta/component/Dashboard";
import {Card, CardFull, StatusCircle} from "../../../meta/component/Card";
import {ActionButton, ButtonText} from "../../../meta/component/Button";
import {Table} from "../../../meta/component/Table";
import {InputCheckbox, InputPassword, InputRow, InputText, Select} from "../../../meta/component/Input";
import {useTranslation} from "react-i18next";
import {settingHttp, userHttp} from "../../util/config";
import {RCode} from "../../../../common/Result.pojo";
import {
    dir_upload_max_num_item,
    FileQuickCmdItem,
    QuickCmdItem, sys_setting_type,
    SysSoftware,
    TokenSettingReq
} from "../../../../common/req/setting.req";
import {GlobalContext} from "../../GlobalProvider";
import {useAtom} from 'jotai';
import {$stroe} from "../../util/store";
import {NotyFail, NotySuccess} from "../../util/noty";
import {use_themes_list, using_env_prompt} from "./util";
import {EditorAutoSaveEnum, themes, UserLogin} from "../../../../common/req/user.req";
import {Http_controller_router} from "../../../../common/req/http_controller_router";
import {use_select_config} from "../../util/react.config";
import {move_element} from "../../../../common/ListUtil";
import {AUTO_SAVE_EDITORS} from "../../util/editor_auto_save";
import {DirChildrenEditor} from "../prompts/DirChildrenEditor";

export function PrivateEnv() {
    const {t, i18n} = useTranslation();
    const {initUserInfo, reloadUserInfo} = useContext(GlobalContext);
    const [rows, setRows] = useState([]);
    const [prompt_card, set_prompt_card] = useAtom($stroe.prompt_card);
    const [protection_dir_rows, set_protection_dir_rows] = useState([]);
    const [quick_cmd_rows, set_quick_cmd_rows] = useState([] as QuickCmdItem[]);
    const [file_quick_cmd_rows, set_file_quick_cmd_rows] = useState([] as FileQuickCmdItem[]);
    const [userInfo, setUserInfo] = useAtom($stroe.user_base_info);
    const select_list = use_select_config()
    const themes_list = use_themes_list()


    const headers = [t("编号"), t("路径"), t("是否默认"), t("备注"), t("sub_dir")];
    const protection_dir_headers = [t("编号"), t("路径"), t("备注")];
    const quick_cmd_headers = [t("编号"), t("命令"), t("父编号"), t("备注")];
    const file_quick_cmd_headers = [t("文件后缀"), t("命令"), t("其他参数"), t("备注")];

    const [username, setUsername] = useState("");
    const [password, setPassword] = useState("");
    const [confirm_password, set_confirm_password] = useState("");
    const [authopen, setAuthopen] = useState(false);

    const [language, set_language] = useState("");
    const [theme, set_theme] = useState<themes>("");
    const [upload_file_ignore, set_upload_file_ignore] = useState<themes>("");
    // 点击面包屑时是否进入输入框跳转目录
    const [breadcrumbs_input_jump, set_breadcrumbs_input_jump] = useState(false);

    // 编辑器自动保存：总开关 / 间隔秒数 / 勾选的编辑器列表
    const [auto_save_enable, set_auto_save_enable] = useState(false);
    const [auto_save_interval, set_auto_save_interval] = useState("");
    const [auto_save_editors, set_auto_save_editors] = useState<EditorAutoSaveEnum[]>([]);

    const getItems = async () => {
        // 文件夹根路径
        const result = await settingHttp.get("filesSetting");
        if (result.code === RCode.Success) {
            setRows(result.data.dirs);
            set_quick_cmd_rows(result.data.quick_cmd);
            set_file_quick_cmd_rows(result.data.file_quick_cmd);
        }


        // 个人保护目录
        const result3 = await settingHttp.get("protection_dir");
        if (result3.code === RCode.Success) {
            set_protection_dir_rows(result3.data ?? []);
        }


    }
    useEffect(() => {
        getItems();
        set_language(userInfo?.user_data?.language);
        set_theme(userInfo?.user_data?.theme);
        set_upload_file_ignore(userInfo?.user_data?.upload_file_ignore)
        set_breadcrumbs_input_jump(!!userInfo?.user_data?.breadcrumbs_input_jump)
        // 自动保存配置回填（user_data.editor_auto_save）
        const auto_save = userInfo?.user_data?.editor_auto_save;
        set_auto_save_enable(!!auto_save?.enable);
        set_auto_save_interval(auto_save?.interval != null ? String(auto_save.interval) : "");
        set_auto_save_editors(auto_save?.editors ?? []);
    }, []);


    // 文件目录
    const save = async () => {
        for (let i = 0; i < rows.length; i++) {
            rows[i].index = i;
        }
        const result = await settingHttp.post("filesSetting/save", {dirs: rows});
        if (result.code === RCode.Success) {
            NotySuccess(t("保存成功"))
            reloadUserInfo();
            initUserInfo()
        }
    }
    const quick_cmd_save = async () => {
        // for (let i =0; i<quick_cmd_rows.length;i++) {
        //     if(quick_cmd_rows[i].index !== undefined) {
        //         quick_cmd_rows[i].index = parseInt(quick_cmd_rows[i].index)
        //     }
        //     if(quick_cmd_rows[i].father_index !== undefined) {
        //         quick_cmd_rows[i].father_index = parseInt(quick_cmd_rows[i].father_index)
        //     }
        // }
        const result = await settingHttp.post("filesSetting/save", {quick_cmd: quick_cmd_rows});
        if (result.code === RCode.Success) {
            NotySuccess(t("保存成功"))
            // reloadUserInfo();
            initUserInfo();
        }
    }
    const file_quick_cmd_save = async () => {
        const result = await settingHttp.post("filesSetting/save", {file_quick_cmd: file_quick_cmd_rows});
        if (result.code === RCode.Success) {
            NotySuccess(t("保存成功"))
            initUserInfo();
        }
    }
    // 保护目录保存
    const protection_dir_save = async () => {
        const result = await settingHttp.post("protection_dir/save", protection_dir_rows);
        if (result.code === RCode.Success) {
            NotySuccess(t("保存成功"))
            reloadUserInfo();
        }
    }

    const add = () => {
        setRows([...rows, {note: "", default: false, path: ""}]);
    }
    const del = (index) => {
        rows.splice(index, 1);
        setRows([...rows]);
    }
    const protection_dir_add = () => {
        set_protection_dir_rows([...protection_dir_rows, {path: "", note: ""}]);
    }

    const quick_cmd_add = () => {
        set_quick_cmd_rows([...quick_cmd_rows, {cmd: "", note: ""}]);
    }
    const file_quick_cmd_add = () => {
        set_file_quick_cmd_rows([...file_quick_cmd_rows, {cmd: "", note: "", file_suffix: "", params: ""}]);
    }

    const protection_dir_del = (index) => {
        protection_dir_rows.splice(index, 1);
        set_protection_dir_rows([...protection_dir_rows]);
    }

    const quick_cmd_del = (index) => {
        quick_cmd_rows.splice(index, 1);
        set_quick_cmd_rows([...quick_cmd_rows]);
    }
    const file_quick_cmd_del = (index) => {
        file_quick_cmd_rows.splice(index, 1);
        set_file_quick_cmd_rows([...file_quick_cmd_rows]);
    }

    const onChange = (item, value, index) => {
        const list = [];
        for (let i = 0; i < rows.length; i++) {
            if (i !== index) {
                rows[i].default = false;
            } else {
                rows[i].default = value
            }
            list.push(rows[i])
        }
        // setRows([]);
        setRows(list);
    }

    // 表格行上下拖动：把源行移动到目标位置，保存时会按数组顺序重新写入 index
    const dir_row_drag = (from: number, to: number) => {
        if (from === 0 || to === 0) {
            return;
        }
        setRows(move_element(rows, from, to));
    }
    // 个人保护路径拖动
    const protection_dir_row_drag = (from: number, to: number) => {
        set_protection_dir_rows(move_element(protection_dir_rows, from, to));
    }
    // 目录快捷命令拖动
    const quick_cmd_row_drag = (from: number, to: number) => {
        set_quick_cmd_rows(move_element(quick_cmd_rows, from, to));
    }
    // 文件快捷命令拖动
    const file_quick_cmd_row_drag = (from: number, to: number) => {
        set_file_quick_cmd_rows(move_element(file_quick_cmd_rows, from, to));
    }


    // 外部软件信息解释
    const soft_ware_info_click = using_env_prompt();

    // 子目录编辑弹框：整块由 DirChildrenEditor 渲染，不走普通卡片
    const edit_children = (item) => {
        set_prompt_card({
            open: true,
            main_context_div: (<DirChildrenEditor children_list={item.children} on_cancel={() => {
                set_prompt_card({open: false});
            }} on_confirm={(list) => {
                item.children = list;
                // 触发重渲染，更新表格里显示的子目录数量
                setRows([...rows]);
                set_prompt_card({open: false});
            }}/>),
        });
    };

    const update_password = async () => {
        if (!username || !password) {
            NotyFail(t("账号密码不能为空"))
            return;
        }
        if (password !== confirm_password) {
            NotyFail(t("两次密码不一样"))
            return;
        }
        const user = new UserLogin();
        user.username = username;
        user.password = password;
        // user.confirm_password = confirm_password;
        // user.user_id = userInfo.user_data.id;
        const result = await userHttp.post("updatePassword", user);
        if (result.code === RCode.Success) {
            NotySuccess(t("修改成功"))
        }
    }

    const save_sys_env = async () => {

        const result = await settingHttp.post(Http_controller_router.setting_sys_option_status_save, {
            type: sys_setting_type.private_sys_env, value: {
                language,
                theme,
                upload_file_ignore
            }
        });
        if (result.code !== RCode.Success) {
            return;
        }
        await userHttp.post(Http_controller_router.user_save_private_attr, {
            breadcrumbs_input_jump,
        });
        NotySuccess(t("修改成功"))
        initUserInfo();
    }

    // 编辑器自动保存配置保存
    const save_editor_auto_save = async () => {
        const interval = parseInt(String(auto_save_interval), 10);
        if (isNaN(interval) || interval < 1) {
            NotyFail(t("请输入不小于 1 的整数（秒）"));
            return;
        }
        const result = await userHttp.post(Http_controller_router.user_save_private_attr, {
            
            editor_auto_save: {
                enable: auto_save_enable,
                interval,
                editors: auto_save_editors,
            },
        });
        if (result.code === RCode.Success) {
            NotySuccess(t("修改成功"));
            initUserInfo();
        }
    }

    return (<React.Fragment>
        <Row>


            <Column widthPer={33} maxWidth={"33rem"}>
                <Dashboard>
                    <Card title={t("修改密码")}
                          rightBottomCom={<ButtonText text={t('确定修改')} clickFun={update_password}/>}>
                        <InputText placeholder={t('新账号')} value={username} handleInputChange={(value) => {
                            setUsername(value)
                        }}/>
                        <InputPassword placeholder={t('新密码')} handleInputChange={(value) => {
                            setPassword(value)
                        }}/>
                        <InputPassword placeholder={t('确认密码')} handleInputChange={(value) => {
                            set_confirm_password(value)
                        }}/>
                    </Card>
                </Dashboard>

                <Dashboard>
                    <Card title={t("个性化设置")}
                          rightBottomCom={<ButtonText text={t('确定修改')} clickFun={save_sys_env}/>}>
                        {t("语言")}
                        <Select value={language} onChange={(value) => {
                            set_language(value);
                        }} options={[{title: t('跟随系统'), value: 'sys'}, {
                            title: "English",
                            value: "en"
                        }, {title: "中文", value: "zh"}, {title: "Deutsch", value: "de"}, {
                            title: "ドイツ語",
                            value: "ja"
                        }, {title: "독일어", value: "ko"}, {title: "Немецкий язык", value: "ru"}, {
                            title: "Allemand",
                            value: "fr"
                        }, {title: "Alemán", value: "es"}]}/>
                        {t("主题")}
                        <Select value={theme} onChange={(value) => {
                            set_theme(value);
                        }} options={themes_list}/>
                        <InputText value={upload_file_ignore} handleInputChange={(value) => {
                            set_upload_file_ignore(value)
                        }} placeholderOut={t("拖拽文件上传忽略列表")} placeholder={"node_modules *.js"}
                                   no_border={true}/>
                        <InputCheckbox context={t("点击面包屑输入跳转目录")}
                                       selected={breadcrumbs_input_jump}
                                       onchange={() => {
                                           set_breadcrumbs_input_jump(!breadcrumbs_input_jump);
                                       }}/>
                    </Card>
                </Dashboard>

                <Dashboard>
                    <Card title={t("编辑器自动保存")}
                          rightBottomCom={<ButtonText text={t('确定修改')} clickFun={save_editor_auto_save}/>}>
                        <InputRow label={t("开启")}>
                            <Select value={auto_save_enable} onChange={(value) => {
                                set_auto_save_enable(value);
                            }} options={select_list} no_border={true}/>
                        </InputRow>
                        <InputRow label={t("自动保存间隔(秒)")}>
                            <InputText type={"number"} value={auto_save_interval}
                                       handleInputChange={(value) => {
                                           set_auto_save_interval(value);
                                       }} placeholder={"30"} no_border={true}/>
                        </InputRow>
                        <h3>{t("编辑器")}</h3>
                        {AUTO_SAVE_EDITORS.map(it => (
                            <InputCheckbox key={it.id} context={t(it.label)}
                                           selected={auto_save_editors.includes(it.id)}
                                           onchange={() => {
                                               const checked = !auto_save_editors.includes(it.id);
                                               set_auto_save_editors(checked ?
                                                   [...auto_save_editors, it.id] :
                                                   auto_save_editors.filter(v => v !== it.id));
                                           }}/>
                        ))}
                    </Card>
                </Dashboard>

            </Column>

            <Column widthPer={65} maxWidth={"100rem"}>
                <Dashboard>
                    <CardFull
                        self_title={<span className={" div-row "}><h2>{t("文件夹路径")}</h2> <ActionButton icon={"info"}
                                                                                                           onClick={() => {
                                                                                                               soft_ware_info_click("文件夹路径")
                                                                                                           }}
                                                                                                           title={t("信息")}/></span>}
                        rightTopCom={<div><ActionButton icon={"add"} title={t("添加")} onClick={add}/><ActionButton
                            icon={"save"} title={t("保存")} onClick={save}/></div>}>
                        <Table headers={headers} rows={rows.map((item, index) => {
                            const new_list = [
                                <>{index}</>,
                                <InputText value={item.path} handleInputChange={(value) => {
                                    item.path = value;
                                }} no_border={true}/>,
                                <Select value={item.default} onChange={(value) => {
                                    onChange(item, value, index);
                                }} options={select_list} no_border={true}/>,
                                <InputText value={item.note} handleInputChange={(value) => {
                                    item.note = value;
                                }} no_border={true}/>,
                                <div className={"div-row"}>
                                    <span>{item.children?.length ?? 0}</span>
                                    {/* 系统默认那一行（index 0）是 cwd，不能配置子目录 */}
                                    {index !== 0 &&
                                        <ActionButton icon={"folder_open"} title={t("sub_dir")}
                                                      onClick={() => edit_children(item)}/>}
                                </div>,
                                <div>
                                    {index !== 0 &&
                                        <ActionButton icon={"delete"} title={t("删除")} onClick={() => del(index)}/>}
                                </div>,
                            ];
                            return new_list;
                        })}
                               onRowDrag={dir_row_drag}/>
                    </CardFull>
                    <CardFull self_title={<span className={" div-row "}><h2>{t("个人保护路径")}</h2> <ActionButton
                        icon={"info"} onClick={() => {
                        soft_ware_info_click("保护目录")
                    }} title={t("信息")}/></span>}
                              rightTopCom={<div><ActionButton icon={"add"} title={t("添加")} onClick={protection_dir_add}/><ActionButton
                                  icon={"save"} title={t("保存")} onClick={protection_dir_save}/></div>}>
                        <Table headers={protection_dir_headers} rows={protection_dir_rows.map((item, index) => {
                            const new_list = [
                                <div>{index}</div>,
                                <InputText value={item.path} handleInputChange={(value) => {
                                    item.path = value;
                                }} no_border={true}/>,
                                <InputText value={item.note} handleInputChange={(value) => {
                                    item.note = value;
                                }} no_border={true}/>,
                                <ActionButton icon={"delete"} title={t("删除")}
                                              onClick={() => protection_dir_del(index)}/>,
                            ];
                            return new_list;
                        })}
                               onRowDrag={protection_dir_row_drag}/>
                    </CardFull>
                </Dashboard>

                <Dashboard>
                    <CardFull self_title={<span className={" div-row "}><h2>{t("目录快捷命令")}</h2>
                    <ActionButton icon={"info"} onClick={() => {
                        soft_ware_info_click("目录快捷命令")
                    }}
                                  title={"info"}/></span>}
                              rightTopCom={<div><ActionButton icon={"add"} title={t("添加")} onClick={quick_cmd_add}/>
                                  <ActionButton icon={"save"} title={t("保存")} onClick={quick_cmd_save}/>
                              </div>}>
                        <Table headers={quick_cmd_headers} rows={quick_cmd_rows.map((item, index) => {
                            const new_list = [
                                <InputText value={item.index} handleInputChange={(value) => {
                                    item.index = value;
                                }} no_border={true}/>,
                                <InputText value={item.cmd} handleInputChange={(value) => {
                                    item.cmd = value;
                                }} no_border={true}/>,
                                <InputText value={item.father_index} handleInputChange={(value) => {
                                    item.father_index = value;
                                }} no_border={true}/>,
                                <InputText value={item.note} handleInputChange={(value) => {
                                    item.note = value;
                                }} no_border={true}/>,
                                <ActionButton icon={"delete"} title={t("删除")} onClick={() => quick_cmd_del(index)}/>,
                            ];
                            return new_list;
                        })} onRowDrag={quick_cmd_row_drag}/>
                    </CardFull>

                    <CardFull self_title={<span className={" div-row "}><h2>{t("文件快捷命令")}</h2>
                    <ActionButton icon={"info"} onClick={() => {
                        soft_ware_info_click("文件快捷命令")
                    }}
                                  title={"info"}/></span>}
                              rightTopCom={<div><ActionButton icon={"add"} title={t("添加")} onClick={file_quick_cmd_add}/>
                                  <ActionButton icon={"save"} title={t("保存")} onClick={file_quick_cmd_save}/>
                              </div>}>
                        <Table headers={file_quick_cmd_headers} rows={file_quick_cmd_rows.map((item, index) => {
                            const new_list = [
                                <InputText value={item.file_suffix} handleInputChange={(value) => {
                                    item.file_suffix = value;
                                }} no_border={true}/>,
                                <InputText value={item.cmd} handleInputChange={(value) => {
                                    item.cmd = value;
                                }} no_border={true}/>,
                                <InputText value={item.params} handleInputChange={(value) => {
                                    item.params = value;
                                }} no_border={true}/>,
                                <InputText value={item.note} handleInputChange={(value) => {
                                    item.note = value;
                                }} no_border={true}/>,
                                <ActionButton icon={"delete"} title={t("删除")}
                                              onClick={() => file_quick_cmd_del(index)}/>,
                            ];
                            return new_list;
                        })} onRowDrag={file_quick_cmd_row_drag}/>
                    </CardFull>
                </Dashboard>

            </Column>

        </Row></React.Fragment>)
}
