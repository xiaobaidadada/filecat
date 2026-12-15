// 定义一个控制器
import {Body, Delete, Get, JsonController, Param, Post, Put, QueryParam, Req, Res} from "routing-controllers";
import {
    FileCompressPojo,
    FileTypeEnum,
    FileVideoFormatTransPojo,
    GetFilePojo,
    LogViewerPojo
} from "../../../common/file.pojo";
import {FileServiceImpl} from "./file.service";
import {file_clipboard_service} from "./file_clipboard.service";
import {Fail, Result, Sucess} from "../../other/Result";
import {
    cutCopyReq,
    file_deep_search_req,
    file_share_item,
    fileInfoReq,
    newFileReq,
    pasteReq,
    saveTxtReq,
    saveBinReq,
    WorkflowGetReq,
    WorkFlowRealTimeOneReq,
    WorkFlowRealTimeReq,
    WorkflowReq,
    ws_file_upload_req
} from "../../../common/req/file.req";
import {msg} from "../../../common/frame/router";
import {CmdType, WsData} from "../../../common/frame/WsData";
import {settingService} from "../setting/setting.service";
import {Request, Response} from 'express';
import {search_file, search_file_cancel} from "./search/file.search";
import {userService} from "../user/user.service";
import {UserAuth} from "../../../common/req/user.req";
import {workflowService} from "./workflow/workflow.service";
import {Wss} from "../../../common/frame/ws.server";
import path from "path";
import {FileUtil} from "./FileUtil";
import {RCode} from "../../../common/Result.pojo";
import {list_paginate} from "../../../common/ListUtil";
import fs,{Stats} from "fs";
import {getFileFormat} from "../../../common/FileMenuType";
import {Public} from "../../other/middleware/decorator";
import {sqliteQueryReq} from "../../../common/req/file.req";
import {require_driver, resolve_local_path} from "./mount_adapter";
import {mountService} from "../mount/mount.service";



@JsonController("/file")
export class FileController {


    @Get()
    async getRootFile(@Req() ctx): Promise<Result<GetFilePojo | string>> {
        return await FileServiceImpl.getFile('', ctx.headers.authorization);
    }

    @Get('/:path([^"]{0,})')
    async getFile(@Req() ctx, @Param("path") path?: string): Promise<Result<GetFilePojo | string>> {
        // 默认已经对 url 解码了 这里不做也行
        return await FileServiceImpl.getFile(decodeURIComponent(path), ctx.headers.authorization);
    }

    @Post('/file_get_page')
    async get_list(@Req() ctx, @Body() data: any) {
        return FileServiceImpl.get_list(ctx.headers.authorization, data.param_path, data.page_num, data.page_size, data.search);
    }


    @msg(CmdType.file_info)
    async wsGetFileInfo(data: WsData<any>) {
        const pojo = data.context as { type: FileTypeEnum, path: string };
        return await FileServiceImpl.getFileInfo(pojo.type, pojo.path, (data.wss as Wss).token, (data.wss as Wss));
    }

    // 获取目录的含有磁盘信息的
    @Post('/file/info')
    async getFileInfo(@Req() ctx, @Body() data: { type: FileTypeEnum, path: string }) {
        return Sucess(await FileServiceImpl.getFileInfo(data.type, data.path, ctx.headers.authorization));
    }

    @Post('/file_base_info')
    async get_file_info(@Req() ctx, @Body() data: any) {
        return Sucess(await FileServiceImpl.get_file_base_info( ctx.headers.authorization,data.param_path));
    }

    /** 取当前目录所在挂载的展示信息（用于列表顶部提示），未挂载返回 null */
    // 废弃
    // @Post('/file/mount_info')
    // async mount_info(@Req() ctx, @Body() data: { param_path: string }) {
    //     const sysPath = FileServiceImpl.resolveFilePath(ctx.headers.authorization, data.param_path ?? "");
    //     return Sucess(FileServiceImpl.mount_info(sysPath,data.param_path));
    // }

    // @Put('/:path([^"]{0,})')
    // async uploadFile(@Req() ctx, @Param("path") path?: string, @UploadedFile('file', {options: FileServiceImpl.fileUploadOptions}) file?: any) {
    //     // await FileServiceImpl.uploadFile(path, file,ctx.headers.authorization);
    //     return Sucess("1");
    // }

