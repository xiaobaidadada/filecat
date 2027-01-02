import {CmdType, WsData} from "../../../common/frame/WsData";
import os from "os";
import {SysPojo} from "../../../common/req/sys.pojo";
import {Wss} from "../../../common/frame/ws.server";
import path from "path";
// import {config} from "../../other/config";
// import * as inspector from "node:inspector";
import {SystemUtil} from "../sys/sys.utl";
import {Env} from "../../../common/node/Env";
import {ShellInitPojo} from "../../../common/req/ssh.pojo";
import {settingService} from "../setting/setting.service";
import {SysEnum, UserAuth} from "../../../common/req/user.req";
import {CharUtil, exec_cmd_type, exec_type, PtyShell} from "pty-shell";
import {userService} from "../user/user.service";
import {word_detection_js} from "../../../common/word_detection_js";
import fs from "fs";
import {get_best_cmd} from "../../../common/path_util";
import {FileUtil} from "../file/FileUtil";
import {docker, SysDockerServiceImpl} from "../sys/sys.docker.service";
import {get_bin_dependency} from "../bin/get_bin_dependency";
import {filecat_cmd} from "../../../common/node/childProcessUtil";
import {DataUtil} from "../data/DataUtil";
import {ai_agent_class} from "./utils/ai_agent";
import {workflowService} from "../file/workflow/workflow.service";
import {resolve_local_path} from "../file/mount_adapter";
import {build_tree_text} from "../ai_agent/tools/utils/build_tree";
import {mountService} from "../mount/mount.service";
import {TcpProxyDriver} from "../mount/driver/tcp_proxy_driver";
import {LocalDriver} from "../mount/driver/local_driver";
import {wss_interface} from "../../../common/frame/type";
import {decode_uri_str} from "../../../common/StringUtil";

const {spawn, exec} = require('child_process');
const platform = os.platform()
export let sysType: SysEnum = SysEnum.unknown
if (platform === "win32") {
    sysType = SysEnum.win;
} else if (platform === "linux") {
    sysType = SysEnum.linux;
} else if (platform === "darwin") {
    sysType = SysEnum.mac;
}
let cr = '\r'; // xterm.js 按下 enter 是这个值

export function getSys() {
    return sysType
}

export function is_linux() {
    return sysType === SysEnum.linux;
}

function getSysShell() {
    if (sysType === SysEnum.win) {
        if (SystemUtil.commandIsExist("pwsh")) {
            return "pwsh.exe";
        } else if (SystemUtil.commandIsExist("powershell")) {
            return "powershell.exe";
        } else if (SystemUtil.commandIsExist("cmd")) {
            return "cmd.exe";
        }
        cr = '\n';
    } else {
        if (SystemUtil.commandIsExist("bash")) {
            return "bash";
        } else if (SystemUtil.commandIsExist("sh")) {
            return "sh";
        }
    }
}

let shell: string | null = null;

export function getShell() {
    if (!shell) {
        shell = getSysShell()!
    }
    return shell;
}

// const pty:any = shell === 'powershell.exe'?require('../../../../local_node_modules/windows/node-pty'):require('../../../../local_node_modules/linux/node-pty');
const pty: any = get_bin_dependency("@lydell/node-pty", false)


// const socketMap: Map<string, any> = new Map();

// let line = "";
//
// let prompt = `${process.env.USER ?? process.env.USERNAME}>`;

// ANSI 转义序列，设置绿色、蓝色、重置颜色
const green = '\x1b[32m';  // 绿色
const blue = '\x1b[34m';   // 蓝色
const reset = '\x1b[0m';   // 重置颜色

let word_detection = new word_detection_js();
// let word_detection_map = new Map<string, string>(); // 暂时不需要完整的路径
const s_f = (sysType === SysEnum.win ? ";" : ":");
let PATH_file_total = 0; // win我的电脑 也就三千多个没必要上 c++版的了
const exec_map = {// windwos文件命令执行优先级
    ".com": 4, // 越大优先
    ".exe": 3,
    ".bat": 2,
    ".cmd": 1
}

