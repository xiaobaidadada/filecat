import {define_tool} from "../ai_agent.tools";
import type {Ai_agent_tool_ctx} from "../ai_agent.tools";
import {stat} from "fs/promises";
import {read_file} from "../utils/file_read_core";
import {build_tree_text} from "../utils/build_tree";

export const read_file_tool = define_tool({
    schema: {
        "type": "function",
        "function": {
            "name": "read_file",
            "description": "读取本地文本文件，返回整份内容。文件过大时可自行指定字符上限进行截断。只支持 UTF-8 编码。",
            "parameters": {
                "type": "object",
                "properties": {
                    "path": {
                        "type": "string",
                        "description": "文件的绝对路径"
                    },
                    "max_chars": {
                        "type": "number",
                        "description": "最多返回的字符数，超出则截断。不传默认 4000000"
                    }
                },
                "required": ["path"]
            }
        }
    },
    fn: async (
        ctx: Ai_agent_tool_ctx,
        {path, max_chars}: {path: string; max_chars?: number},
    ) => {
        const result = await read_file(path, max_chars);

        const hints: string[] = [];
        if (result.truncated) {
            hints.push(`文件超过单次返回上限，只返回了前 ${result.num_lines} 行，后续内容未返回`);
        }

        return JSON.stringify({
            file_path: path,
            num_lines: result.num_lines,
            truncated: result.truncated,
            file_content: result.content,
            hint: hints.length > 0 ? hints.join("；") : undefined,
        });
    },
    des: {
        get_name: () => "read file",
        get_params: args => ` ${args.path}`,
    },
});

export const list_files_tool = define_tool({
    schema: {
        type: "function",
        function: {
            name: "list_files",
            description: "列出指定目录下的文件和文件夹，以树形结构展示",
            parameters: {
                type: "object",
                properties: {
                    path: {
                        type: "string",
                        description: "要列出的目录路径，默认为当前目录"
                    },
                    depth: {
                        type: "number",
                        description: "递归打印的深度，默认为1（仅当前目录），设为0表示不限制深度"
                    },
                    ignore: {
                        type: "array",
                        items: {type: "string"},
                        description: "要忽略的文件/文件夹名称列表，默认为 [\"node_modules\"]（如 node_modules, .git, dist 等）"
                    }
                },
                required: ['path']
            }
        }
    },
    fn: async (
        ctx: Ai_agent_tool_ctx,
        {path = '.', depth = 1, ignore = ['node_modules']}: {path?: string; depth?: number; ignore?: string[]},
    ) => {
        // 检查路径是否存在
        try {
            await stat(path);
        } catch {
            return `错误: 路径 "${path}" 不存在`;
        }

        return await build_tree_text(path, {depth, ignore});
    },
    des: {
        get_name: () => "query file dir",
        get_params: args => ` ${args.path}`,
    },
});
