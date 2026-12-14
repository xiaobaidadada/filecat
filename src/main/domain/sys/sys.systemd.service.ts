import {CmdType, WsData} from "../../../common/frame/WsData";
import {systemdPojo} from "../../../common/req/setting.req";
import { DataUtil} from "../data/DataUtil";
import { getProcessAddon} from "../bin/bin";
import {Wss} from "../../../common/frame/ws.server";
import {SysPojo} from "../../../common/req/sys.pojo";
import {deleteList} from "../../../common/ListUtil";
import fs from "fs";
import {FileUtil} from "../file/FileUtil";
const { spawn } = require('child_process');
import WebSocket from "ws";
import {data_common_key} from "../data/data_type";
import {SystemUtil} from "./sys.utl";

import {withLock} from "../../../common/lock";
const systemd_key = data_common_key.systemd_key;

let  spawnChild = getProcessAddon();
const processWssSet = new Set<Wss>();
let jobInterval: any = null;
let result_list: any = [];
let service_names:string ="";
let pid_name_map__ = new Map();

// 单元名白名单：与 restart/enable/delete 里已有校验保持一致
const UNIT_NAME_RE = /^[a-zA-Z0-9_.@-]+$/;
function check_unit_name(name: string): string {
    if (!name || !UNIT_NAME_RE.test(name)) {
        throw "error unit name";
    }
    return name;
}

//  这个只能用于linux系统
export class SysSystemdService {
    public  async getAllSystemd() {
        const stdoutlist = (await SystemUtil.execAsync(`systemctl list-units --type=service --all --output=json`)).toString();
        return  JSON.parse(stdoutlist);
    }
    public getAllInsideSystemd() {
        return DataUtil.get(systemd_key) ?? [];
    }
    public async addSystemd(unit_name:string) {
        check_unit_name(unit_name);
        const names:string[] = DataUtil.get(systemd_key) ?? [];
        for (const name of names) {
            if (name === unit_name) {
                return;
            }
        }
        names.push(unit_name);
        this.hand_names(names);
    }

    private hand_names(names:string[] ) {
        DataUtil.set(systemd_key,names);
        service_names = names.join(" ");
        this.getSytemdPids(names).then(data=>{
            const {pids,pid_name_map} = data;
            pid_name_map__ = pid_name_map;
            spawnChild.pids("systemd",pids);
        }).catch(e=>{
            console.log(e);
        })
    }
    public async deleteSystemd(unit_name:string) {
        check_unit_name(unit_name);
        const names:string[] = DataUtil.get(systemd_key) ?? [];
        deleteList(names,value=>value === unit_name);
        this.hand_names(names);
    }

    // 每次都要重新获取，因为进程重新启动以后，pid会更改
    private async getSytemdPids(serviceNames:string[]) {
        const pid_name_map = new Map();
        const not_pid_names:string[] = [];
        const pids:number[] = [];
        const patterns = serviceNames.map(value => {
            value = value.trim();
            const pattern = value.endsWith(".service") ? value : value + ".service";
            check_unit_name(pattern);
            return pattern;
        });
        // 不经 shell：整表拉回来后在 JS 里按原 grep -E 的语义过滤
        const list_out = await SystemUtil.execAsyncArgv("systemctl", ["list-units", "--type=service", "--all", "--no-pager"]);
        const stdoutlist = list_out.split("\n").filter(line => patterns.some(p => line.includes(p))).join("\n");
        // 获取找到的服务列表
        const services = stdoutlist.split('\n').filter(line => line);
        for (const service of services) {
            const list = service.split(/\s+/);
            // 提取服务名称
            let serviceName;
            // const serviceName = list.find(value => !!value); // 第一个不为空的元素
            for (let i=0;i<list.length;i++) {
                if (i>1) {
                    break;
                }
                const item = list[i];
                for (const name of serviceNames) {
                    if (item.includes(name)) {
                        serviceName = item;
                        break;
                    }
                }
                if (serviceName) {
                    break;
                }
            }
            if (!serviceName) {
                return;
            }
            const stdoutpid = (await SystemUtil.execAsyncArgv("systemctl", ["show", check_unit_name(serviceName), "--property=MainPID"])).toString();
            // 提取并显示 PID
            const pid = stdoutpid.split('=')[1].trim();
            if (pid && pid !== '0') {
                const id = parseInt(pid);
                pids.push(id);
                pid_name_map.set(id,serviceName);
            } else {
                not_pid_names.push(serviceName);
            }
        }
        return {pids,pid_name_map,not_pid_names};
    }

