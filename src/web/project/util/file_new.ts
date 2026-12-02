import {fileHttp} from "./config";

/** 创建文件时可选的格式；value 同时也是文件扩展名，空串表示纯空文件 */
export interface NewFileFormat {
	/** 展示给用户的名称，由调用方按当前语言取 */
	title: string;
	/** 扩展名，空串表示纯空文件 */
	value: string;
}

/** 去掉用户可能重复输入的扩展名，再补上选中的扩展名 */
function normalize_name(name: string, format: string): string {
	if (!format) return name;
	return name.endsWith(format) ? name : name + format;
}

/**
 * 在指定目录下创建文件。
 *
 * 文件内容全部由后端按 type 生成，前端只负责给出路径与类型。
 *
 * @param dir_path 目标目录（相对用户根目录，带结尾斜杠）
 * @param name 用户输入的文件名，可省略扩展名
 * @param format 选中的扩展名，空串表示纯空文件
 * @returns 成功返回 true，调用方据此决定是否刷新列表
 */
export async function create_file(dir_path: string, name: string, format: string): Promise<boolean> {
	if (!name) return false;
	const port = window.location.port ? `:${window.location.port}` : "";
	const rsq = await fileHttp.post("new/file_by_type", {
		name: `${dir_path}${normalize_name(name, format)}`,
		type: format,
		// .url 类型需要知道写入什么地址
		site_url: `${window.location.protocol}//${window.location.hostname}${port}`,
	});
	return rsq.code === 0;
}

/** 目录相对路径补结尾斜杠，保证 create_file 拼出来的路径正确 */
export function normalize_dir(dir_path: string): string {
	if (!dir_path) return "";
	return dir_path.endsWith("/") ? dir_path : `${dir_path}/`;
}
