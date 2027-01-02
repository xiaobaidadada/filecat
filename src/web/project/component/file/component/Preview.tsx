import React, {useCallback, useEffect, useMemo, useState} from 'react';
// import VideoPlayer from "./VideoPlayer";
import {ActionButton} from "../../../../meta/component/Button";
import Header from "../../../../meta/component/Header";
import { useAtom } from 'jotai';
import {$stroe} from "../../../util/store";
import {FileTypeEnum} from "../../../../../common/file.pojo";
import {ExtendedImage} from "./ExtendedImage";
import {useTranslation} from "react-i18next";
import {getRouterAfter, getRouterPath} from "../../../util/WebPath";
import {UserBaseInfo} from "../../../../../common/req/user.req";
import {fileHttp} from "../../../util/config";
import {RCode} from "../../../../../common/Result.pojo";
import {path_join} from "../../../../../common/path_util";
import {decode_uri_str} from "../../../../../common/StringUtil";

const VideoPlayer = React.lazy(() => import("./VideoPlayer"))

export default function Preview(props: any) {
    const {t} = useTranslation();
    const [file_preview, setFilePreview] = useAtom($stroe.file_preview);
    const [now_file_list] = useAtom($stroe.nowFileList);
    const [user_base_info] = useAtom($stroe.user_base_info);

    const is_image = file_preview.type === FileTypeEnum.image;
    // 刷新恢复打开图片时列表不会加载，此时自己拉一次当前目录
    const [dir_image_names, set_dir_image_names] = useState<string[]>([]);
    useEffect(() => {
        if (!is_image || !file_preview.open) {
            return;
        }
        if (now_file_list.files.length) {
            return;
        }
        let alive = true;
        const dir = getRouterAfter('file', getRouterPath());
        fileHttp.get(dir).then(rsp => {
            if (!alive || rsp.code !== RCode.Success) {
                return;
            }
            const files = rsp.data?.files ?? [];
            set_dir_image_names(files.filter(f => f.type === FileTypeEnum.image).map(f => f.name));
        });
        return () => {
            alive = false;
        };
    }, [is_image, file_preview.open, now_file_list.files.length]);

    // 当前目录下的所有图片，用于左右切换
    const image_names = useMemo(() => {
        if (!is_image) {
            return [];
        }
        if (dir_image_names.length) {
            return dir_image_names;
        }
        return now_file_list.files.filter(f => f.type === FileTypeEnum.image).map(f => f.name);
    }, [is_image, now_file_list, dir_image_names]);
    const image_index = image_names.indexOf(file_preview.name ?? "");

    const switch_image = useCallback((offset: number) => {
        if (image_names.length < 2 || image_index < 0) {
            return;
        }
        const next_index = (image_index + offset + image_names.length) % image_names.length;
        const next_name = image_names[next_index];
        let dir = getRouterAfter('file', getRouterPath());
        try {
            dir = decode_uri_str(dir);
        } catch {
        }
        const ab_path = path_join(UserBaseInfo.get_now_dir(user_base_info), `${dir}${next_name}`);
        const url = fileHttp.add_params(fileHttp.getDownloadUrl(ab_path), {cache: 1});
        setFilePreview({...file_preview, name: next_name, url});
    }, [image_names, image_index, file_preview, user_base_info]);

    useEffect(() => {
        if (!is_image || !file_preview.open) {
            return;
        }
        const handle_key = (e: KeyboardEvent) => {
            if (e.key === "ArrowLeft") {
                switch_image(-1);
            } else if (e.key === "ArrowRight") {
                switch_image(1);
            }
        };
        window.addEventListener("keydown", handle_key);
        return () => window.removeEventListener("keydown", handle_key);
    }, [is_image, file_preview.open, switch_image]);

    if (!file_preview.open) {
        return ;
    }
    function cancel () {
        setFilePreview({open:false})
        file_preview?.close?.()
    }
    let opt_div ;
    switch (file_preview.type) {
        case FileTypeEnum.media:
            opt_div = <VideoPlayer source={file_preview.url} options={{ autoplay: false }} />;
            break;
        case FileTypeEnum.image:
            opt_div = <ExtendedImage path={file_preview.url}/>;
            break;
        case FileTypeEnum.pdf:
            opt_div = <object className={"pdf"} data={file_preview.url+"&show=1"} type="application/pdf"></object>
            break;
    }
    const div = <div id={"previewer"}>
        <Header ignore_tags={true} left_children={[<ActionButton key={1} title={t("取消")} icon={"close"} onClick={cancel}/>]}>
        </Header>
        {/*<div className="loading delayed" v-if="layoutStore.loading">*/}
        {/*    <div className="spinner">*/}
        {/*        <div className="bounce1"></div>*/}
        {/*        <div className="bounce2"></div>*/}
        {/*        <div className="bounce3"></div>*/}
        {/*    </div>*/}
        {/*</div>*/}
        <div className={"preview"}>
            {opt_div}
            {is_image && image_names.length > 1 && image_index >= 0 && <>
                <button className={"image-ex-switch image-ex-switch--prev"} title={t("上一张")} onClick={() => switch_image(-1)}>
                    <i className={"material-icons"}>chevron_left</i>
                </button>
                <button className={"image-ex-switch image-ex-switch--next"} title={t("下一张")} onClick={() => switch_image(1)}>
                    <i className={"material-icons"}>chevron_right</i>
                </button>
            </>}
        </div>
    </div>
    return file_preview.open && div;
}
