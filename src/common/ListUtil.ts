// 将数组作为循环队列，获取某个元素后的下一个元素
import {decode_uri_str} from "./StringUtil";

export function getNextByLoop(list, value) {
    const index = getIndexByList(list, value);

    if (index === null) {
        return list[0]; // 默认第一个
    }
    if (index === list.length - 1) {
        return list[0];
    }
    return list[index + 1];
}

// 从数组中获取某个元素的下标，如果存在
export function getIndexByList(list, value) {
    for (let i = 0; i < list.length; i++) {
        if (list[i] === value) {
            return i;
        }
    }
    return null;
}

// 从数组中获取某个元素，如果存在
export function getByList(list, value) {
    const index = getIndexByList(list, value);
    if (index === null) {
        return null;
    }
    return list[index];
}

// 获取数组元素的最大值和最小值
export function getMaxByList(list?:number[]) {
    if(!list) {
        return {};
    }
    let max;
    let min;
    for (let v of list) {
        if(max === undefined) {
            max = v;
        } else if (max < v) {
            max = v;
        }
        if (min === undefined) {
            min = v;
        } else if (min > v) {
            min = v;
        }
    }
    return {max,min};
}

// 删除数组中的一个元素，并返回新的数组
export function getNewDeleteByList(list, value) {
    const index = list.indexOf(value);
    const result = [...list];
    result.splice(index, 1);
    return result;
}

// 合并路径，前端使用
export function webPathJoin(...pathList) {
    let webPath = '';
    for (let index = 0; index < pathList.length; index++) {
        let srt = pathList[index];
        if (index === 0) {
            // 第一个
            if (srt[0] !== '/') {
                srt = '/' + srt;
            }
            if (srt[srt.length - 1] !== '/') {
                // 最后一个字符不是
                srt += '/';
            }
        } else if (index === pathList.length - 1) {
            // 最后一个
            if (srt[srt.list - 1] !== '/' && srt.indexOf('.') === -1) {
                srt += '/';
            }
        } else {
            // 一般的
            if (srt[0] === '/') {
                // 第一个字符是
                srt = srt.slice(1, srt.length - 1);
            }
            if (srt[srt.length - 1] !== '/') {
                // 最后一个字符不是
                srt += '/';
            }
        }
        webPath += srt;
    }
    return webPath;
}

// 去掉字符串开头的所有 '/'
// 去掉字符串开头的所有 '/'
export function trimStart(str) {
    let i = 0;
    while (i < str.length && str[i] === '/') {
        i++;
    }
    return str.slice(i);
}

// 去掉字符串结尾的所有 '/'
export function trimEnd(str) {
    let i = str.length;
    while (i > 0 && str[i - 1] === '/') {
        i--;
    }
    return str.slice(0, i);
}

// 确保目录路径以 '/' 结尾（空串仍返回空串）
export function with_tail_slash(path: string) {
    if (!path || path.endsWith("/")) {
        return path;
    }
    return path + "/";
}

// 列出 dir 相对 base 的每一级祖先目录（都以 '/' 结尾），不含 base 自身
// 例：dir_list_between("test/a/b/", "") => ["test/", "test/a/", "test/a/b/"]
export function dir_list_between(dir: string, base: string) {
    const target = with_tail_slash(dir);
    const from = with_tail_slash(base);
    if (!target.startsWith(from)) {
        return [];
    }
    const result: string[] = [];
    let cur = from;
    for (const seg of target.slice(from.length).split("/")) {
        if (!seg) {
            continue;
        }
        cur += seg + "/";
        result.push(cur);
    }
    return result;
}

// 简单合并路径
export function joinPaths(...parts) {
    const list = parts
        .filter(p => p !== undefined && p !== null && p !== '')
        .map(p => String(p));

    if (list.length === 0) {
        return '';
    }
    if (list.length === 1) {
        return list[0];
    }
    return list
        .map((part, index) => {
            if (index !== 0) {
                part = trimStart(part); // 非首段去掉开头的 '/'
            }
            if (index !== list.length - 1) {
                part = trimEnd(part); // 非末段去掉结尾的 '/'
            }
            return part;
        })
        .join('/');
}

// 获取特定下标下的元素
export function getByIndexs(list, indexs) {
    const result = [];
    for (const index of indexs) {
        result.push(list[index]);
    }
    return result;
}

/**
 * 冒泡排序，默认是升序
 * @param data_list
 * @param getKey 取排序键；键可以是数字或字符串（字符串按字典序比较）
 * @param asc
 */
