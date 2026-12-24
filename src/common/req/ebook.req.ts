/** 保存阅读进度请求：file_path 为文件路径，location 为 foliate 的 CFI 阅读位置 */
export interface ebookProgressSaveReq {
    file_path: string,
    location: string,
}

/** 读取阅读进度请求 */
export interface ebookProgressGetReq {
    file_path: string,
}

/** 阅读进度数据 */
export interface ebookProgressData {
    file_path: string,
    location: string,
    update_time: number,
}
