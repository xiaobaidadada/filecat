import React from 'react';
import {useAtom} from 'jotai';
import {$stroe} from '../../../util/store';
import {userHttp} from '../../../util/config';
import {Http_controller_router} from '../../../../../common/req/http_controller_router';
import {ActionButton} from '../../../../meta/component/Button';
import {GlobalContext} from '../../../GlobalProvider';
import {ACE_FONT_SIZE_MAX, ACE_FONT_SIZE_MIN} from '../../../util/FunUtil';

// Ace 编辑器字号调整：+ 当前字号 −
export function AceFontSize() {
    const [font_size, set_font_size] = useAtom($stroe.ace_font_size);
    const {initUserInfo} = React.useContext(GlobalContext);

    const change = async (next: number) => {
        if (next < ACE_FONT_SIZE_MIN || next > ACE_FONT_SIZE_MAX) {
            return;
        }
        set_font_size(next);
        await userHttp.post(Http_controller_router.user_save_private_attr, {ace_font_size: next});
        initUserInfo();
    };

    return (<React.Fragment>
        <ActionButton key={1} icon={"add"} title={"Zoom in"}
                      onClick={() => change(font_size + 1)}/>
        <span key={2} className="ace-font-size__value">{font_size}px</span>
        <ActionButton key={3} icon={"remove"} title={"Zoom out"}
                      onClick={() => change(font_size - 1)}/>
    </React.Fragment>);
}
