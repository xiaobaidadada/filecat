import {UserData} from "../../../common/req/user.req";
import {userService} from "./user.service";

/**
 * 登录失败锁定：状态保存在用户对象上（login_lock_ms 失败次数 / login_lock_until 锁定截止时间戳）
 * 锁定按账号生效，服务重启后仍然有效
 */
export class LoginLockService {

    /** 是否可以继续登录；返回剩余锁定毫秒数，0 表示未锁定 */
    static locked_ms(username: string): number {
        const user = this.find_user(username);
        if (!user || !user.login_lock_until) return 0;
        const left = user.login_lock_until - Date.now();
        return left > 0 ? left : 0;
    }

    /** 记录一次登录失败，达到 max_fail 就锁定 lock_minutes 分钟 */
    static record_fail(username: string, max_fail: number, lock_minutes: number) {
        if (!max_fail || max_fail <= 0) return;
        const user = this.find_user(username);
        if (!user) return;
        user.login_lock_ms = (user.login_lock_ms ?? 0) + 1;
        if (user.login_lock_ms >= max_fail) {
            user.login_lock_until = Date.now() + lock_minutes * 60 * 1000;
            user.login_lock_ms = 0;
        }
        userService.only_update_user_data(user.id, {login_lock_ms: user.login_lock_ms, login_lock_until: user.login_lock_until} as UserData);
    }

    /** 登录成功后清除失败记录 */
    static clear(username: string) {
        const user = this.find_user(username);
        if (!user) return;
        if (!user.login_lock_ms && !user.login_lock_until) return;
        user.login_lock_ms = 0;
        user.login_lock_until = 0;
        userService.only_update_user_data(user.id, {login_lock_ms: 0, login_lock_until: 0} as UserData);
    }

    /** 手动解锁，立即恢复登录 */
    static unlock(username: string) {
        this.clear(username);
    }

    /** 批量查询锁定状态：username -> 剩余锁定毫秒数 */
    static get_locked_map(): Record<string, number> {
        const result: Record<string, number> = {};
        const now = Date.now();
        for (const user of userService.get_user_list()) {
            const until = user.login_lock_until;
            if (!until) continue;
            const left = until - now;
            if (left > 0) {
                result[user.username] = left;
            }
        }
        return result;
    }

    private static find_user(username: string): UserData | null {
        try {
            return userService.get_user_info_by_username(username);
        } catch (e) {
            return null;
        }
    }
}
