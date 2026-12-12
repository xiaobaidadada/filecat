import fs, {Dirent, PathLike} from "fs";
import path from "path";
import {Mode} from "node:fs";
import {fdir} from "fdir";

export class FileUtil {

    static async statSync (path: string) {
        return fs.promises.stat(path)
    }

    // 不跟随符号链接的 stat（返回链接本身的信息）
    static async lstatSync (path: string) {
        return fs.promises.lstat(path)
    }

    static async readdirSync (path: string): Promise<string[]>;
    static async readdirSync (path: string, options: { withFileTypes: true }): Promise<Dirent[]>;
    static async readdirSync (path: string, options?: { withFileTypes: true }) {
        if (options?.withFileTypes) {
            return fs.promises.readdir(path, {withFileTypes: true});
        }
        return fs.promises.readdir(path);
    }

    static async readFileSync (path: string) {
        return fs.promises.readFile(path);
    }

    /**
     * 用 fdir 一次性拿到目录下所有层级的文件和目录。
     *
     * 比递归 readdir + statSync 快得多：fdir 用 readdir 返回的 Dirent
     * 直接判断类型，不需要对每个条目再 stat 一次。
     *
     * 返回的路径都是绝对路径，dirs 不含根目录自己。
     */
    static async deep_list(root: string): Promise<{ files: string[], dirs: string[] }> {
        const entries = await new fdir()
            .withFullPaths()
            .withDirs()
            .withErrors()
            .crawl(root)
            .withPromise();
        const files: string[] = [];
        const dirs: string[] = [];
        for (const entry of entries) {
            // fdir 的目录一律带尾部分隔符
            if (entry.endsWith("/") || entry.endsWith("\\")) {
                const dir = entry.slice(0, -1);
                if (dir !== root) {
                    dirs.push(dir);
                }
            } else {
                files.push(entry);
            }
        }
        return {files, dirs};
    }

    /**
     * 只拿文件，并带上大小。
     * 用 fdir 遍历一次路径，再并发 stat 拿 size，
     * 比递归里逐个 stat 判断类型 + 再 stat 拿大小少一半系统调用。
     */
    static async deep_files_with_size(root: string): Promise<{ path: string, size: number }[]> {
        const {files} = await this.deep_list(root);
        const result = new Array(files.length);
        // 分批并发，避免几千个文件同时打开 fd
        const BATCH = 128;
        for (let i = 0; i < files.length; i += BATCH) {
            const batch = files.slice(i, i + BATCH);
            const sizes = await Promise.all(batch.map(async f => {
                try {
                    const stat = await fs.promises.stat(f);
                    return stat.size;
                } catch (e) {
                    return 0;
                }
            }));
            for (let j = 0; j < batch.length; j++) {
                result[i + j] = {path: batch[j], size: sizes[j]};
            }
        }
        return result;
    }

    static async open(path:string,flags?: string | number, mode?: Mode) {
        return fs.promises.open(path,flags,mode);
    }

    // 判断文件是否存在
    static async access(path: string) {
        try {
            await fs.promises.access(path,fs.constants.F_OK);
            return true;
        } catch {
            return false;
        }
    }

    // 文件是否都存在
    static async access_all(paths: string[]) {
        let num = 0
        for (const path of paths) {
            try {
                await fs.promises.access(path,fs.constants.F_OK);
                num++
            } catch {

            }
        }
        return num === paths.length;
    }

    static async appendFileSync(path: string,data: string | Uint8Array,
                                options?:any) {
        return fs.promises.appendFile(path,data,options)
    }

    static async writeFileSync(path: string,data: string | Uint8Array,options?:any) {
        return fs.promises.writeFile(path,data,options)
    }


    static async writeFileSyncWithUtf8bom(path: string, data: string) {
        const BOM = '\uFEFF';
        if (!data.startsWith(BOM)) {
            data = BOM + data;
        }
        return fs.promises.writeFile(path, data, {
            encoding: 'utf8'
        });
    }

    static async truncateSync(path: string) {
        return fs.promises.truncate(path);
    }

    /**
     * 删除文件或目录（递归）。
     *
     * 只保留这一个删除入口：原来的 unlinkSync / remove / remove_dir 行为不一致
     * （unlink 删不了目录、remove_dir 目录得逐层 readdir+stat、remove 遇到不存在会直接返回），
     * 现在统一走 fs.rm，文件和目录都能删，不存在也不报错。
     */
    static async rm(path: string, options?: { force?: boolean }) {
        return fs.promises.rm(path, {recursive: true, force: true, ...options});
    }

