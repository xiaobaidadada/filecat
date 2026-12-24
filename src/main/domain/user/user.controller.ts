import {Body, Get, JsonController, Post, Req} from "routing-controllers";
import {
    UserAuth,
    UserBaseInfo,
    UserData,
    UserLogin,
    ComprehensiveSortRule,
    user_private_attr_req,
    USER_PRIVATE_ATTR_FIELDS
} from "../../../common/req/user.req";
import {MountColorItem, SqlPresetItem} from "../../../common/req/setting.req";
import {AuthFail, Fail, Sucess} from "../../../common/Result";
import {Cache} from "../../other/cache";
import {generateSaltyUUID} from "../../../common/StringUtil";
import {hash_string} from "./user.hash";
import {userService} from "./user.service";
import {getSys} from "../shell/shell.service";
import {settingService} from "../setting/setting.service";
import {Request} from "express";
import {Http_controller_router} from "../../../common/req/http_controller_router";
import {Env} from "../../../common/node/Env";
import {HttpRequest} from "../../../common/node/http";
import {ai_agentService} from "../ai_agent/ai_agent.service";
import {CommonUtil} from "../../../common/common.util";
import {mdThemeService} from "../setting/md_theme.service";
import {withLock} from "../../../common/lock";
import {file_clipboard_service} from "../file/file_clipboard.service";
import {LoginLockService} from "./login_lock.service";

interface UserLoginData {
    username: string;
    id: string;
}

@JsonController("/user")
export class UserController {



    @Post('/login')
    async login(@Body() user: UserLogin, @Req() req: Request) {
        try {
            // 超级用户账号 会自动生成 不再读取环境变量内的 如果用户忘记密码 可以修改环境变量文件 reset_root_password 然后重启服务器 （安全需要用户保证环境变量文件不会被修改)
            // const username = DataUtil.get(data_common_key.username) as string;
            // 只用于第一次登录 或者token 过期了
            // 登录失败次数超限后，在锁定期内拒绝登录
            const locked_ms = LoginLockService.locked_ms(user.username);
            if (locked_ms > 0) {
                const minutes = Math.ceil(locked_ms / 60000);
                await CommonUtil.sleep_lock_key('-', 1000);
                return AuthFail(`登录失败次数过多，请 ${minutes} 分钟后再试`);
            }
            const user_data = userService.get_user_info_by_username(user.username);
            // 插件注册的登录鉴权回调（替代旧版「自定义登录 auth」）：任一插件返回 true 即放行
            const login_auth_list = settingService.get_plugin_login_auth();
            for (const item of login_auth_list) {
                try {
                    const result = await item.handler(req.headers, req);
                    if (result) {
                        const uuid = generateSaltyUUID();
                        const cache: UserLoginData = {username: user_data.username, id: user_data.id};
                        const token = Cache.issue_token(user_data.id, uuid, cache);
                        LoginLockService.clear(user.username);
                        await CommonUtil.sleep_lock_key(user.username, 1000 * CommonUtil.random01())
                        return Sucess(token)
                    }
                } catch (e) {
                    console.log(e)
                }
                // 返回 false 或出错则继续尝试正常的密码登录
            }

            // const password_hash = DataUtil.get(data_common_key.password_hash) as string;

            if (!!user_data && hash_string(user.password) === user_data.hash_password) {
                const uuid = generateSaltyUUID();
                const cache: UserLoginData = {username: user_data.username, id: user_data.id};
                const token = Cache.issue_token(user_data.id, uuid, cache);
                LoginLockService.clear(user.username);
                await CommonUtil.sleep_lock_key(user.username,1000*CommonUtil.random01())
                return Sucess(token)
            }

            // 密码不匹配，记录一次失败；达到配置上限就锁定
            const token_setting = settingService.getToken();
            LoginLockService.record_fail(user.username, token_setting?.login_max_fail, token_setting?.login_lock_minutes);

        } catch(err){
            await CommonUtil.sleep_lock_key("-",1000)
            console.log(err)
            return AuthFail('login error');
        }

        await CommonUtil.sleep_lock_key('-',1000)
        return AuthFail('login error');
    }




    // @Post('/language/save')
    // async languageSetting(@Body() req:{language:string},@Req()r) {
    //     const user_data = userService.get_user_info_by_token(r.headers.authorization);
    //     user_data.language = req.language
    //     await userService.save_user_info(user_data.id, user_data);
    //     return Sucess("1");
    // }

    start_server_time = Date.now();
    latest_version = process.env.version
    latest_count_time = Date.now();

    @Get("/userInfo/get")
    async getUserInfo(@Req() req: Request) {
        const pojo = new UserBaseInfo();
        // pojo.language = DataUtil.get(this.language)??"zh";
        pojo.sys = getSys();
        const list = await settingService.getSoftware();
        const map = {};
        for (const item of list) {
            map[item.id] = item;
        }
        pojo.sysSoftWare = map;
        pojo.runing_time_length = this.start_server_time;
        pojo.user_data = userService.get_safe_user_data(userService.get_user_info_by_username(Cache.getValue(req.headers.authorization).username));
        // 复制/剪切的剪贴板存内存，随用户信息下发，切根目录或刷新都能继续粘贴
        pojo.file_clipboard = file_clipboard_service.get(pojo.user_data.id);
        pojo.dir_user_upload_max_num = settingService.get_dir_upload_max_num();
        // pojo.watch = Env.watch
        pojo.sys_ai_is_open = ai_agentService.have_ai_open()
        pojo.docs_ai_is_open = ai_agentService.docs_switch_get()
        pojo.latest_version = process.env.version !== this.latest_version?this.latest_version: process.env.version;
        pojo.process_env_run_env = process.env.run_env as string
        pojo.sys_env = settingService.get_sys_env()
        pojo.ebook_setting = settingService.get_ebook_setting()
        // 解析后的 logo 地址，前端 Header 直接使用（避免前端重复判断前缀）
        pojo.logo_url = await settingService.get_logo_url();
        if(Date.now() - this.latest_count_time > 3000) {
            const registryUrl = settingService.get_version_check_url();
            HttpRequest.get(`${registryUrl}/filecat`,{},5000).then((res) => {
                if(res && typeof res === "object") {
                    this.latest_version = res["dist-tags"].latest;
                }
            }).catch(e=>{
                console.log(e)
            })
            this.latest_count_time = Date.now();
        }
        return Sucess(pojo);
    }

