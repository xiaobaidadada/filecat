import fs from "fs";
import {FileUtil} from "./FileUtil";

const chokidar = require('chokidar');

/** 订阅回调：file_path 为变化的文件绝对路径，data 为本次新增的字节内容 */
export type file_watch_listener = (file_path: string, data: Buffer) => void;

interface watch_entry {
    watcher: any;
    // 已读到的字节位置，watcher 只推这里之后的新内容
    offset: number;
    listeners: Set<file_watch_listener>;
    size: number;
}

/**
 * 文件变更监听：同一个文件只开一个 chokidar watcher，
 * 多个订阅者通过事件回调共享，最后一个订阅者退出时关闭 watcher。
 */
export class FileWatchService {
    private entries = new Map<string, watch_entry>();

    /** 订阅文件变化，返回取消订阅函数；重复调用不会重复创建 watcher */
    public subscribe(file_path: string, listener: file_watch_listener): () => void {
        let entry = this.entries.get(file_path);
        if (!entry) {
            entry = this.create_entry(file_path);
            this.entries.set(file_path, entry);
        }
        entry.listeners.add(listener);
        const current = entry;
        return () => {
            current.listeners.delete(listener);
            if (current.listeners.size === 0) {
                current.watcher.close();
                this.entries.delete(file_path);
            }
        };
    }

    /** 取文件当前已读到的字节位置，新订阅者从这里开始接收新内容 */
    public offset_of(file_path: string): number {
        return this.entries.get(file_path)?.offset ?? 0;
    }

    /** 关闭某个文件的监听 */
    public close(file_path: string) {
        const entry = this.entries.get(file_path);
        if (!entry) return;
        entry.watcher.close();
        this.entries.delete(file_path);
    }

    public close_all() {
        for (const entry of this.entries.values()) {
            entry.watcher.close();
        }
        this.entries.clear();
    }

    private create_entry(file_path: string): watch_entry {
        const entry: watch_entry = {
            watcher: chokidar.watch(file_path, {persistent: true, usePolling: true}),
            offset: 0,
            listeners: new Set(),
            size: 0,
        };
        // 初始化时把 offset 对齐到当前文件大小，只推之后新增的内容
        try {
            entry.size = fs.statSync(file_path).size;
            entry.offset = entry.size;
        } catch (e) {
            // 文件暂时读不到时保持 0，等 change 事件再算
        }
        entry.watcher.on('change', async () => {
            try {
                const stats = await FileUtil.statSync(file_path);
                if (stats.size <= entry.size) return;
                const start = entry.size;
                const length = stats.size - start;
                entry.size = stats.size;
                if (!length || length <= 0) return;
                const handle = await fs.promises.open(file_path, 'r');
                const buffer = Buffer.alloc(length);
                try {
                    await handle.read(buffer, 0, length, start);
                } finally {
                    await handle.close();
                }
                entry.offset = entry.size;
                for (const listener of [...entry.listeners]) {
                    try {
                        listener(file_path, buffer);
                    } catch (e) {
                        console.error('file watch listener error', e);
                    }
                }
            } catch (e) {
                console.error('file watch change error', e);
            }
        });
        entry.watcher.on('error', () => {
            entry.watcher.close();
            this.entries.delete(file_path);
        });
        return entry;
    }
}

export const fileWatchService = new FileWatchService();