export class ShellService {


    async path_init() {
        try {
            word_detection.clear();
            word_detection = new word_detection_js();
            PATH_file_total = 0;
            const SYS_PATH = settingService.get_env_path();
            for (const item of SYS_PATH.split(s_f)) {
                try {
                    if (await FileUtil.access(item)) {
                        // 如果路径存在，使用 fs.statSync() 判断是否为目录
                        const stats = await FileUtil.statSync(item);
                        if (stats.isDirectory()) {
                            const items = await FileUtil.readdirSync(item);
                            for (const filename of items ?? []) {
                                if (getSys() === SysEnum.win && filename.endsWith(".dll")) {
                                    continue;
                                }
                                word_detection.add(filename);
                                // console.log(filename)
                                // word_detection_map.set(filename, item);
                                PATH_file_total++;
                            }
                        } else {
                            console.log('path环境变量加载 路径存在，但它不是一个目录');
                        }
                    } else {
                        // console.log('path加载 目录不存在', item);
                    }
                } catch (err) {
                    console.error('path加载 检查目录时发生错误:', err);
                }
            }
            Object.values(filecat_cmd).forEach((cmd) => {
                word_detection.add(cmd)
            })
            // word_detection.add(filecat_cmd.filecat_restart)
            // word_detection.add(filecat_cmd.filecat_upgrade)
            // console.log(PATH_file_total)
        } catch (ex) {
            console.log(ex)
        }
    }

    user_history_line_map: Map<string, string[]> = new Map();

    get_user_history_line(token: string) {
        const user_data = userService.get_user_info_by_token(token);
        let line = this.user_history_line_map.get(user_data.id);
        if (!line) {
            line = [];
            this.user_history_line_map.set(user_data.id, line);
        }
        return line;
    }

    check_permission(params: { token?: string, user_id?: string, permission: UserAuth }, auto_throw = false) {
        if (params.token != null) {
            return userService.have_user_auth(params.token, params.permission, auto_throw)
        }
        if (params.user_id != null) {
            return userService.check_user_auth_by_user_id(params.user_id, params.permission, {
                auto_throw: auto_throw,
                root_check: true,
            })
        }
    }

    add_handle_for_type_shell(pty_shell: PtyShell,user_id:string) {
        pty_shell.add_cmd_handle(filecat_cmd.filecat_down, async (params, send) => {
            // 单进程运行，直接退出
            process.exit(0)
        })
        pty_shell.add_cmd_handle(filecat_cmd.ls, async (params, send) => {
            // 解析参数：-t / tree 表示按树形输出，其余非选项按目录名处理
            let arg: string = "";
            let tree = false;
            let depth: number ;
            for (let i = 0; i < params.length; i++) {
                const item = params[i];
                if (item === "-t" || item === "tree") {
                    tree = true;
                    if(params[i+1]) {
                        depth = parseInt(params[i+1])
                    }
                    break;
                } else {
                    arg = item;
                }
            }
            // 没指定目录就用终端当前目录
            const dir = arg ? path.join(pty_shell.cwd, arg) : pty_shell.cwd;
            if (arg) {
                // 用 user_id 校验，防止通过 ls 越权访问其他用户的目录
                userService.check_user_path_by_user_id(user_id, dir)
            }
            if (tree) {
                send(await build_tree_text(dir,{depth}))
                return
            }
            const ls = await FileUtil.readdirSync(dir);
            send(ls.join(" "))
        })

        pty_shell.add_js_child(filecat_cmd.ai, ai_agent_class)

        // pty 内 workflow act 控制命令（启动/重启/停止/状态）
        pty_shell.add_cmd_handle(filecat_cmd.filecat_act_start, (params, send) => this.act_cmd_base(filecat_cmd.filecat_act_start, params, send))
        pty_shell.add_cmd_handle(filecat_cmd.filecat_act_restart, (params, send) => this.act_cmd_base(filecat_cmd.filecat_act_restart, params, send))
        pty_shell.add_cmd_handle(filecat_cmd.filecat_act_stop, (params, send) => this.act_cmd_base(filecat_cmd.filecat_act_stop, params, send))
        pty_shell.add_cmd_handle(filecat_cmd.filecat_act_status, (params, send) => this.act_cmd_base(filecat_cmd.filecat_act_status, params, send))
    }