export function sort<T>(data_list:T[], getKey:(v:T)=>string|number, asc = true) {
    if (!data_list || data_list.length === 0) {
        return data_list;
    }

    for (let index = 0; index < data_list.length; index++) {
        for (let index_a = data_list.length - 1; index_a > index; index_a--) {
            let data = getKey ? getKey(data_list[index_a]) : data_list[index_a];
            // 较前的一个
            let data_befor = getKey ? getKey(data_list[index_a - 1]) : data_list[index_a - 1];

            let object_data = data_list[index_a];

            if (data < data_befor) {
                if (asc) {
                    data_list[index_a] = data_list[index_a - 1];
                    data_list[index_a - 1] = object_data;
                }
            } else if (data > data_befor) {
                if (!asc) {
                    data_list[index_a] = data_list[index_a - 1];
                    data_list[index_a - 1] = object_data;
                }
            }

        }

    }


    return data_list;

}

export function getMapByList<T>(list: T[], getKeyFun: (one: T) => string | number | T): Map<string | number | T, T> {
    const resultMap: Map<string | number | T, T> = new Map();
    for (const item of list) {
        resultMap.set(getKeyFun(item), item);
    }
    return resultMap;
}

// 生成介于min（包括）和max（不包括）之间的随机整数
function getRandomInt(min: number, max: number): number {
    if (min === max) {
        return -1;
    }
    return Math.floor(Math.random() * (max - min)) + min;
}

// 随机获取数组内的一个元素
export function getByListRandom<T>(list: T[], ignoreIndex?: number) {
    if (list.length === 0) {
        return null;
    }
    const index = getRandomInt(0, list.length);
    if (!!ignoreIndex && index === ignoreIndex) {
        // 重试
        // eslint-disable-next-line @typescript-eslint/no-unsafe-return
        return getByListRandom(list, ignoreIndex);
    }
    return list[index];
}

export function  deleteList<T>(list: T[], check: (data: T) => boolean): T | undefined {
    if (!check) {
        return undefined;
    }
    for (let index = 0; index < list.length; index++) {
        if (check(list[index])) {
            return list.splice(index, 1)[0];
        }
    }
    return undefined;
}

export function list_paginate<T>(list: T[], page_num: number, page_size: number) {
    const total = list.length;
    const total_pages = Math.ceil(total / page_size);

    // 如果没有数据或页码超出范围，返回空数组
    if(page_num < 1) {
        page_num = 1
    } else if (total === 0 || page_num < 1 || page_num > total_pages) {
        return {
            list: [] as T[],
            total,
            page_num,
            page_size,
            total_pages,
        };
    }
    const start = (page_num - 1) * page_size;
    const end = start + page_size;

    return {
        list: list.slice(start, end),
        total,
        page_num,
        page_size,
        total_pages,
    };
}


export class AsyncPool {
    private limit: number;
    private running = 0;
    private queue: (() => void)[] = [];

    constructor(limit: number) {
        this.limit = limit;
    }

    async run<T>(task: () => Promise<T>): Promise<T> {
        if (this.running >= this.limit) {
            await new Promise<void>(resolve => this.queue.push(resolve));
        }

        this.running++;

        try {
            return await task();
        } finally {
            this.running--;
            const next = this.queue.shift();
            if (next) next();
        }
    }
}

export function getPathLastname(path: string, includeExt: boolean = true): string {
    if (!path) {
        return '';
    }

    // 统一替换反斜杠为正斜杠，并去除末尾的分隔符
    let normalized = path.replace(/\\/g, '/');
    normalized = trimEnd(normalized); // 使用你已有的 trimEnd 函数

    // 获取最后一个 / 之后的部分
    const lastIndex = normalized.lastIndexOf('/');
    let lastname = lastIndex === -1 ? normalized : normalized.slice(lastIndex + 1);

    // 如果不包含扩展名，去掉扩展名
    if (!includeExt) {
        const extIndex = lastname.lastIndexOf('.');
        if (extIndex > 0) {
            lastname = lastname.slice(0, extIndex);
        }
    }

    return decode_uri_str(lastname??'');
}


// 把 list 中 from 位置的元素移动到 to 位置，返回新数组（不修改原数组）
export function move_element<T>(list: T[], from: number, to: number) {
    const result = [...list];
    const [moved] = result.splice(from, 1);
    result.splice(to, 0, moved);
    return result;
}
