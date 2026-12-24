import {Body, JsonController, Post, Req} from "routing-controllers";
import {Fail, Result, Sucess} from "../../../common/Result";
import {RCode} from "../../../common/Result.pojo";
import {userService} from "../user/user.service";
import {FileServiceImpl} from "../file/file.service";
import {ebookProgressService} from "./ebook_progress.service";
import {ebookProgressData, ebookProgressGetReq, ebookProgressSaveReq} from "../../../common/req/ebook.req";
import {settingService} from "../setting/setting.service";
import {ebook_progress_key_type} from "../../../common/req/common.pojo";

@JsonController("/ebook_progress")
export class EbookProgressController {

    /** 按设置取进度记录用的 key：绝对路径或文件名 */
    private get_progress_key(sys_path: string): string {
        const setting = settingService.get_ebook_setting();
        if (setting.progress_key_type === ebook_progress_key_type.name) {
            return sys_path.replaceAll("\\", "/").split("/").pop() ?? sys_path;
        }
        return sys_path;
    }

    /** 保存当前用户的阅读进度：file_path 解析成绝对路径后存表 */
    @Post("/save")
    async save(@Req() ctx, @Body() body: ebookProgressSaveReq): Promise<Result<ebookProgressData>> {
        if (!body?.file_path || !body?.location) {
            return Fail("file_path or location is empty");
        }
        const setting = settingService.get_ebook_setting();
        if (!setting.progress_open) {
            return Sucess(undefined, RCode.Success);
        }
        const user_data = userService.get_user_info_by_token(ctx.headers.authorization);
        const sys_path = FileServiceImpl.resolveFilePath(ctx.headers.authorization, body.file_path);
        const key = this.get_progress_key(sys_path);
        await ebookProgressService.save_progress(user_data.id, key, body.location, setting.max_book_num);
        return Sucess({
            file_path: key,
            location: body.location,
            update_time: Date.now(),
        });
    }

    /** 取当前用户某本书的阅读进度，没有返回空 */
    @Post("/get")
    async get(@Req() ctx, @Body() body: ebookProgressGetReq): Promise<Result<ebookProgressData | undefined>> {
        if (!body?.file_path) {
            return Fail("file_path is empty");
        }
        const setting = settingService.get_ebook_setting();
        if (!setting.progress_open) {
            return Sucess(undefined, RCode.Success);
        }
        const user_data = userService.get_user_info_by_token(ctx.headers.authorization);
        const sys_path = FileServiceImpl.resolveFilePath(ctx.headers.authorization, body.file_path);
        const key = this.get_progress_key(sys_path);
        const row = await ebookProgressService.get_progress(user_data.id, key);
        if (!row) {
            return Sucess(undefined, RCode.Success);
        }
        return Sucess({
            file_path: row.file_path,
            location: row.location,
            update_time: row.update_time,
        });
    }
}