    /** running_type 状态文本（not=0, running=1, success=2, fail=3） */
    private act_status_text(running_type: number): string {
        if (running_type === 1) return "执行中(running)";
        if (running_type === 2) return "成功(success)";
        if (running_type === 3) return "失败(fail)";
        return "未运行(not)";
    }

    /**
     * workflow act 控制的统一处理（启动/重启/停止/状态）
     * params 末尾已由 check_exe_cmd 追加了 user_id，params[0] 为 act 文件绝对路径（status 可不带）
     *
     * 路径可能落在挂载目录里，按驱动类型分流：
     *   - 本地 / 本地目录挂载：换成真实物理路径后本地执行
     *   - filecat（tcp_proxy）挂载：转发到对端执行
     *   - 其他网盘（sftp/webdav/smb/s3/baidu）：流程跑不在网盘上，直接报错
     */
    private async act_cmd_base(exe: string, params: string[], send: (str: string, enter?: boolean) => void) {
        const user_id = params.pop();
        const file_path = params[0];
        try {
            // status 允许不带路径（列出全部运行中的任务），不需要过挂载
            const need_path = exe !== filecat_cmd.filecat_act_status || Boolean(file_path);
            let local_path = file_path;
            // 需要转发到对端执行的驱动与挂载内路径；为空表示本地执行
            let forward_driver: TcpProxyDriver | null = null;
            let forward_inner = "";
            let forward_act: "start" | "restart" | "stop" | null = null;

            if (need_path) {
                if (!file_path) {
                    send("Missing act file path parameter");
                    return;
                }
                const res = resolve_local_path(file_path);
                if (res.match) {
                    const driver = mountService.driver_of(res.match.mount);
                    if (driver instanceof LocalDriver) {
                        // 本地目录挂载：还原成真实物理路径，后续按普通本地文件处理
                        const real = driver.local_real_path(res.inner_path);
                        if (!real) {
                            send(`The mount path cannot be resolved to a local path.: ${file_path}`);
                            return;
                        }
                        local_path = real;
                    } else if (driver instanceof TcpProxyDriver) {
                        // filecat 挂载：交给对端执行，本机不关心对端具体怎么跑
                        if (exe === filecat_cmd.filecat_act_status) {
                            send("Workflow status under FileCat mount directories cannot currently be queried from the terminal. Please check it on the remote endpoint.");
                            return;
                        }
                        forward_driver = driver;
                        forward_inner = res.inner_path;
                        forward_act = exe === filecat_cmd.filecat_act_stop
                            ? "stop"
                            : (exe === filecat_cmd.filecat_act_restart ? "restart" : "start");
                    } else {
                        // 其他网盘：workflow 进程只能跑在真实主机上
                        send(`Path is located at ${driver.display_name} Workflow execution is not supported for this type of mount.`);
                        return;
                    }
                }
            }

            // 转发到对端执行
            if (forward_driver && forward_act) {
                const rsp = await forward_driver.act_request(forward_inner, forward_act);
                if (rsp?.code !== 0) {
                    send(`Remote execution failed.: ${rsp?.message ?? "Remote execution failed."}`);
                    return;
                }
                send(`workflow ${forward_act}（Remote execution）: ${file_path}`);
                return;
            }

            if (exe === filecat_cmd.filecat_act_start || exe === filecat_cmd.filecat_act_restart) {
                if (exe === filecat_cmd.filecat_act_start) {
                    await workflowService.act_start(local_path, user_id);
                    send(`workflow Started: ${file_path}`);
                } else {
                    await workflowService.act_restart(local_path, user_id);
                    send(`workflow Restarted: ${file_path}`);
                }
            } else if (exe === filecat_cmd.filecat_act_stop) {
                await workflowService.act_stop(local_path);
                send(`workflow Stopped: ${file_path}`);
            } else {
                // status
                if (local_path) {
                    const task = workflowService.act_get_running(local_path);
                    if (!task) {
                        send(`Not running: ${file_path}`);
                    } else {
                        send(`[running] ${file_path}  name=${task.name} run-name=${task["run-name"]} status=${this.act_status_text(task.running_type)}`);
                    }
                } else {
                    const list = workflowService.act_get_running_list();
                    if (!list.length) {
                        send("No active  workflow");
                        return;
                    }
                    const lines = list.map(it =>
                        `[running] ${it.path}  name=${it.name} run-name=${it["run-name"]} status=${this.act_status_text(it.running_type)}`
                    );
                    send(lines.join("\n\r"));
                }
            }
        } catch (e) {
            send(e?.message ?? e);
        }
    }

