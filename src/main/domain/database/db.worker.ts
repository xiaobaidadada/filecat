import path from "path";
import fs from "fs";
import {register_threads_worker_handler} from "../../threads/threads.work";
import {threads_msg_type} from "../../threads/threads.type";
import {get_bin_dependency} from "../bin/get_bin_dependency";
import {DbUtil} from "./DbUtil";

/** 当前子线程打开的数据库连接 */
let db: any = null;
let db_path_now = "";

/** 在子线程打开 sqlite，并把所有表建好 */
function get_db(db_path: string) {
    if (db && db_path_now === db_path) {
        return db;
    }
    const Database = get_bin_dependency("better-sqlite3", false) as any;
    if (typeof Database !== "function") {
        return null;
    }
    fs.mkdirSync(path.dirname(db_path), {recursive: true});
    db = new Database(db_path);
    db.pragma("journal_mode = WAL");
    db_path_now = db_path;
    for (const sql of DbUtil.table_sql_list) {
        db.exec(sql);
    }
    return db;
}

/** 主线程发来的数据库操作：{op, sql, params, db_path} */
register_threads_worker_handler(threads_msg_type.db_query, async (msg) => {
    const {op, sql, params = [], db_path} = msg.data;
    const conn = get_db(db_path);
    if (!conn) {
        throw new Error("better-sqlite3 is not available");
    }
    if (op === "exec") {
        conn.exec(sql);
        return null;
    }
    if (op === "run") {
        return conn.prepare(sql).run(...params);
    }
    if (op === "get") {
        return conn.prepare(sql).get(...params) ?? null;
    }
    if (op === "all") {
        return conn.prepare(sql).all(...params);
    }
    throw new Error(`unknown db op: ${op}`);
});