    @Put('/:path([^"]{0,})')
    async uploadFile(@Req() req: Request, @Res() res: Response, @Param("path") path?: string) {
        userService.have_user_auth(req.headers.authorization, UserAuth.filecat_file_context_update_upload_created_copy_decompression);
        await FileServiceImpl.uploadFile(decodeURIComponent(path), req, res, req.headers.authorization);
        return Sucess("1");
    }

    @msg(CmdType.file_upload_pre)
    async file_upload_pre(data: WsData<ws_file_upload_req>) {
        return FileServiceImpl.file_upload_pre(data);
    }

    @msg(CmdType.file_upload)
    async file_upload(data: WsData<ws_file_upload_req>) {
        await FileServiceImpl.file_upload(data);
        return ""
    }


    @Delete('/:path([^"]{0,})')
    async deletes(@Req() ctx, @Param("path") path?: string) {
        userService.have_user_auth(ctx.headers.authorization, UserAuth.filecat_file_delete_cut_rename);
        return await FileServiceImpl.deletes(ctx.headers.authorization, path);
    }

    /** 批量删除：一次请求删多个，进度走 WS 推送 */
    @Post('/delete/multi')
    async deletes_multi(@Req() ctx, @Body() data?: { files: string[], task_id?: string }) {
        userService.have_user_auth(ctx.headers.authorization, UserAuth.filecat_file_delete_cut_rename);
        await FileServiceImpl.deletes_multi(ctx.headers.authorization, data);
        return Sucess("1");
    }

    /** 取消正在跑的批量任务，只能取消自己的 */
    @Post('/task/cancel')
    async task_cancel(@Req() ctx, @Body() data?: { task_id: string }) {
        return await FileServiceImpl.task_cancel(ctx.headers.authorization, data?.task_id);
    }

    @Post('/save/:path([^"]{0,})') // 保存的是文本 最大50MB
    async save(@Req() ctx, @Param("path") path?: string, @Body({options: {limit: 6250000}}) data?: saveTxtReq) {
        if (userService.have_user_auth(ctx.headers.authorization, UserAuth.filecat_file_context_update, false) ||
            userService.have_user_auth(ctx.headers.authorization, UserAuth.filecat_file_context_update_upload_created_copy_decompression, false)) {
            await FileServiceImpl.save(ctx.headers.authorization, data?.context, path);
            return Sucess("1");
        }
        return Fail("no permission")
    }

    @Post('/save_bin/:path([^"]{0,})') // 保存二进制文件（xlsx）最大 50MB
    async save_bin(@Req() ctx, @Param("path") path?: string, @Body({options: {limit: 50000000}}) data?: saveBinReq) {
        if (userService.have_user_auth(ctx.headers.authorization, UserAuth.filecat_file_context_update, false) ||
            userService.have_user_auth(ctx.headers.authorization, UserAuth.filecat_file_context_update_upload_created_copy_decompression, false)) {
            await FileServiceImpl.save_bin(ctx.headers.authorization, data?.base64, path);
            return Sucess("1");
        }
        return Fail("no permission")
    }

    @Post('/sqlite/query')
    async sqlite_query(@Req() ctx, @Body() data?: sqliteQueryReq) {
        return await FileServiceImpl.sqlite_query(ctx.headers.authorization, data);
    }

    // // 这里的路径不是相对的而是系统绝对路径
    // @Post('/common/save')
    // async common_save(@Body() data: {path:string,context:string}) {
    //     await FileServiceImpl.common_save(data.path,data.context);
    //     return Sucess("1");
    // }


    @Post('/cut')
    async cut(@Req() ctx, @Body() data?: pasteReq) {
        userService.have_user_auth(ctx.headers.authorization, UserAuth.filecat_file_delete_cut_rename);
        await FileServiceImpl.cut(ctx.headers.authorization, this.to_cut_copy_req(ctx.headers.authorization, data));
        return Sucess("1");
    }