    private clear() {
        spawnChild.close("systemd");
        if (jobInterval) {
            clearInterval(jobInterval);
            jobInterval = null;
        }
        processWssSet.clear();
    }

    async systemdGet(data:WsData<any>) {
        processWssSet.add(data.wss as Wss);
        if (jobInterval) {
            return;
        }
        const names:string[] = DataUtil.get(systemd_key) ?? [];
        if (names.length === 0) {
            return;
        }
        service_names = names.join(" ");
        const {pids,pid_name_map,not_pid_names} = await this.getSytemdPids(names);
        pid_name_map__ = pid_name_map;
        spawnChild.on("systemd",(data) => {
            if (!Array.isArray(data)) {
                return;
            }
            const list:any[] = [];
            for (const process of data) {
                // ID name USER MEM CPU 最后再添加状态
                list.push([process.id,
                    pid_name_map__.get(process.id),
                    process.name,
                    process.user_name,
                    process.mem,
                    process.cpu?process.cpu.toFixed(2):0]);
            }
            for (const item of not_pid_names) {
                list.push([
                    0,
                    item,
                    "",
                    "",
                    0,
                    0
                ])
            }
            result_list = list;
            if (processWssSet.size === 0) {
                this.clear();
            }
        },pids);
    }
    private async pushInfo(wss: Wss, results: any,avtives:string[] ) {
        const r_list = [];
        results.forEach((list:any[], index) => {
            if(!avtives[index]) {
                return;
            }
            const list_p = [...list];
            const status = avtives[index].trim();
            list_p.push(status);
            r_list.push(list_p);
        });
        const result = new WsData<SysPojo>(CmdType.systemd_inside_getting);
        result.context = r_list;
        if (wss.ws.readyState ===WebSocket.CLOSED) {
            throw "断开连接";
        }
        wss.sendData(result.encode())
    }
    async systemdInsideGet(data:WsData<any>) {
        await this.systemdGet(data);
        if(!service_names) {
            return;
        }
        if (!jobInterval) {
            (data.wss as Wss).setClose(()=>{
                clearInterval(jobInterval);
                jobInterval = null;
                this.clear();
            })
            const job = withLock(async () => {
                if (processWssSet.size === 0) {
                    clearInterval(jobInterval);
                    jobInterval = null;
                    this.clear();
                    return;
                }
                const stdoutlist = (await SystemUtil.execAsyncArgv("systemctl", ["is-active", ...service_names.split(" ")])).toString();
                const avtives:string[] = stdoutlist.trim().split('\n');
                for (const wss of processWssSet.values()) {
                    try {
                        await this.pushInfo(wss, result_list,avtives);
                    } catch (e) {
                        console.log('systemd推送失败systemd',e)
                        if (wss) {
                            wss.ws.close();
                            processWssSet.delete(wss);
                        }
                    }
                }
            })
            await job()
            jobInterval = setInterval(job, 1000);
        }
    }


    async get_systemd_context(name:string) {
        check_unit_name(name);
        const sdtout = (await SystemUtil.execAsyncArgv("systemctl", ["show", name, "--property=FragmentPath"])).toString();
        const filePath = sdtout.split("=")[1].replaceAll("\n","");
        const buffer = fs.readFileSync(filePath);
        return {
            context:buffer.toString(),
            path:filePath
        };
    }