    check_exe_cmd({
                       user_id,cwd,pty_shell,token,wss
                  }: {
        token?: string,
        user_id: string,
        pty_shell?: PtyShell,cwd?: string // 二选一
        wss?:wss_interface
    }) {
        return async (exe_cmd:string, params:any[]) => {
            cwd = pty_shell?.cwd ?? cwd
            if (pty_shell) {
                if(!userService.check_user_path_by_user_id(user_id,cwd,false)) {
                    return  exec_type.not
                }
            }
            // 特殊自定义命令
            switch (exe_cmd) {
                case    filecat_cmd.filecat_down:
                    if (!this.check_permission({ user_id, permission: UserAuth.shell_cmd_filecat_kill_self})) {
                        return exec_type.not // 如果不是watch模式下，不允许执行
                    } else {
                        return exec_type.auto_child_process
                    }
                case filecat_cmd.ai:
                    params.push(user_id)
                    params.push(token)
                    params.push(wss)
                    if (!this.check_permission({ user_id, permission: UserAuth.ai_chat_cmd})) {
                        return exec_type.not // 如果不是watch模式下，不允许执行
                    } else {
                        return exec_type.auto_child_process
                    }

                case filecat_cmd.filecat_act_start:
                case filecat_cmd.filecat_act_restart:
                case filecat_cmd.filecat_act_stop:
                case filecat_cmd.filecat_act_status:
                    // pty 内控制 workflow act 任务（启动/重启/停止/状态）
                    if (!this.check_permission({ user_id, permission: UserAuth.workflow_exe})) {
                        return exec_type.not
                    }
                    // 将 act 文件路径（相对路径）解析为绝对路径（基于当前终端 cwd），并把 user_id 追加到参数末尾
                    if (params[0] && !path.isAbsolute(params[0])) {
                        params[0] = path.join(cwd, params[0]);
                    }
                    if (!userService.check_user_path_by_user_id(user_id, params[0] )) {
                        return exec_type.not;
                    }
                    params.push(user_id)
                    return exec_type.auto_child_process

            }
            // 插件注册的 shell 命令校验回调（替代旧版「自定义 shell 命令校验」）
            // 按注册顺序依次调用，第一个不返回「继续(exec_type.continue)」的结果即生效
            const cmd_check_list = settingService.get_plugin_shell_cmd_check();
            for (const item of cmd_check_list) {
                const ok = await item.handler(token, exe_cmd, params);
                if (ok !== exec_type.continue) {
                    return ok;
                }
                // 继续接下来的判断
            }

            // 命令通用权限检测
            if (!userService.check_user_cmd_by_id(user_id, exe_cmd, false)) {
                // 检测命令能不能执行
                return exec_type.not;
            }

            // 系统 支持的默认的 cd ,对于 ls pwd 权限临时改变了就改变吧 不做权限控制了 如果需要用户可以自己设置自定义脚本
            if (exe_cmd === 'cd' || exe_cmd === 'ls') {
                if (exe_cmd === 'ls') {
                    if (!params?.length) {
                        params = ['.']
                    }
                }
                const p = path.isAbsolute(params[0])?params[0]: path.join(cwd, params[0])
                // 需要检测一下目录
                if (userService.check_user_path_by_user_id(user_id, p)) {
                    return exec_type.auto_child_process;
                }
            }

            // 其实就是通过了 可以继续了  continue 是不通过 也不继续
            return exec_type.auto_child_process;
        }
    }