    @Post('/copy')
    async copy(@Req() ctx, @Body() data?: pasteReq) {
        userService.have_user_auth(ctx.headers.authorization, UserAuth.filecat_file_context_update_upload_created_copy_decompression);
        await FileServiceImpl.copy(ctx.headers.authorization, this.to_cut_copy_req(ctx.headers.authorization, data));
        return Sucess("1");
    }

    /** 剪贴板里存的是绝对路径，拿出来转成 copy/cut 的入参 */
    private to_cut_copy_req(token: string, data?: pasteReq): cutCopyReq {
        const user = userService.get_user_info_by_token(token);
        // 拖拽这类场景前端直接传源文件，此时不占用、也不消费剪贴板
        if (data.files?.length) {
            return {
                files: data.files,
                to: data.to,
                conflict: data.conflict,
                per_file_conflict: data.per_file_conflict,
                task_id: data.task_id,
            };
        }
        return {
            files: file_clipboard_service.get(user.id).path_list,
            to: data.to,
            conflict: data.conflict,
            per_file_conflict: data.per_file_conflict,
            task_id: data.task_id,
        };
    }

    /** 设置剪贴板（复制/剪切），入参是绝对路径，保存前校验路径合法且属于当前用户 */
    @Post('/clipboard/set')
    async clipboard_set(@Req() ctx, @Body() data?: { path_list: string[], is_cut: boolean }) {
        userService.have_user_auth(ctx.headers.authorization, UserAuth.filecat_file_context_update_upload_created_copy_decompression);
        const token = ctx.headers.authorization;
        const user = userService.get_user_info_by_token(token);
        const path_list: string[] = [];
        for (const item of data.path_list) {
            if (!path.isAbsolute(item)) throw "path must be absolute";
            // 规范化后再存，避免 .. 之类的写法在后续拼接时产生歧义
            const abs = path.resolve(item);
            userService.check_user_path(token, abs);
            path_list.push(abs);
        }
        file_clipboard_service.set(user.id, path_list, data.is_cut);
        return Sucess(file_clipboard_service.get(user.id));
    }

    /** 粘贴前检查冲突，返回目标目录里已存在的同名文件名 */
    @Post('/check/conflict')
    async check_conflict(@Req() ctx, @Body() data?: pasteReq) {
        userService.have_user_auth(ctx.headers.authorization, UserAuth.filecat_file_context_update_upload_created_copy_decompression);
        return await FileServiceImpl.check_conflict(ctx.headers.authorization, this.to_cut_copy_req(ctx.headers.authorization, data));
    }

    @Post('/new/file')
    async newFile(@Req() ctx, @Body() data?: fileInfoReq) {
        userService.have_user_auth(ctx.headers.authorization, UserAuth.filecat_file_context_update_upload_created_copy_decompression);
        await FileServiceImpl.newFile(ctx.headers.authorization, data);
        return Sucess("1");
    }

    /** 按类型新建文件，内容全部由后端生成 */
    @Post('/new/file_by_type')
    async newFileByType(@Req() ctx, @Body() data?: newFileReq) {
        userService.have_user_auth(ctx.headers.authorization, UserAuth.filecat_file_context_update_upload_created_copy_decompression);
        await FileServiceImpl.newFileByType(ctx.headers.authorization, data);
        return Sucess("1");
    }

    @Post('/new/dir')
    async newDir(@Req() ctx, @Body() data?: fileInfoReq) {
        userService.have_user_auth(ctx.headers.authorization, UserAuth.filecat_file_context_update_upload_created_copy_decompression);
        await FileServiceImpl.newDir(ctx.headers.authorization, data);
        return Sucess("1");
    }

    @Post('/rename')
    async rename(@Req() ctx, @Body() data?: fileInfoReq) {
        userService.have_user_auth(ctx.headers.authorization, UserAuth.filecat_file_delete_cut_rename);
        await FileServiceImpl.rename(ctx.headers.authorization, data);
        return Sucess("1");
    }

    // 切换路径
    @Post('/base_switch')
    async switchBasePath(@Body() data: { root_index: number }, @Req() ctx) {
        const user_data = userService.get_user_info_by_token(ctx.headers.authorization);
        user_data.folder_item_now = data.root_index;
        await userService.save_user_info(user_data.id, user_data);
        // const obj = Cache.getValue(ctx.headers.authorization);
        // if (obj) {
        //     obj["root_index"] = data.root_index;
        // }
        return Sucess("1");
    }