    static async mkdirSync(path: string,param?:any) {
        return fs.promises.mkdir(path,param);
    }

    static async renameSync(oldPath: PathLike, newPath: PathLike) {
        return fs.promises.rename(oldPath, newPath);
    }

    static async getUniqueFileName(filePath: string) {
        const dir = path.dirname(filePath);
        const ext = path.extname(filePath);
        const baseName = path.basename(filePath, ext);

        let newFilePath = filePath;
        let count = 1;

        while (await this.access(newFilePath)) {
            newFilePath = path.join(dir, `${baseName}(${count})${ext}`);
            count++;
        }

        return newFilePath;
    }

    static async get_exe_path_by_env_dir(dir:string,exe_name:string) {
        if(!await this.access(dir)) {
            return  null
        }
        const stats = await this.statSync(dir)
        if(!stats.isDirectory()){
            return null
        }
        const list = await this.readdirSync(dir)
        for (const item of list) {
            if(item.startsWith(exe_name)) {
                return  path.join(dir, `${item}`);
            }
        }
        return null
    }



    static async ensure_dir(dir: string) {
        await fs.promises.mkdir(dir, { recursive: true });
    }

    static async copy(
        src: string,
        dest: string,
        ignore: string[] = []
    ) {

        const stat = await fs.promises.stat(src);

        //  如果是文件
        if (stat.isFile()) {
            // 确保目标目录存在
            await this.ensure_dir(path.dirname(dest));

            // 忽略规则（文件名）
            if (ignore.includes(path.basename(src))) {
                return;
            }

            await fs.promises.copyFile(src, dest);
            return;
        }

        await this.ensure_dir(dest)

        const entries = await fs.promises.readdir(src, { withFileTypes: true });

        for (const entry of entries) {
            const srcPath = path.join(src, entry.name);
            const destPath = path.join(dest, entry.name);

            //  忽略规则（支持文件/文件夹）
            if (ignore.includes(entry.name)) {
                continue;
            }

            if (entry.isDirectory()) {
                await this.copy(srcPath, destPath, ignore);
            } else if (entry.isFile()) {
                await fs.promises.copyFile(srcPath, destPath);
            }
        }
    }

    // 递归删除目录（保留兼容，内部直接走 rm）
    static async remove_dir(targetPath: string) {
        await this.rm(targetPath);
    }

    // 文件不存在的时候不返回
    static async find_max_numbered_version_file(filePath: string) {

        const dir = path.dirname(filePath);
        const base = path.basename(filePath);
        if(!await this.access(dir)) {
            return null
        }

        const files = await fs.promises.readdir(dir);

        let max = -1;
        let result: string | null = null;

        const basePath = path.join(dir, base);

        if (await this.access(basePath)) {
            result = basePath;
            max = 0;
        }

        for (const f of files) {
            if (!f.startsWith(base)) continue;

            const suffix = f.slice(base.length);

            if (suffix.length === 0) continue;

            // 提取纯数字后缀（不使用正则）
            let num = 0;
            let hasNumber = false;

            for (const c of suffix) {
                if (c >= '0' && c <= '9') {
                    num = num * 10 + (c.charCodeAt(0) - 48);
                    hasNumber = true;
                } else {
                    hasNumber = false;
                    break;
                }
            }

            if (!hasNumber) continue;

            if (num > max) {
                max = num;
                result = path.join(dir, f);
            }
        }

        return result;
    }

    // 文件名字相同的话返回新的 带数字的
    static async get_next_numbered_name(filePath: string) {

        const dir = path.dirname(filePath);
        const base = path.basename(filePath);
        if(!await this.access(dir)) {
            return filePath;
        }
        const files = await fs.promises.readdir(dir);

        let max = 0;

        const basePath = path.join(dir, base);

        const exists = await this.access(basePath);

        if (!exists) {
            return basePath;
        }

        for (const f of files) {
            if (!f.startsWith(base)) continue;

            const suffix = f.slice(base.length);
            if (!suffix) continue;

            // 解析数字
            let num = 0;
            let has = false;

            for (const c of suffix) {
                if (c >= '0' && c <= '9') {
                    num = num * 10 + (c.charCodeAt(0) - 48);
                    has = true;
                } else {
                    has = false;
                    break;
                }
            }

            if (!has) continue;

            if (num > max) {
                max = num;
            }
        }

        return path.join(dir, `${base}${max + 1}`);
    }
}

// async function test() {
//     console.log(await FileUtil.get_next_numbered_name(path.join(__dirname, 'file.service.ts')));
//     console.log(await FileUtil.find_max_numbered_version_file(path.join(__dirname, 'file.service.t1s')));
// }
// test()