    async open(data: WsData<ShellInitPojo>) {
        const socketId = (data.wss as Wss).id;
        // 要传递的环境变量
        const PATH = settingService.get_env_path();
        const pojo = data.context as ShellInitPojo;
        if (pojo.init_path) pojo.init_path = decode_uri_str(pojo.init_path);
        const sysPath = path.isAbsolute(pojo.init_path)?
            pojo.init_path:
            path.join(settingService.getFileRootPath((data.wss as Wss).token), (pojo.init_path !== null && pojo.init_path !== "null") ? pojo.init_path : "");
        userService.check_user_path((data.wss as Wss).token, sysPath); // 系统路径也检查一下
        const user_data = userService.get_user_info_by_token((data.wss as Wss).token);
        const ptyShell = new PtyShell({
            cols: pojo.cols,
            rows: pojo.rows,
            cwd: sysPath,
            node_pty: pojo.raw_output?null:pty,
            env: {PATH},
            history_line: this.get_user_history_line((data.wss as Wss).token),
            node_pty_shell_list: settingService.get_pty_cmd(),
            on_prompt_call: (cwd) => {
                const p = path.basename(cwd);
                // raw_output 模式下不输出提示符
                if (pojo.raw_output) {
                    return {str: "", char_num: 0};
                }
                // 输出格式化的命令提示符
                const c = `${green}${user_data.username}${reset}:${blue}${p}${reset}:# `;
                const len = CharUtil.get_full_char_num(`${user_data.username}:${p}:# `); // 计算纯字符
                return {str: c, char_num: len};
            },
            on_call: (cmdData) => {
                const result = new WsData<SysPojo>(CmdType.shell_getting);
                result.context = cmdData;
                (data.wss as Wss).sendData(result.encode())
            },
            on_control_cmd: (type, str) => {
                if (exec_cmd_type.copy_text === type) {
                    const result = new WsData<SysPojo>(CmdType.shell_copy);
                    result.context = str;
                    (data.wss as Wss).sendData(result.encode())
                }
            }
        });
        ptyShell.check_exe_cmd = this.check_exe_cmd({
             pty_shell:ptyShell,user_id: user_data.id,token: data.wss.token
        })
        this.add_handle_for_type_shell(ptyShell,user_data.id)
        ptyShell.cmd_exe_auto_completion = async (exe) => {
            // 系统命令检测
            let v = word_detection.detection_next_one_word(exe, ".");
            if (v !== undefined) {
                return v;
            }
            // 本目录下再检测一下
            v = await ptyShell.cmd_params_auto_completion(exe);
            if (v !== undefined) {
                return v;
            }
            // windwos 的话判断一下特殊情况再检测一下
            if (getSys() === SysEnum.win) {
                // windows 可能出现多个同名带后缀的或者不带后缀的词
                const list = word_detection.detection_next_list_word(exe, ".");
                return get_best_cmd(list);
            }
        }
        ptyShell.on_child_kill = (code, pid) => {
            if (pid !== undefined) {
                SystemUtil.killProcess(pid)
            }
        }
        // const sysPath = path.join(settingService.getFileRootPath(pojo.http_token), (pojo.init_path !== null && pojo.init_path !== "null") ? pojo.init_path : "");
        // const cm = `cd '${decodeURIComponent(sysPath)}' ${cr}`;
        // ptyProcess.write(cm);
        // socketMap.set(socketId, ptyShell);
        (data.wss as Wss).dataMap.set(socketId, ptyShell);
        (data.wss as Wss).ws.on('close', function close() {
            const pty = (data.wss as Wss).dataMap.get(socketId);
            if (pty) {
                // console.log('意外断开pty');
                pty.kill();
                // socketMap.delete(socketId);
            }
        });
    }

