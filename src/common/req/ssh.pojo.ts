export class ShellInitPojo {
    rows:number;
    cols:number;
    init_path:string;
    dockerId:string;
    http_token:string;
    /** 只推送命令本身的输出，不输出提示符等非必要内容 */
    raw_output?:boolean;
}