    // 保存 systemd 服务文件内容
    // path 是前端通过 systemd/get/context 接口拿到的系统绝对路径（如 /etc/systemd/system/xxx.service），
    // 这里直接用它 + 项目里的 FileUtil 写入（不做任何提权操作）。
    // 如果当前运行用户对目标文件没有写权限，fs.promises.writeFile 会直接抛出
    // EACCES/EPERM/ENOENT 错误，此时就不执行写入，由上层报错。
    async save_sys_systemd(path:string, context:string) {
        // 只允许保存 systemd 服务文件，且必须是绝对路径，防止越权写任意文件
        if (!path.startsWith("/") || !path.endsWith(".service")) {
            throw "error path";
        }
        // 不做提权，按现有权限直接写；没有权限会直接抛错，由上层处理
        await FileUtil.writeFileSync(path, context);
        // 与 enable/delete 保持一致用 sudo：非 root 运行 filecat 时，
        // 普通用户的 daemon-reload 会因权限不足失败
        try {
            await SystemUtil.execAsync(`sudo systemctl daemon-reload`);
        } catch (e) {
            // 已是 root 时 sudo 不存在/免密失败，退化为直接执行
            await SystemUtil.execAsync(`systemctl daemon-reload`);
        }
    }

    /**
     * 重启服务，让新写入的配置（ExecStart / Environment 等）真正生效。
     * daemon-reload 只重新读取单元定义，不会重启已在运行的进程，
     * 所以编辑保存后必须显式 restart 才会应用。
     */
    async restart_sys_systemd(name:string) {
        if (!name || !/^[a-zA-Z0-9_.@-]+$/.test(name)) {
            throw "error unit name";
        }
        await SystemUtil.execAsyncArgv("sudo", ["systemctl", "restart", name]);
    }

    // 对系统上的 systemd 服务设置开机自启并立即启动（新建服务后调用）
    async enable_sys_systemd(name:string) {
        if (!name || !/^[a-zA-Z0-9_.@-]+$/.test(name)) {
            throw "error unit name";
        }
        await SystemUtil.execAsyncArgv("sudo", ["systemctl", "enable", name]);
        await SystemUtil.execAsyncArgv("sudo", ["systemctl", "start", name]);
    }


    async delete_sys_systemd(name:string) {
        if (!name || !/^[a-zA-Z0-9_.@-]+$/.test(name)) {
            throw "error unit name";
        }
        // 复用 get_systemd_context 已有的绝对路径获取逻辑
        const filePath = (await this.get_systemd_context(name)).path;
        await SystemUtil.execAsyncArgv("sudo", ["systemctl", "stop", name]);
        await SystemUtil.execAsyncArgv("sudo", ["systemctl", "disable", name]);
        await SystemUtil.execAsyncArgv("sudo", ["rm", filePath]);
        await SystemUtil.execAsync(`sudo systemctl daemon-reload`);
        await SystemUtil.execAsync(`sudo systemctl reset-failed`);
        await this.deleteSystemd(name);
    }


    async systemd_logs_get(data: WsData<any>) {
        // const socketId = (data.wss as Wss).id;
        const pojo = data.context;
        check_unit_name(pojo.unit_name);
        let exec;
        try {
            // 创建
            exec = spawn('journalctl', ['-u', `${pojo.unit_name}`, '-f', '-n', 1000]);
            exec.stdout.on('data', (eData) => {
                const result = new WsData<SysPojo>(CmdType.systemd_logs_getting);
                result.context = eData.toString();
                (data.wss as Wss).sendData(result.encode())
            });
            exec.stderr.on('data', (eData) => {
                const result = new WsData<SysPojo>(CmdType.systemd_logs_getting);
                result.context = eData.toString();
                (data.wss as Wss).sendData(result.encode())
            });
            exec.on('close', (code) => {
                if (exec) {
                    console.log('意外断开exec systemd');
                    exec.kill();
                }
                (data.wss as Wss).ws.close();
            });
            (data.wss as Wss).ws.on('close', function close() {
                if (exec) {
                    console.log('意外断开exec  systemd');
                    exec.kill();
                }
                (data.wss as Wss).ws.close();
            });
        } catch (ex) {
            if (exec) {
                console.log('意外断开exec systemd');
                exec.kill();
                (data.wss as Wss).ws.close();
            }
        }

    }



}
export const systemd = new SysSystemdService();