    async send(data: WsData<any>) {
        const socketId = (data.wss as Wss).id;

        const pty = (data.wss as Wss).dataMap.get(socketId);
        if (pty) {
            if (data.context !== null && data.context !== "null") {
                await pty.write(data.context);
            }
        } else {
            const result = new WsData<SysPojo>(CmdType.shell_getting);
            result.context = "shell状态错误";
            (data.wss as Wss).sendData(result.encode());
            (data.wss as Wss).ws.close();
        }
    }

    // cancel(data: WsData<any>) {
    //     const socketId = (data.wss as Wss).id;
    //     (data.wss as Wss).ws.close();
    //     const pty = socketMap.get(socketId);
    //     if (pty) {
    //         console.log('主动断开pty');
    //         pty.kill();
    //         socketMap.delete(socketId);
    //     }
    // }

    // cd(data: WsData<ShellInitPojo>) {
    //     const socketId = (data.wss as Wss).id;
    //     const pty = socketMap.get(socketId);
    //     if (pty) {
    //         const sysPath = path.join(settingService.getFileRootPath(data.context.http_token), decodeURIComponent(data.context.init_path));
    //         const cm = `cd '${sysPath}' ${cr}`;
    //         pty.write(cm);
    //     }
    // }

    async dockerShellLogs(data: WsData<ShellInitPojo>) {
        const socketId = (data.wss as Wss).id;
        const pojo = data.context as ShellInitPojo;
        SystemUtil.check_docker_id(pojo.dockerId);
        try {
            // 创建
            const exec = spawn('docker', ['logs', `${pojo.dockerId}`, '-f', '-n', 1000]);
            exec.stdout.on('data', (eData) => {
                const result = new WsData<SysPojo>(CmdType.docker_shell_logs_getting);
                result.context = eData.toString();
                (data.wss as Wss).sendData(result.encode())
            });

            exec.stderr.on('data', (eData) => {
                const result = new WsData<SysPojo>(CmdType.docker_shell_logs_getting);
                result.context = eData.toString();
                (data.wss as Wss).sendData(result.encode())
            });

            exec.on('close', (code) => {
                const exec = (data.wss as Wss).dataMap.get(socketId);
                if (exec) {
                    console.log('意外断开exec');
                    exec.kill();
                    // socketMap.delete(socketId);
                }
                (data.wss as Wss).ws.close();
            });
            (data.wss as Wss).dataMap.set(socketId, exec);
            (data.wss as Wss).ws.on('close', function close() {
                const exec = (data.wss as Wss).dataMap.get(socketId);
                if (exec) {
                    console.log('意外断开exec');
                    exec.kill();
                    // socketMap.delete(socketId);
                }
                (data.wss as Wss).ws.close();
            });
        } catch (ex) {
            const exec = (data.wss as Wss).dataMap.get(socketId);
            if (exec) {
                console.log('意外断开exec');
                exec.kill();
                // socketMap.delete(socketId);
                (data.wss as Wss).ws.close();
            }
        }


    }

    async dockerShellLogs_cancel(data: WsData<any>) {
        const socketId = (data.wss as Wss).id;
        (data.wss as Wss).ws.close();
        const exec = (data.wss as Wss).dataMap.get(socketId);
        if (exec) {
            console.log('主动断开exec');
            exec.kill();
            // socketMap.delete(socketId);
        }
    }

