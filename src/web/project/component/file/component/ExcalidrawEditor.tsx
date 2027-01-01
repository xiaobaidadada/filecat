import React, {useEffect, useRef, useState} from "react";
import {Excalidraw, MainMenu, serializeAsJSON} from "@excalidraw/excalidraw";
import { useAtom } from 'jotai';
import {$stroe} from "../../../util/store";
import {fileHttp} from "../../../util/config";
import {getRouterAfter, getRouterPath} from "../../../util/WebPath";
import {NotyFail, NotySuccess} from "../../../util/noty";
import {useNavigate} from "react-router-dom";
import {Http} from "../../../util/http";
import {useTranslation} from "react-i18next";
import {RCode} from "../../../../../common/Result.pojo";
import {use_editor_auto_save} from "../../../util/editor_auto_save";
import "@excalidraw/excalidraw/index.css";
import {EditorAutoSaveEnum} from "../../../../../common/req/user.req";
import {using_confirm} from "../../prompts/prompt.util";
import OfficeEditorMenu from "./office/OfficeEditorMenu";

type ExcalidrawSceneData = {
    type?: string;
    version?: number;
    source?: string;
    elements?: any[];
    appState?: any;
    files?: Record<string, any>;
    libraryItems?: any[];
};

export function parseScene(raw: any): ExcalidrawSceneData | null {
    if (!raw) {
        return null;
    }

    const value = typeof raw === "string" ? raw : raw.context ?? raw.data ?? raw;
    if (!value) {
        return null;
    }

    try {
        return typeof value === "string" ? JSON.parse(value) : value;
    } catch {
        return null;
    }
}

