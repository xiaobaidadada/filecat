import path from "path";
import {Env} from "../../../common/node/Env";
import {ThreadsFilecat, start_worker_threads} from "../../threads/filecat/threads.filecat";
import {threads_msg_type} from "../../threads/threads.type";

/**
 * 全局 SQLite 数据库（better-sqlite3），文件固定在 Env.work_dir/filecat.db。
 * 实际的 sqlite 打开和查询都在 work 子线程（db.worker.ts）里执行，
 * 避免 HDD 上慢查询堵塞主线程，主线程只 await 结果。
 */
export class DbUtil {
    /** 全库所有表（不管功能是否启用都保证存在），子线程打开数据库时统一建表 */
    public static table_sql_list: string[] = [
        // 图书阅读进度
        `CREATE TABLE IF NOT EXISTS ebook_progress (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            user_id TEXT NOT NULL,
            file_path TEXT NOT NULL,
            location TEXT NOT NULL,
            update_time INTEGER NOT NULL,
            UNIQUE(user_id, file_path)
        );`,
    ];

    /** 发给子线程执行，等待结果 */
    private static post(op: "exec" | "run" | "get" | "all", sql: string, params: any[] = []): Promise<any> {
        start_worker_threads();
        const db_path = path.join(Env.work_dir, "filecat.db");
        return ThreadsFilecat.post(threads_msg_type.db_query, {op, sql, params, db_path}, 30000);
    }

    /** 执行建表等原始 SQL（可包含多条语句） */
    public static exec(sql: string): Promise<void> {
        return this.post("exec", sql);
    }

    /** 执行一条写语句并返回运行结果（受影响行数等） */
    public static run(sql: string, ...params: any[]): Promise<any> {
        return this.post("run", sql, params);
    }

    /** 查询单行，没有数据返回 undefined */
    public static async get<T>(sql: string, ...params: any[]): Promise<T | undefined> {
        const row = await this.post("get", sql, params);
        return row === null ? undefined : row as T;
    }

    /** 查询多行，没有数据返回空数组 */
    public static async all<T>(sql: string, ...params: any[]): Promise<T[]> {
        const rows = await this.post("all", sql, params);
        return rows ?? [];
    }
}