    async dockerShellExecOpen(data: WsData<ShellInitPojo>) {
        const socketId = (data.wss as Wss).id;
        const pojo = data.context as ShellInitPojo;
        SystemUtil.check_docker_id(pojo.dockerId);
        let dshell = "";

        // 判断容器内可用的 shell
        if (SysDockerServiceImpl.isUnixLike()) {
            // Linux / Mac
            const container = docker.getContainer(pojo.dockerId);
            try {
                const inspect = await container.inspect();
                const shellTest = ["bash", "sh"];
                for (const sh of shellTest) {
                    const execInstance = await container.exec({
                        Cmd: [sh, "-c", "echo ok"],
                        AttachStdout: true,
                        AttachStderr: true,
                    });
                    const stream = await execInstance.start({hijack: true, stdin: true});
                    let output = "";
                    stream.on("data", (chunk: Buffer) => {
                        output += chunk.toString();
                    });
                    await new Promise(res => stream.on("end", res));
                    if (output.includes("ok")) {
                        dshell = sh;
                        break;
                    }
                }
            } catch (err) {
                dshell = "";
            }
        } else {
            // Windows / fallback
            if (SystemUtil.commandIsExistArgv("docker", ["exec", pojo.dockerId, "bash"])) {
                dshell = "bash";
            } else if (SystemUtil.commandIsExistArgv("docker", ["exec", pojo.dockerId, "sh"])) {
                dshell = "sh";
            }
        }

        if (!dshell) {
            const result = new WsData<SysPojo>(CmdType.docker_shell_exec_getting);
            result.context = '\x1b[38;2;29;153;243m容器内不存在任何shell\x1b[0m ';
            (data.wss as Wss).sendData(result.encode());
            (data.wss as Wss).ws.close();
            return;
        }

        // 创建交互式 shell
        const ptyProcess = pty.spawn(getSys() === SysEnum.win ? "docker.exe" : "docker", ['exec', '-it', pojo.dockerId, dshell], {
            name: 'xterm-color',
            cols: pojo.cols,
            rows: pojo.rows,
            cwd: process.env.HOME,
            useConpty: process.env.NODE_ENV !== "production" ? false : undefined,
        });

        ptyProcess.onData((cmdData) => {
            const result = new WsData<SysPojo>(CmdType.docker_shell_exec_getting);
            result.context = cmdData;
            (data.wss as Wss).sendData(result.encode());
        });

        ptyProcess.onExit(({exitCode, signal}) => {
            (data.wss as Wss).ws.close();
            // socketMap.delete(socketId);
        });

        (data.wss as Wss).dataMap.set(socketId, ptyProcess);

        (data.wss as Wss).ws.on('close', function close() {
            const pty = (data.wss as Wss).dataMap.get(socketId);
            if (pty) {
                // console.log('ws客户端 意外断开pty');
                pty.kill();
                // socketMap.delete(socketId);
            }
        });
    }


    async dockerShellExec(data: WsData<any>) {
        const socketId = (data.wss as Wss).id;
        const pty = (data.wss as Wss).dataMap.get(socketId);
        if (pty) {
            if (data.context !== null && data.context !== "null") {
                pty.write(data.context);
            }
        } else {
            const result = new WsData<SysPojo>(CmdType.docker_shell_exec_getting);
            result.context = "error";
            (data.wss as Wss).sendData(result.encode());
            (data.wss as Wss).ws.close();
        }
    }

    dockerShellExecCancel(data: WsData<any>) {
        const socketId = (data.wss as Wss).id;
        (data.wss as Wss).ws.close();
        const pty = (data.wss as Wss).dataMap.get(socketId);
        if (pty) {
            console.log('主动断开pty');
            pty.kill();
            // socketMap.delete(socketId);
        }
    }


}

export const shellServiceImpl = new ShellService();
