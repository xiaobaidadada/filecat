import {readdir} from "fs/promises";
import pathModule from "path";

/** 目录项上限，避免在一个几万文件的目录下把结果全塞进上下文 */
export const LIST_MAX_ENTRIES = 1000;

/** 构建树时出现的统计信息，由调用方传入并在遍历过程中累加 */
export interface build_tree_stat {
    /** 已经输出的条目数量 */
    count: number;
}

/** build_tree 的可选项 */
export interface build_tree_options {
    /** 递归深度，0 表示不限制深度 */
    depth?: number;
    /** 要忽略的条目名称 */
    ignore?: string[];
    /** 条目上限，超过立即停止遍历 */
    max_entries?: number;
}

/**
 * 递归构建树形目录结构。
 *
 * 用数组收集行再统一 join，避免在循环里不断拼接字符串（每次 += 都会复制整个串）。
 * 同时顺带维护条目计数，超过上限就立即停止遍历：
 * 既省掉后续「数行数」的字符串二次处理，也避免在大目录下做无用的递归。
 */
export async function build_tree(
    dir_path: string,
    out: string[],
    stat: build_tree_stat,
    options: build_tree_options = {},
    prefix: string = '',
    current_depth: number = 0,
): Promise<void> {
    const {depth = 0, ignore = [], max_entries = LIST_MAX_ENTRIES} = options;
    if (depth > 0 && current_depth >= depth) return;
    // 已超出上限，不再往下读目录
    if (stat.count > max_entries) return;

    const entries = await readdir(dir_path, {withFileTypes: true});
    // 过滤掉忽略列表中的条目
    const filtered = entries.filter(e => !ignore.includes(e.name));

    for (let i = 0; i < filtered.length; i++) {
        if (stat.count > max_entries) return;

        const entry = filtered[i];
        const is_last = i === filtered.length - 1;
        const connector = is_last ? '└── ' : '├── ';
        const next_prefix = is_last ? '     ' : '│    ';

        out.push(`${prefix}${connector}${entry.name}${entry.isDirectory() ? '/' : ''}`);
        stat.count++;

        if (entry.isDirectory()) {
            await build_tree(
                pathModule.join(dir_path, entry.name),
                out,
                stat,
                options,
                prefix + next_prefix,
                current_depth + 1
            );
        }
    }
}

/**
 * 构建一棵带根节点标题的目录树文本。
 *
 * 条目过多时截断并给出提示，提示调用方用更小的 depth 或加 ignore。
 * 计数在遍历时已维护，这里直接判断，不再把树拆成数组数行数。
 */
export async function build_tree_text(
    dir_path: string,
    options: build_tree_options = {},
): Promise<string> {
    const max_entries = options.max_entries ?? LIST_MAX_ENTRIES;
    const lines: string[] = [];
    const stat: build_tree_stat = {count: 0};
    await build_tree(dir_path, lines, stat, options);

    if (stat.count > max_entries) {
        const head = lines.slice(0, max_entries).join('\n');
        return `${dir_path}/\n${head}\n\n... 目录项过多，仅显示前 ${max_entries} 项（实际项数超过该上限）。请减小 depth、补充 ignore，或直接 list 子目录。`;
    }
    return `${dir_path}/\n${lines.join('\n')}`;
}