    // 获取主根位置
    @Post('/base_switch/get')
    async switchGetBasePath(@Req() req: Request) {
        // const obj = Cache.getValue(req.headers.authorization);
        // let index;
        // if (obj["root_index"] !== undefined) {
        //     index = obj["root_index"];
        // } else {
        //     const list = settingService.getFilesSetting();
        //     for (let i = 0; i < list.length; i++) {
        //         const item = list[i];
        //         if (item.default) {
        //             index = i;
        //         }
        //     }
        // }
        const user_data = userService.get_user_info_by_token(req.headers.authorization);
        return Sucess(user_data.folder_item_now === undefined ? 0 : user_data.folder_item_now);
    }

    // @msg(CmdType.file_video_trans)
    // async file_video_trans(data: WsData<FileVideoFormatTransPojo>) {
    //     await FileServiceImpl.file_video_trans(data);
    //     return ""
    // }

    @msg(CmdType.file_uncompress)
    async uncompress(data: WsData<FileCompressPojo>) {
        await FileServiceImpl.uncompress(data);
        return ""
    }

    @msg(CmdType.file_compress)
    async compress(data: WsData<FileCompressPojo>) {
        await FileServiceImpl.FileCompress(data);
        return ""
    }

    @msg(CmdType.log_viewer)
    async log_viewer(data: WsData<LogViewerPojo>) {
        // 如果一行太长 现在会进行截断成多个分裂的行
        return await FileServiceImpl.log_viewer(data);
    }

    @msg(CmdType.log_viewer_watch)
    async log_viewer_watch(data: WsData<LogViewerPojo>) {
        // 如果一行太长 现在会进行截断成多个分裂的行
        return FileServiceImpl.log_viewer_watch(data);
    }

    @msg(CmdType.log_viewer_watch_cancel)
    async log_viewer_watch_cancel(data: WsData<LogViewerPojo>) {
        // 如果一行太长 现在会进行截断成多个分裂的行
        return FileServiceImpl.log_viewer_watch_cancel(data);
    }

    @msg(CmdType.search_file)
    async search_file(data: WsData<LogViewerPojo>) {
        search_file(data);
        return "";
    }

    @msg(CmdType.search_file_cancel)
    async search_file_cancel(data: WsData<LogViewerPojo>) {
        search_file_cancel(data);
        return "";
    }

    // 按文件名递归搜索：结果通过 file_deep_search_data 分包下发。
    // 这里不能 await，否则 handler 会阻塞到整轮搜索结束才回包，前端等到超时
    // （ws.client 的请求超时是 6 秒，搜大目录必然超），所以丢到后台跑，立即返回。
    @msg(CmdType.file_deep_search)
    async file_deep_search(data: WsData<file_deep_search_req>) {
        FileServiceImpl.file_deep_search(data).catch(console.error);
        return "";
    }

    @msg(CmdType.file_deep_search_cancel)
    async file_deep_search_cancel(data: WsData<any>) {
        FileServiceImpl.file_deep_search_cancel(data);
        return "";
    }

    // 挂载状态检测：前端拿到目录列表后发起，后端探测完主动推送 mount_status_result。
    // 不能 await，探测可能要几秒，等回包会超时。
    @msg(CmdType.mount_status_check)
    async mount_status_check(data: WsData<{ ids: string[] }>) {
        const wss = data.wss as Wss;
        const ids = (data.context && data.context.ids) || [];
        // 逐条累积，50ms 内返回的结果合并一次推送；避免每个挂载都发一条消息
        const buffer: Record<string, boolean> = {};
        let timer: NodeJS.Timeout | undefined;
        const flush = () => {
            timer = undefined;
            if (Object.keys(buffer).length === 0) return;
            wss.send(CmdType.mount_status_result, buffer);
            for (const k of Object.keys(buffer)) delete buffer[k];
        };
        mountService.check_status_ids(ids, (id, ok) => {
            buffer[id] = ok;
            if (timer === undefined) timer = setTimeout(flush, 50);
        }).catch(console.error);
        return "";
    }