export default function ExcalidrawEditor() {
    const [excalidraw_editor, set_excalidraw_editor] = useAtom($stroe.excalidraw_editor);
    const [excalidrawAPI, setExcalidrawAPI] = useState<any>(null);
    const [initialData, setInitialData] = useState<ExcalidrawSceneData | null>(null);
    const [loading, setLoading] = useState(false);
    const navigate = useNavigate();
    const {t} = useTranslation();
    const confirm = using_confirm();

    // 用 ref 保存最新的 save 函数，供 keydown 监听稳定调用（避免闭包拿到旧 save）
    const saveRef = useRef<() => void>(() => {
    });
    useEffect(() => {
        saveRef.current = save;
    });
    // 场景有改动标记（自动保存用；保存成功后清除）
    const dirty_ref = useRef(false);
    const [dirty, set_dirty] = useState(false);
    /** 同步脏标记（ref 供快捷键/自动保存读，state 驱动顶栏刷新） */
    const set_dirty_flag = (v: boolean) => {
        dirty_ref.current = v;
        set_dirty(v);
    };
    // 保存时的内容快照：用于判断 onChange 是否只是选中/滚动等视图状态变化
    const saved_ref = useRef<string | null>(null);

    useEffect(() => {
        let cancelled = false;

        const load = async () => {
            set_dirty_flag(false);
            saved_ref.current = null;
            if (!excalidraw_editor?.url) {
                setInitialData(null);
                return;
            }

            setLoading(true);
            try {
                const rsq = await Http.get(excalidraw_editor.url);
                if (cancelled) {
                    return;
                }

                const scene = parseScene(rsq);
                if (!scene) {
                    throw new Error("invalid excalidraw scene");
                }
                setInitialData(scene);
            } catch {
                if (!cancelled) {
                    setInitialData(null);
                    NotyFail("Load Excalidraw file failed");
                }
            } finally {
                if (!cancelled) {
                    setLoading(false);
                }
            }
        };

        load();
        return () => {
            cancelled = true;
        };
    }, [excalidraw_editor?.url]);

    /** 真正执行关闭 */
    const do_close = () => {
        set_excalidraw_editor({});
        navigate(getRouterPath());
        excalidraw_editor?.close?.();
    };

    const close = () => {
        if (dirty_ref.current) {
            confirm({
                sub_title: t("有未保存的修改，确定要关闭吗？"),
                confirm_fun: do_close,
            });
            return;
        }
        do_close();
    };

    const save = async (silent = false): Promise<boolean> => {
        if (!excalidrawAPI) {
            if (!silent) NotyFail("Editor is not ready");
            return false;
        }

        const elements = excalidrawAPI.getSceneElements();
        const appState = excalidrawAPI.getAppState();
        const files = excalidrawAPI.getFiles();
        const serialized = serializeAsJSON(elements, appState, files, "local");
        const data = JSON.parse(serialized);
        data.appState = {
            ...(data.appState ?? {}),
            zoom: appState.zoom,
            scrollX: appState.scrollX,
            scrollY: appState.scrollY,
            viewBackgroundColor: appState.viewBackgroundColor,
            gridSize: appState.gridSize,
        };

        const content = JSON.stringify(data);
        const rsq = await fileHttp.post(`save`, {
            path: `${getRouterAfter("file", getRouterPath())}${excalidraw_editor.name}`,
            context: content,
        });

        if (rsq.code === RCode.Success) {
            // 自动保存不弹成功提示，只在手动保存时提示
            if (!silent) NotySuccess(t("保存成功"));
            saved_ref.current = content;
            set_dirty_flag(false);
            return true;
        }
        return false;
    };

    // 编辑器自动保存（个人设置里可配置开关/间隔/编辑器范围）
    use_editor_auto_save(EditorAutoSaveEnum.draw, () => dirty_ref.current, (silent) => save(silent));

    useEffect(() => {
        const onKeyDown = (e: KeyboardEvent) => {
            const isSaveKey = (e.ctrlKey || e.metaKey) && (e.key === "s" || e.key === "S" || e.keyCode === 83);
            if (!isSaveKey) {
                return;
            }
            // 彻底阻断事件继续传播，避免 Excalidraw 自身的 Ctrl+S 触发文件下载
            e.preventDefault();
            e.stopPropagation();
            e.stopImmediatePropagation();
            saveRef.current();
        };
        window.addEventListener("keydown", onKeyDown, true);
        document.addEventListener("keydown", onKeyDown, true);
        return () => {
            window.removeEventListener("keydown", onKeyDown, true);
            document.removeEventListener("keydown", onKeyDown, true);
        };
    }, []);

    return (
        <OfficeEditorMenu name={excalidraw_editor.name} dirty={dirty} on_save={save} on_close={close}>
        <div id={"excalidraw-container"}>
            <div className={"excalidraw-context"}>
                {loading && <div className="common-box common-box-center">Loading...</div>}
                {!loading && initialData && (
                    <Excalidraw
                        key={excalidraw_editor.url ?? "excalidraw"}
                        langCode="zh-CN"
                        initialData={initialData}
                        excalidrawAPI={(api) => setExcalidrawAPI(api)}
                        // 内容变化才标记为脏：保存后 Excalidraw 仍会因选中/滚动回调 onChange
                        onChange={() => {
                            if (!excalidrawAPI || dirty_ref.current) {
                                return;
                            }
                            const elements = excalidrawAPI.getSceneElements();
                            const appState = excalidrawAPI.getAppState();
                            const files = excalidrawAPI.getFiles();
                            const data = JSON.parse(serializeAsJSON(elements, appState, files, "local"));
                            data.appState = {
                                ...(data.appState ?? {}),
                                zoom: appState.zoom,
                                scrollX: appState.scrollX,
                                scrollY: appState.scrollY,
                                viewBackgroundColor: appState.viewBackgroundColor,
                                gridSize: appState.gridSize,
                            };
                            if (saved_ref.current === null) {
                                // 首次回调作为基线快照，不算改动
                                saved_ref.current = JSON.stringify(data);
                                return;
                            }
                            if (JSON.stringify(data) === saved_ref.current) {
                                return;
                            }
                            set_dirty_flag(true);
                        }}
                        onKeyDown={(event) => {
                            if ((event.ctrlKey || event.metaKey) && (event.key === "s" || event.key === "S" || event.keyCode === 83)) {
                                event.preventDefault();
                                saveRef.current();
                                return true;
                            }
                            return false;
                        }}
                        UIOptions={{
                            dockedSidebarBreakpoint: 0,
                        }}
                    >
                        <MainMenu>
                            <MainMenu.Item onSelect={close}>
                                {t("关闭")}
                            </MainMenu.Item>
                            <MainMenu.Item onSelect={() => save()}>
                                {t("保存到服务器")}
                            </MainMenu.Item>
                            <MainMenu.Group title="Excalidraw items">
                                <MainMenu.DefaultItems.LoadScene/>
                                <MainMenu.DefaultItems.Export/>
                                <MainMenu.DefaultItems.SaveToActiveFile/>
                                <MainMenu.DefaultItems.SaveAsImage/>
                                <MainMenu.DefaultItems.ClearCanvas/>
                                <MainMenu.DefaultItems.ToggleTheme/>
                                <MainMenu.DefaultItems.ChangeCanvasBackground/>
                            </MainMenu.Group>
                        </MainMenu>
                    </Excalidraw>
                )}
            </div>
        </div>
        </OfficeEditorMenu>
    );
}
