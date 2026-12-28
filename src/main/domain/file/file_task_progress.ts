import {WsUtil} from "../../../common/frame/ws.server";
import {CmdType, WsData} from "../../../common/frame/WsData";
import {
    file_task_item,
    file_task_progress_pojo,
    file_task_status,
    file_task_type
} from "../../../common/req/file.req";
import {file_clipboard_service} from "./file_clipboard.service";

/**
 * 批量文件任务的进度推送。
 *
 * 操作本身走 HTTP，进度只是旁路通知：没有 WS 连接的用户照样能完成操作，
 * 有 WS 连接的用户能实时看到进度。所以这里从不抛错、从不阻塞。
 *
 * 目录会被递归展开，所以 total 在运行中可能变大：先扫到的部分先报，
 * 后续扫描补进 total，前端进度条自动回退一点再往前走。
 */
export class file_task_progress {
    /** 运行中的任务，key 是 task_id。用户刷新页面后靠它继续接收推送。 */
    private static running_map = new Map<string, file_task_progress>();

    private pojo: file_task_progress_pojo;
    private last_push = 0;
    /** 已完成的字节数，用于算速度 */
    private done_bytes = 0;
    private last_bytes = 0;
    private last_time = Date.now();

    constructor(private token: string,
                private user_id: string,
                type: file_task_type,
                total: number,
                task_id: string = `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`) {
        this.pojo = {
            task_id,
            type,
            status: file_task_status.running,
            done: 0,
            total,
            current: "",
            failed: [],
            skipped: [],
            speed: 0,
        };
        file_task_progress.running_map.set(task_id, this);
        this.push(true);
    }

    get id() {
        return this.pojo.task_id;
    }

    /** 任务是否已被取消，处理循环每步都要查一次 */
    get is_cancelled() {
        return this.pojo.status === file_task_status.cancel;
    }

    /** 取消某个任务，只有本人的任务能取消 */
    static cancel(task_id: string, user_id: string): boolean {
        const task = file_task_progress.running_map.get(task_id);
        if (!task || task.user_id !== user_id) {
            return false;
        }
        task.pojo.status = file_task_status.cancel;
        task.pojo.speed = 0;
        task.push(true);
        file_task_progress.running_map.delete(task_id);
        return true;
    }

    /** 把该用户还在跑的任务全推一遍，前端刷新/重连后能立刻拿到进度 */
    static push_all_for(user_id: string) {
        for (const task of file_task_progress.running_map.values()) {
            if (task.user_id === user_id) {
                task.push(true);
            }
        }
    }

    /** 任务结束（完成或取消）后从运行表里摘掉 */
    private unregister() {
        file_task_progress.running_map.delete(this.pojo.task_id);
    }

    /** 扫描阶段知道了新的总数，直接更新 */
    set_total(total: number) {
        if (total > this.pojo.total) {
            this.pojo.total = total;
        }
    }

    /** 又扫到一个文件，总数 +1 */
    add_total(n = 1) {
        this.pojo.total += n;
    }

    start(name: string) {
        this.pojo.current = name;
        this.push(true);
    }

    /**
     * 处理成功，bytes 用于算速度。
     *
     * 目录是边遍历边发现的，开工时只知道顶层有几个条目，
     * 所以每处理完一个就把 total 往上加，让总数最终等于真实文件数。
     */
    ok(bytes = 0) {
        this.pojo.done++;
        this.pojo.total = Math.max(this.pojo.total, this.pojo.done);
        this.done_bytes += bytes;
        this.push(false);
    }

    skip(name: string) {
        this.pojo.done++;
        this.pojo.total = Math.max(this.pojo.total, this.pojo.done);
        this.pojo.skipped.push(name);
        this.pojo.current = name;
        this.push(false);
    }

    fail(name: string, error: string) {
        this.pojo.done++;
        this.pojo.total = Math.max(this.pojo.total, this.pojo.done);
        this.pojo.failed.push({name, result: "fail", error} as file_task_item);
        this.pojo.current = name;
        this.push(true);
    }

    finish() {
        // 已取消的任务保持 cancel 状态，不能被覆盖成 done
        if (this.pojo.status !== file_task_status.cancel) {
            this.pojo.status = file_task_status.done;
        }
        this.pojo.current = "";
        this.pojo.speed = 0;
        this.push(true);
        this.unregister();
        file_clipboard_service.del(this.user_id);
    }

    /**
     * 推送进度。
     * 逐文件推送太频繁会让大目录刷屏，所以按时间节流 200ms，
     * 开始/失败/结束强制推送。速度按最近一个窗口的字节增量算。
     */
    private push(force: boolean) {
        const now = Date.now();
        const elapsed = now - this.last_time;
        if (elapsed >= 500) {
            this.pojo.speed = Math.round((this.done_bytes - this.last_bytes) * 1000 / elapsed);
            this.last_bytes = this.done_bytes;
            this.last_time = now;
        }
        if (!force && now - this.last_push < 200) {
            return;
        }
        this.last_push = now;
        const wss_list = WsUtil.get_all_wss_by_token(this.token);
        if (wss_list.length === 0) {
            return;
        }
        const data = new WsData<any>(CmdType.file_task_progress);
        data.context = this.pojo;
        const encode_data = data.encode();
        for (const wss of wss_list) {
            try {
                wss.sendData(encode_data);
            } catch (e) {
                // 单个连接发送失败不影响任务本身
            }
        }
    }
}