    // 获取studio路径
    @Post("/studio/get/item")
    async studio_get_item(@Body() data: { path: string }, @Req() ctx) {
        return await FileServiceImpl.studio_get_item(data.path, ctx.headers.authorization);
    }

    // 获取 workflow 的输入值
    @Post("/workflow/get/pre_inputs")
    async workflow_get_pre_inputs(@Body() data: { path: string }, @Req() ctx) {
        const sysPath = path.join(settingService.getFileRootPath(ctx.headers.authorization), data.path ? decodeURIComponent(data.path) : "");
        userService.check_user_path(ctx.headers.authorization, sysPath);
        // 路径落在挂载点内时由驱动读对端文件，不要再走本地磁盘
        const mount_res = resolve_local_path(sysPath);
        if (mount_res.match) {
            const {driver, inner_path} = require_driver(mount_res.real_path);
            const stream = await driver.read(inner_path);
            const chunks: Buffer[] = [];
            for await (const chunk of stream) {
                chunks.push(Buffer.from(chunk));
            }
            return Sucess(await workflowService.workflow_get_pre_inputs_from_content(Buffer.concat(chunks).toString("utf8")));
        }
        return Sucess(await workflowService.workflow_get_pre_inputs(sysPath));
    }

    // workflow act 控制（启动/重启/停止）。供 pty 命令和「转发到对端」的挂载调用。
    // 对端不知道挂载这一层，拿到的 path 是它自己视角的绝对路径。
    @Post("/workflow/act")
    async workflow_act(@Body() data: { act: string; path?: string }, @Req() ctx) {
        const token = ctx.headers.authorization;
        if (data.act !== "start" && data.act !== "restart" && data.act !== "stop") {
            throw new Error("Unknown action type");
        }
        if (!data.path) {
            throw new Error("Missing act file path");
        }
        const sysPath = path.join(settingService.getFileRootPath(token), decodeURIComponent(data.path));
        userService.check_user_path(token, sysPath);
        const user_info = userService.get_user_info_by_token(token);
        if (!user_info) {
            throw new Error("user not found");
        }
        if (data.act === "stop") {
            await workflowService.act_stop(sysPath);
        } else if (data.act === "restart") {
            await workflowService.act_restart(sysPath, user_info.id);
        } else {
            await workflowService.act_start(sysPath, user_info.id);
        }
        return Sucess(sysPath);
    }

    // workflow 执行
    @msg(CmdType.workflow_exec)
    async workflow_exec(data: WsData<WorkflowReq>) {
        userService.have_user_auth((data.wss as Wss).token, UserAuth.workflow_exe);
        await workflowService.workflow_exec(data);
        return "";
    }

    // worflow 查询
    @msg(CmdType.workflow_get)
    async workflow_get(data: WsData<WorkflowGetReq>) {
        return workflowService.workflow_get(data);
    }

    // 实时监听
    @msg(CmdType.workflow_realtime)
    async workflow_realtime(data: WsData<WorkFlowRealTimeReq>) {
        return workflowService.workflow_realtime(data);
    }

    @msg(CmdType.workflow_realtime_one_req)
    async workflow_realtime_one(data: WsData<WorkFlowRealTimeOneReq>) {
        return workflowService.workflow_realtime_one(data);
    }

    @msg(CmdType.workflow_search_by_run_name)
    async workflow_search_by_run_name(data: WsData<WorkFlowRealTimeOneReq>) {
        return workflowService.workflow_search_by_run_name(data);
    }

    // 统计文件大小
    @msg(CmdType.folder_size_info)
    async folder_size_info(data: WsData<any>) {
        await FileServiceImpl.get_folder_info(data.context.path, (data.wss as Wss).token, (data.wss as Wss));
        return [0, 0];
    }

    @msg(CmdType.folder_size_info_close)
    async folder_size_info_close(data: WsData<any>) {
        await FileServiceImpl.stop_folder_info(data.context.path, (data.wss as Wss).token);
    }

    @Public("/file/share")
    @Post("/share")
    async get_share_info(@Req() ctx, @Body() data: any) {
        return FileServiceImpl.get_share_info(data.id, data.token, data.dir)
    }


}
