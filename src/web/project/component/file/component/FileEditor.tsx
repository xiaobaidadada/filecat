import React, {ReactNode, useEffect, useRef, useState} from 'react';
import {ActionButton} from "../../../../meta/component/Button";
import Header from "../../../../meta/component/Header";
// import AceEditor from "react-ace";
import { useAtom } from 'jotai'; 
import {$stroe} from "../../../util/store";
import {useLocation, useNavigate} from "react-router-dom";
import {editor_data} from "../../../util/store.util";
import {NotySuccess} from "../../../util/noty";
import Ace from "./Ace";
import {AceFontSize} from "./AceFontSize";
import {getRouterAfter, getRouterPath} from "../../../util/WebPath";
import {ableExtBeautify} from "../../../../../common/FileMenuType";
import {use_file_capabilities} from "../FileUtil";
import {use_editor_auto_save} from "../../../util/editor_auto_save";
import {EditorAutoSaveEnum} from "../../../../../common/req/user.req";

// const Ace = React.lazy(() => import("./Ace"));


export default function FileEditor() {
    const [editorSetting, setEditorSetting] = useAtom($stroe.editorSetting)
    const [have_update,set_have_update] = useState(false);
    // 自动保存读最新 dirty 状态用的 ref
    const have_update_ref = useRef(have_update);
    have_update_ref.current = have_update;
    const [shellShow,setShellShow] = useAtom($stroe.fileShellShow);
    const [file_shell_hidden,set_file_shell_hidden] = useAtom($stroe.file_shell_hidden);
    /** 终端能力统一判断：网盘挂载没有 shell，内网穿透挂载需开转发 */
    const file_cap = use_file_capabilities();

    function shellClick() {
        if (!shellShow.show) {
            setShellShow({
                show: true,
                path: getRouterAfter('file',getRouterPath())
            })
        } else {
            set_file_shell_hidden(!file_shell_hidden);
        }
    }
    function handleEditorChange() {
        if (!have_update) {
            set_have_update(true);
        }
    }
    function cancel () {
        editor_data.set_value_temp('')
        setEditorSetting({open: false,model:'',fileName:'',save:null})
        editorSetting?.close?.()
    }
    async function save() {
        if (editorSetting.save && have_update) {
            await editorSetting.save(editor_data.get_editor_value() );
            editor_data.set_value_temp('');
            // NotySucess("保存成功")
            set_have_update(false);
            // navigate(location.pathname);
        }
    }
    function formatCode (){
        editor_data.get_editor()?.['formatCode']()
    }
    const handleKeyDown = (event) => {
        // macOS 使用 Command(metaKey)+S，Windows 使用 Ctrl+S，两者都兼容
        if ((event.ctrlKey || event.metaKey) && event.key === 's') {
            event.preventDefault();
            if (editorSetting.save && have_update) {
                save();
            }
        }
    };
    useEffect(() => {
        return () => {
            set_have_update(false);
        }
    }, [editorSetting]);
    useEffect(() => {
        document.addEventListener('keydown', handleKeyDown);

        return () => {
            document.removeEventListener('keydown', handleKeyDown);
        };
    }, [have_update,editorSetting]);
    // 编辑器自动保存（个人设置里可配置开关/间隔/编辑器范围）
    use_editor_auto_save(EditorAutoSaveEnum.ace, () => !!editorSetting.save && have_update_ref.current, () => save(),editorSetting.not_auto_save);

    return editorSetting.open && (<div id="editor-container">
        <Header ignore_tags={true} left_children={[
            <ActionButton key={1} title={"取消"} icon={"close"} onClick={cancel}/>,
            <div key={2}>{editorSetting.fileName}</div>
        ]}>
            {editorSetting.menu_list && editorSetting.menu_list}
            <AceFontSize/>
            { (editorSetting.can_format || ableExtBeautify(editorSetting.fileName)) && <ActionButton title={"格式化"} icon={"data_object"} onClick={formatCode}/> }
            {editorSetting.opt_shell && file_cap.can_terminal && <ActionButton icon={"terminal"} title={"shell"} onClick={shellClick}/>}
            {have_update && <ActionButton title={"保存"} icon={"save"} onClick={save}/>}
            <title >{editorSetting.fileName}</title>
        </Header>
        <Ace name={editorSetting.fileName} model={editorSetting.model} on_change={handleEditorChange} />
    </div>)
}
