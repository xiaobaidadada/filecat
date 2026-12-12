import {file_clipboard_pojo} from "../../../common/req/user.req";

/**
 * 复制/剪切剪贴板，按用户存在内存里，不落盘。
 * 存文件系统绝对路径，切换根目录、刷新页面都能继续粘贴。
 */
export class file_clipboard_service {

    private static clipboard_map = new Map<string, file_clipboard_pojo>();

    public static get(user_id: string): file_clipboard_pojo {
        let item = file_clipboard_service.clipboard_map.get(user_id);
        if (!item) {
            item = {path_list: [], is_cut: false};
            file_clipboard_service.clipboard_map.set(user_id, item);
        }
        return item;
    }

    /** path_list 为空等于清空剪贴板 */
    public static set(user_id: string, path_list: string[], is_cut: boolean) {
        file_clipboard_service.clipboard_map.set(user_id, {path_list, is_cut});
    }

    public static del(user_id: string) {
        file_clipboard_service.clipboard_map.delete(user_id);
    }
}
