import {Body, Get, JsonController, Post, Req} from "routing-controllers";
import {UserAuth, UserBaseInfo, UserData, UserLogin, ComprehensiveSortRule} from "../../../common/req/user.req";
import {MountColorItem, SqlPresetItem} from "../../../common/req/setting.req";
import {AuthFail, Fail, Sucess} from "../../other/Result";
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
                await CommonUtil.sleep_lock_key(user.username,1000*CommonUtil.random01())
                return Sucess(token)
            }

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
        pojo.dir_user_upload_max_num = settingService.get_dir_upload_max_num();
        // pojo.watch = Env.watch
        pojo.sys_ai_is_open = ai_agentService.have_ai_open()
        pojo.docs_ai_is_open = ai_agentService.docs_switch_get()
        pojo.latest_version = process.env.version !== this.latest_version?this.latest_version: process.env.version;
        pojo.process_env_run_env = process.env.run_env as string
        pojo.sys_env = settingService.get_sys_env()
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
        return Sucess(userService.get_user_list());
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
        return Sucess("");
    }


    @Post('/updatePassword')
    async updatePassword(@Body() user: UserLogin, @Req() req) {
        userService.have_user_auth(req.headers.authorization, UserAuth.update_password);
        const user_data = userService.get_user_info_by_user_id(user.user_id);
        if (!user_data) {
            throw "user data not found";
        }
        // if(user.username)
        // user_data.username = user.username;
        // user_data.hash_password = hash_string(user.password);
        userService.check_same_user(user.username,user.user_id)
        await userService.save_user_info(user.user_id, {
            username: user.username,
            hash_password: hash_string(user.password)
        } as UserData);
        return Sucess('ok');
    }

    // 用户隐私保存接口
    @Post(`/${Http_controller_router.user_save_private_attr}`)
    save_user_file_list_show_type(@Body() body: {
        type: string,
        is_file_list_type?: boolean,
        is_dir_list_type?: boolean,
        not_pre_show_image?: boolean,
        is_pagination_mode?: boolean,
        is_file_show_type?: boolean,
        is_file_list_stat?: boolean, // 是否更新文件列表状态信息开关
        is_file_list_zoom?: boolean,
        is_sql_preset?: boolean,
        sql_preset_list?: SqlPresetItem[],
        is_mount_color?: boolean, // 是否更新挂载标识色预设
        mount_color_list?: MountColorItem[],
        is_search_exclude?: boolean, // 是否更新深度搜索的忽略名字
        search_exclude_names?: string[],
        is_md_theme?: boolean, // 是否更新 md 编辑器个人主题
        md_editor_theme?: string,
        is_ai_chat_zoom?: boolean, // 是否更新 ai 聊天记录缩放比例
        ai_chat_zoom?: number,
        is_editor_auto_save?: boolean, // 是否更新编辑器自动保存配置
        editor_auto_save?: {enable: boolean, interval: number, editors: string[]},
        is_comprehensive_sort?: boolean, // 是否更新综合排序的优先级配置
        comprehensive_sort?: ComprehensiveSortRule[],
        value?:any,
    }, @Req() req: Request) {
        const user_data = userService.get_user_info_by_token(req.headers.authorization);
        const user_id = userService.get_user_id(user_data.username);
        if (body.is_dir_list_type) {
            userService.only_update_user_data(user_id, {dir_show_type: body.type} as UserData);
        } else if (body.not_pre_show_image !== undefined) {
            userService.only_update_user_data(user_id, {not_pre_show_image: body.not_pre_show_image} as UserData);
        } else if (body.is_pagination_mode) {
            userService.only_update_user_data(user_id, {file_list_pagination_mode: body.type} as UserData);
        } else if(body.is_file_show_type) {
            userService.only_update_user_data(user_id, {file_time_show_type: body.type} as UserData);
        } else if(body.is_file_list_stat) {
            userService.only_update_user_data(user_id, {file_list_stat: body.type !== "file_list_stat_off"} as UserData);
        } else if(body.is_file_list_zoom) {
            userService.only_update_user_data(user_id, {file_list_zoom: body.value} as UserData);
        } else if(body.is_sql_preset) {
            userService.only_update_user_data(user_id, {sql_preset_list: body.sql_preset_list} as UserData);
        } else if(body.is_mount_color) {
            userService.only_update_user_data(user_id, {mount_color_list: body.mount_color_list} as UserData);
        } else if(body.is_search_exclude) {
            userService.only_update_user_data(user_id, {search_exclude_names: body.search_exclude_names} as UserData);
        } else if(body.is_md_theme) {
            // 空串表示跟随系统设置里的主题；非空必须是真实存在的主题，
            // 否则会存进一个不存在的主题名，之后切主题既没样式、菜单里也高亮不出来。
            const theme = body.md_editor_theme ?? "";
            if (theme && !mdThemeService.list().some(i => i.id === theme)) {
                return Fail("主题不存在");
            }
            userService.only_update_user_data(user_id, {md_editor_theme: theme} as UserData);
        } else if(body.is_ai_chat_zoom) {
            userService.only_update_user_data(user_id, {ai_chat_zoom: body.ai_chat_zoom} as UserData);
        } else if(body.is_editor_auto_save) {
            userService.only_update_user_data(user_id, {editor_auto_save: body.editor_auto_save} as UserData);
        } else if(body.is_comprehensive_sort) {
            userService.only_update_user_data(user_id, {comprehensive_sort: body.comprehensive_sort} as UserData);
        } else {
            userService.only_update_user_data(user_id, {file_list_show_type: body.type} as UserData);
        }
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
        // 查看角色的权限还是有的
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

