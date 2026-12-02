import {ai_rebot_item} from "../../../../common/req/filecat.ai.pojo";
import {settingService} from "../../setting/setting.service";
import {QQBotConnection} from "./qqBot";
import {DingTalkBotConnection} from "./dingtalkBot";
import {WeComBotConnection} from "./wecomBot";
import {LarkBotConnection} from "./larkBot";

/** 统一的连接类型 */
export type BotConnection = QQBotConnection | DingTalkBotConnection | WeComBotConnection | LarkBotConnection;

class RobotService {
    // 按配置的 uuid 索引，增删改任意一条都不影响其它连接
    private connections = new Map<string, BotConnection>()

    /** 创建单个机器人连接（未启动） */
    private create_connection(item: ai_rebot_item): BotConnection {
        if (item.platform === 'dingtalk') {
            return new DingTalkBotConnection({...item});
        }
        if (item.platform === 'wecom') {
            return new WeComBotConnection({...item});
        }
        if (item.platform === 'lark') {
            return new LarkBotConnection({...item});
        }
        return new QQBotConnection({...item});
    }

    /** 启动一个连接，失败只记日志不影响其它机器人 */
    private start_connection(uuid: string, item: ai_rebot_item): void {
        console.log('[Rebot] 启动机器人:', item.name || uuid, '平台:', item.platform);
        const conn = this.create_connection(item);
        this.connections.set(uuid, conn);
        conn.start().catch(err => {
            console.error(`[Rebot] ${item.platform} 机器人启动失败:`, err);
        });
    }

    /** 停掉并移除一个连接 */
    private stop_connection(uuid: string): void {
        const conn = this.connections.get(uuid);
        if (!conn) return;
        conn.stop();
        this.connections.delete(uuid);
    }

    /** 重新加载所有机器人配置：全部关闭后按当前配置重建 */
    async reload(): Promise<void> {
        this.stopAll();
        const list = settingService.ai_rebot_setting().list || [];
        for (const item of list) {
            // 历史数据可能没有 uuid，跳过而不是用随机值兜底，避免每次重启都换连接标识
            if (!item.uuid || !item.open) continue;
            this.start_connection(item.uuid, item);
        }
    }

    /**
     * 只重建指定 uuid 的那一条配置，其它机器人的连接保持不动。
     *
     * 配置不存在或已关闭时只停不启。
     */
    async reload_one(uuid: string): Promise<void> {
        this.stop_connection(uuid);
        const list = settingService.ai_rebot_setting().list || [];
        const item = list.find(it => it.uuid === uuid);
        if (!item || !item.open) return;
        this.start_connection(uuid, item);
    }

    /** 只停止指定 uuid 的连接，用于删除配置 */
    stop_one(uuid: string): void {
        this.stop_connection(uuid);
    }

    getStatus(): ai_rebot_item[] {
        const list = settingService.ai_rebot_setting().list || [];
        return list.map(item => ({...item}));
    }

    stopAll(): void {
        for (const conn of this.connections.values()) {
            conn.stop();
        }
        this.connections.clear();
    }
}

export const robotService = new RobotService();
