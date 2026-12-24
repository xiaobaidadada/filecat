import {DbUtil} from "../database/DbUtil";

/** 图书阅读进度表的行结构 */
export type ebook_progress_row = {
    id?: number,
    user_id: string,
    file_path: string,
    location: string,
    update_time: number,
};

class EbookProgressService {
    /** 保存某用户某本书的阅读位置，已存在则覆盖并刷新时间戳；超过上限时删掉最旧的 */
    public async save_progress(user_id: string, file_path: string, location: string, max_book_num: number) {
        await DbUtil.run(
            `INSERT INTO ebook_progress (user_id, file_path, location, update_time)
             VALUES (?, ?, ?, ?)
             ON CONFLICT(user_id, file_path)
             DO UPDATE SET location = excluded.location, update_time = excluded.update_time`,
            user_id, file_path, location, Date.now()
        );
        // 全表只保留最近更新的 max_book_num 条，异步清理不阻塞保存
        this.clean_overflow(max_book_num);
    }

    /** 全表超过 max_book_num 条时删掉最旧的，后台执行不阻塞调用方 */
    private async clean_overflow(max_book_num: number) {
        try {
            const count_row = await DbUtil.get<{ total: number }>(`SELECT COUNT(*) AS total FROM ebook_progress`);
            const total = count_row?.total ?? 0;
            if (total <= max_book_num) {
                return;
            }
            await DbUtil.run(
                `DELETE FROM ebook_progress WHERE id NOT IN (
                    SELECT id FROM ebook_progress ORDER BY update_time DESC LIMIT ?
                )`,
                max_book_num
            );
        } catch (e) {
            console.error("清理阅读进度失败", e);
        }
    }

    /** 取某用户某本书的阅读进度，没有则返回 undefined */
    public async get_progress(user_id: string, file_path: string): Promise<ebook_progress_row | undefined> {
        return await DbUtil.get<ebook_progress_row>(
            `SELECT * FROM ebook_progress WHERE user_id = ? AND file_path = ?`,
            user_id, file_path
        );
    }
}

export const ebookProgressService = new EbookProgressService();