    // 退出登录，删除当前 token
    @Post('/logout')
    async logout(@Req() req: Request) {
        const token = req.headers.authorization;
        if (token) {
            Cache.deleteValue(token);
        }
        return Sucess("ok");
    }

    // 获取所有用户
    @Get('/all_users')
    all_users(@Req() req: Request) {
        userService.have_user_auth(req.headers.authorization, UserAuth.user_manage);
        const list = userService.get_user_list();
        // 附带每个用户被锁定的剩余毫秒数，前端据此显示解锁按钮
        const locked_map = LoginLockService.get_locked_map();
        for (const item of list) {
            item.lock_ms = locked_map[item.username] ?? 0;
        }
        return Sucess(list);
    }

    // 手动解锁：清除登录失败锁定，立即恢复登录
    @Post('/unlock_login')
    unlock_login(@Body() body: { username: string }, @Req() req: Request) {
        userService.have_user_auth(req.headers.authorization, UserAuth.user_manage);
        LoginLockService.unlock(body.username);
        return Sucess("");
    }

    // 创建用户
    @Post('/create_user')
    async create_user(@Body() user: UserData, @Req() req: Request) {
        userService.have_user_auth(req.headers.authorization, UserAuth.user_manage);
        if (!user.cwd) throw "cwd not found";
        await userService.create_user(user)
        return Sucess("");
    }

    // 修改保存用户
    @Post('/save_user')
    async save_user(@Body() user: UserData, @Req() req: Request) {
        userService.have_user_auth(req.headers.authorization, UserAuth.user_manage);
        if (user.password) {
            user.hash_password = hash_string(user.password);
            delete user.password;
            Cache.clear_user_token(user.id)
        }
        if (!user.cwd) throw "cwd not found";
        userService.check_same_user(user.username,user.id)
        await userService.save_user_info(user.id, user)
        file_clipboard_service.del(user.id)
        return Sucess("");
    }


    @Post('/updatePassword')
    async updatePassword(@Body() user: UserLogin, @Req() req) {
        userService.have_user_auth(req.headers.authorization, UserAuth.update_password);
        const user_data = userService.get_user_info_by_token(req.headers.authorization);
        const username = user.username
        const password = user.password
        const user_id =user_data.id
        if (!user_data) {
            throw "user data not found";
        }
        // if(user.username)
        // user_data.username = user.username;
        // user_data.hash_password = hash_string(user.password);
        userService.check_same_user(username,user_id)
        await userService.save_user_info(user_id, {
            username: username,
            hash_password: hash_string(password)
        } as UserData);
        return Sucess('ok');
    }

    // 用户隐私保存接口
    @Post(`/${Http_controller_router.user_save_private_attr}`)
    save_user_file_list_show_type(@Body() body: user_private_attr_req, @Req() req: Request) {
        const user_data = userService.get_user_info_by_token(req.headers.authorization);
        const user_id = user_data.id
        if (body.md_editor_theme !== undefined && body.md_editor_theme !== "") {
            // 非空主题必须真实存在，否则会存进一个不存在的主题名
            if (!mdThemeService.list().some(i => i.id === body.md_editor_theme)) {
                return Fail("主题不存在");
            }
        }
        const update: Partial<UserData> = {};
        for (const [key, pick] of Object.entries(USER_PRIVATE_ATTR_FIELDS)) {
            const value = pick(body);
            if (value !== undefined) {
                update[key] = value;
            }
        }
        if (Object.keys(update).length === 0) {
            return Fail("未知的保存字段");
        }
        userService.only_update_user_data(user_id, update as UserData);
        return Sucess("");
    }


    // 删除用户
    @Post('/delete_user')
    delete_user(@Body() user: UserData, @Req() req: Request) {
        userService.have_user_auth(req.headers.authorization, UserAuth.user_manage);
        userService.delete_user(user.username)
        return Sucess("");
    }


    @Get('/all_roles')
    all_roles(@Req() req: Request) {
        const token = req.headers.authorization;
        // 用户管理、角色管理任一权限即可读取角色列表
        const ok = userService.have_user_auth(token, UserAuth.user_manage, false)
            || userService.have_user_auth(token, UserAuth.role_manage, false);
        if (!ok) throw "no permission";
        return Sucess(userService.get_role_list());
    }

    // 已经绑定用户不允许删除
    @Post('/create_role')
    async create_role(@Body() user: UserData, @Req() req: Request) {
        userService.have_user_auth(req.headers.authorization, UserAuth.role_manage);
        await userService.create_role(user);
        return Sucess("1");
    }

    @Post('/delete_role')
    delete_role(@Body() body: { role_id: string }, @Req() req: Request) {
        userService.have_user_auth(req.headers.authorization, UserAuth.role_manage);
        userService.delete_role(body.role_id)
        return Sucess("1");
    }

    @Post('/save_role')
    async save_role(@Body() user: UserData, @Req() req: Request) {
        userService.have_user_auth(req.headers.authorization, UserAuth.role_manage);
        await userService.update_role(user)
        return Sucess("");
    }

}

