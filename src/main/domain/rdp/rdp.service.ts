import {CmdType, WsData} from "../../../common/frame/WsData";
// import rdp from "./lib";
import {SysPojo} from "../../../common/req/sys.pojo";
import {Wss} from "../../../common/frame/ws.server";
import {msg} from "../../../common/frame/router";

const rdpClientKey = "rdpClient";
let rdp_:any;
function init() {
    if(!rdp_) {
        rdp_ = require("./lib/index");
    }
}
export class RdpService {


    async infos(data:WsData<any>) {
        init()
        const wss = (data.wss as Wss);
        let rdpClient : any = wss.dataMap.get(rdpClientKey);
        if (rdpClient) {
            // clean older connection
            rdpClient.close();
        };
        const context = data.context;
        // todo 异常处理
        rdpClient = rdp_.createClient({
            domain : context.domain, // widnwos 账号属于这个电脑的一个域 不是域名
            userName : context.username,
            password : context.password,
            // 前端可指定性能标志；不指定时默认关闭壁纸换速度
            perfFlags : context.perfFlags ?? (0x00000001 | 0x00000002 | 0x00000004 | 0x00000008 | 0x00000020),
            autoLogin : true,
            screen : context.screen,
            locale : context.locale,
            logLevel : process.argv[2] || 'INFO'
        });
        wss.dataMap.set(rdpClientKey, rdpClient);
        rdpClient.on('connect', function () {
            const result = new WsData<SysPojo>(CmdType.rdp_connect);
            result.context = "";
            (data.wss as Wss).sendData(result.encode())
        }).on('bitmap', async function(bitmap) {
            const result = new WsData<SysPojo>(CmdType.rdp_bitmap);
            result.bin_context = bitmap.data;
            bitmap.data=null;
            result.context = bitmap;
            (data.wss as Wss).ws.send(result.encode())
        }).on('close', function() {
            const result = new WsData<SysPojo>(CmdType.rdp_close);
            result.context = "";
            (data.wss as Wss).sendData(result.encode())
        }).on('error', function(err) {
            const result = new WsData<SysPojo>(CmdType.rdp_error);
            result.context = err;
            (data.wss as Wss).sendData(result.encode())
        }).connect(context.ip, context.port??3389);
        (data.wss as Wss).setClose(()=>{
            if(!rdpClient) return;
            console.log('由于ws断开，rpd关闭');
            rdpClient.close();
        })
        return ""
    }


    async mouse(data:WsData<any>) {
        const context = data.context;
        const rdpClient : any = (data.wss as Wss).dataMap.get(rdpClientKey);
        if (!rdpClient)  return;
        rdpClient.sendPointerEvent(context.x, context.y, context.button, context.isPressed);
    }


    async wheel(data:WsData<any>) {
        const context = data.context;
        const rdpClient : any = (data.wss as Wss).dataMap.get(rdpClientKey);
        if (!rdpClient) {
            return;
        }
        rdpClient.sendWheelEvent(context.x, context.y, context.step, context.isNegative, context.isHorizontal);
    }


    async unicode(data:WsData<any>) {
        // todo 暂时无用
        const context = data.context;
        const rdpClient : any = (data.wss as Wss).dataMap.get(rdpClientKey);
        if (!rdpClient) return;

        rdpClient.sendKeyEventUnicode(context.code, context.isPressed);
    }


    async scancode(data:WsData<any>) {
        const context = data.context;
        const rdpClient : any = (data.wss as Wss).dataMap.get(rdpClientKey);
        if (!rdpClient) {
            return;
        }
        // 扩展键在 KeyMap 中以 0xE0xx 形式编码，需拆出低字节并置 extended 标志
        let code = context.code;
        let extended = false;
        if (code > 0xFF) {
            extended = true;
            code = code & 0xFF;
        }
        rdpClient.sendKeyEventScancode(code, context.isPressed, extended);
    }

    @msg(CmdType.rdp_disconnect)
    async rdpDisconnect(data:WsData<any>) {
        const context = data.context;
        const rdpClient : any = (data.wss as Wss).dataMap.get(rdpClientKey);
        if (!rdpClient) {
            return;
        }
        rdpClient.close();
    }
}
export const rdpService = new RdpService();
