import {Body, Controller, Get, JsonController, Param, Post, Req} from "routing-controllers";
import {Sucess} from "../../../common/Result";
import {crypto_service} from "./crypto.service";
import {userService} from "../user/user.service";
import {UserAuth} from "../../../common/req/user.req";


@JsonController("/crypto")
export class CryptoController {


    @Post("/generate")
    async generate(@Body() data:{type:string,form:string},@Req() req) {
        userService.have_user_auth(req.headers.authorization,UserAuth.crypto_ssh_file);
        return Sucess(await crypto_service.generate(data.type, data.form));
    }

    @Post("/save_openssh")
    async save_openssh(@Body() data:{context:string,name:string},@Req() req) {
        userService.have_user_auth(req.headers.authorization,UserAuth.crypto_ssh_file);
        await crypto_service.save_openssh(data.name,data.context);
        return Sucess("1");
    }

}
