import {CmdType, WsData} from "../../../common/frame/WsData";
import {Wss} from "../../../common/frame/ws.server";
import {SysPojo} from "../../../common/req/sys.pojo";
import {ShellInitPojo} from "../../../common/req/ssh.pojo";
import {resolve_local_path} from "../file/mount_adapter";
import {settingService} from "../setting/setting.service";
import path from "path";
import {mountService} from "../mount/mount.service";
import {MountShell} from "../mount/driver/file_driver";
import {decode_uri_str} from "../../../common/StringUtil";
import {userService} from "../user/user.service";
import {UserAuth} from "../../../common/req/user.req";

/**
 * 挂载目录下的终端。
 *
 * 与本地终端（shell.service）、FileCat 对端终端（ssh.service）并列：
 * 本地走 pty，对端走对端 FileCat 的 WS，这里走驱动自己的 SSH shell 通道。
 *
 * 只有实现了 open_shell 的驱动能开，目前是 SFTP 挂载。
 * 会话按 WS 连接 id 存在 wss.dataMap 里，连接断开即关闭。
 */
export class MountShellService {

    async open(data: WsData<ShellInitPojo>) {
        const wss = data.wss as Wss;
        // 前端收起终端时不带 context，表示关闭这条 shell
        if (!data.context) {
            this.close(wss);
            return;
        }
        // 打开挂载目录终端需要单独授权：挂载用的 SSH 账号是管理员配置的，
        // 普通账号即使在文件层面无权访问该目录，也不能借此在远端主机上执行命令
        userService.have_user_auth(wss.token, UserAuth.mount_ssh_shell);
        const pojo = data.context;
        const send = (str: string) => {
            const result = new WsData<SysPojo>(CmdType.mount_ssh_shell_getting);
            result.context = str;
            wss.sendData(result.encode());
        };
        try {
            const abs_path = decode_uri_str(pojo.init_path ?? "");
            // 与文件访问同一套路径校验：无权访问的目录不能开终端
            const ext = path.isAbsolute(abs_path) ? abs_path : path.join(settingService.getFileRootPath(wss.token), abs_path);
            userService.check_user_path(wss.token, ext);
            const res = resolve_local_path(ext);
            if (!res.match) {
                send(`\r\n\x1b[31mNot a mount directory: ${abs_path}\x1b[0m\r\n`);
                return;
            }
            const driver = mountService.driver_of(res.match.mount);
            if (!driver.open_shell) {
                send(`\r\n\x1b[31mMount (${driver.display_name}) does not support a terminal\x1b[0m\r\n`);
                return;
            }
            const shell = await driver.open_shell(res.inner_path, pojo.rows, pojo.cols);
            // 先注册输出再解引用，避免首屏提示符丢失
            shell.on_data((str) => send(str));
            wss.dataMap.set(this.key(wss), shell);
            wss.setClose(() => this.close(wss));
        } catch (e) {
            send(`\r\n\x1b[31m${e?.message ?? e}\x1b[0m\r\n`);
        }
    }

    send(data: WsData<ShellInitPojo>) {
        const wss = data.wss as Wss;
        // 会话建立后权限可能被管理员收回，每条输入都重新校验
        userService.have_user_auth(wss.token, UserAuth.mount_ssh_shell);
        const shell = wss.dataMap.get(this.key(wss)) as MountShell | undefined;
        const input = data.context;
        if (!shell || input == null) {
            return;
        }
        shell.write(input);
    }

    /** 关闭当前连接的挂载终端（只关这条 shell，驱动连接复用不动） */
    close(wss: Wss) {
        const key = this.key(wss);
        const shell = wss.dataMap.get(key) as MountShell | undefined;
        if (!shell) {
            return;
        }
        wss.dataMap.delete(key);
        shell.close();
    }

    private key(wss: Wss) {
        return `mount_shell_${wss.id}`;
    }
}

export const mountShellService = new MountShellService();
