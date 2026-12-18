

function get_extname(filePath) {
    const lastDotIndex = filePath.lastIndexOf('.');

    // 如果没有找到点或文件以点开头，则没有扩展名
    if (lastDotIndex === -1 || lastDotIndex === 0) {
        return '';
    }

    // 返回从最后一个点开始到字符串结尾的部分
    return filePath.slice(lastDotIndex);
}

export function find_sep(path) {
    if(!path) return '';
    let sep = "\\";
    for (const it of path) {
        if(it==="/" || it==="\\") {
            sep = it;
            break;
        }
    }
    return sep;
}

/**
 * windows 是 \ linux 是 /
 * @param path
 * @param filename
 * @returns {*|string}
 */
export function path_join(path,filename){
    // 先找到系统上的分隔符是啥
    let s_r = find_sep(path);
    if(filename === '.') {
        return path;
    } else if(filename === "..") {
        if(path.length > 1) {
            let ok = path[path.length-1] === s_r?1:0;
            for (let i = path.length-1-ok; i >= 0; i--) {
                if(path[i] === s_r) {
                    return path.substring(0,i+1);
                }
            }
        }
        return path;
    }
    if (path.endsWith(s_r) && filename.startsWith(s_r)) {
        // 前后都有 /
        return path.slice(0, -1) + filename;
    } else if (!path.endsWith(s_r) && !filename.startsWith(s_r)) {
        // 前后都没有 /
        return path + s_r + filename;
    } else {
        return path + filename;
    }
}


const exec_map = {// windwos文件命令执行优先级
    ".com":4, // 越大优先
    ".exe":3,
    ".bat":2,
    ".cmd":1
}
// 获取最合适的命令 list 都是字符串内容
export function get_best_cmd(list) {
    if(!list)return;
    let ok;
    let ok_p = 0;
    for (const item of list) {
        const v = exec_map[get_extname(item)];
        if(v!== undefined && v>ok_p) {
            ok = item;
            ok_p = v;
        }
    }
    if(ok===undefined) {
        // 选出一个最短的
        for (const item of list) {
            if(item.length>ok_p) {
                ok = item;
                ok_p = item.length;
            }
        }
    }
    return ok;
}

export function isAbsolutePath(path) {
    if (typeof path !== 'string' || path.length === 0) {
        return false;
    }
    const windowsDriveRegex = /^[a-zA-Z]:[\\\/]/;
    const windowsUncRegex = /^\\\\[^\\/]+[\\/]/; // UNC 路径,如 \\server\share
    const unixRegex = /^\//;

    return windowsDriveRegex.test(path) || windowsUncRegex.test(path) || unixRegex.test(path);
}


export function path_dirname(path) {
    if (!path) return '.';

    // 去除末尾的路径分隔符
    path = path.replace(/[\\/]+$/, '');

    const index = Math.max(
        path.lastIndexOf('/'),
        path.lastIndexOf('\\')
    );

    if (index === -1) return '.';
    if (index === 0) return path[0];

    return path.slice(0, index);
}

export function path_basename(path) {
    if (!path) return '';

    // 去除末尾的路径分隔符
    path = path.replace(/[\\/]+$/, '');

    // 获取最后一个路径分隔符的位置
    const index = Math.max(
        path.lastIndexOf('/'),
        path.lastIndexOf('\\')
    );

    return path.slice(index + 1);
}

// console.log(get_best_cmd(['ab','ab.bat','ab.exe']))
