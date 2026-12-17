process.env.NODE_ENV = 'production';

const {Listr} = require("listr2");
const webpack = require('webpack');
const os = require("os");

const config = require('./config/webpack.web.config.js');
const args = process.argv.slice(2)??[];  // slice to remove the first two default values
let serverConfig ;
const is_exe = args[0]==="exe"
const is_npm = args[0]==="npm"
if (args.length ===0 || is_npm) {
    serverConfig = require('./config/webpack.npm.config.js');
    console.log('npm way')
} else if (is_exe) {
    console.log('exe way')
    serverConfig = require('./config/webpack.exe.config.js');
} else {
    console.error('unknown way')
}
const {copyFileSync} = require("fs");
const fs = require("fs");
const path = require("path");
const {rimraf} = require("rimraf");
const fse = require("fs-extra");
const {copy_wintun_dll} = require("./config/common-bin.config");
const {execSync} = require("child_process");

// const test_p = path.join(process.cwd(), "node_modules","node-process-watcher");
// const test_p2 = path.join(process.cwd(), "node_modules","better-sqlite3");
// console.log(`存在node-process-watcher ${fs.existsSync(test_p)}`);
// console.log(`存在better-sqlite3 ${fs.existsSync(test_p2)}`);

function ensure_copyFileSync(sourcePath, destPath) {
    fse.ensureDirSync(path.dirname(destPath))
    copyFileSync(sourcePath, destPath);
}

/**
 * 复制各 Office 编辑器的独立产物到 build/dist。
 * 产物由对应上游仓库单独构建，不参与本项目 webpack。
 * 缺文件直接报错：静默跳过会导致构建出的包缺少编辑器。
 */
function copy_office_editor_assets() {
    const editors = [
        {dir: "xlsx-editor-dist", label: "xlsx", names: ["xlsx-editor.js", "xlsx-site.css"]},
        {dir: "docx-editor-dist", label: "docx", names: ["docx-editor.js", "word-kit-site.css"]},
    ];
    for (const editor of editors) {
        for (const name of editor.names) {
            const source = path.join(__dirname, "..", "src", "web", "project", "component", "file", "component", "office", editor.dir, name);
            if (!fs.existsSync(source)) {
                throw new Error(`缺少 ${editor.label} 编辑器产物: ${source}`);
            }
            const dest = path.join(__dirname, "..", "build", "dist", name);
            ensure_copyFileSync(source, dest);
            const size = fs.statSync(dest).size;
            if (size === 0) {
                throw new Error(`${editor.label} 编辑器产物为空: ${dest}`);
            }
        }
    }
}

function get_platform () {
    const platform = os.platform();
    if(platform === "win32") {
        return 'win'
    } else if (platform === "linux") {
        return 'linux'
    } else if (platform === "darwin") {
        return 'mac'
    }
}


function get_7z_exe() {
    const arch = os.platform()
    if(arch === "win32") {
        return '7za.exe'
    } else {
        return '7za'
    }
}

function exec_sync(cmd) {
    try {
        execSync(cmd)
    } catch (error) {
        // 将标准输出的 Buffer 转换为可读字符串并抛出
        throw new Error(error.stdout ? error.stdout.toString() : error.message);
    }
}

const tasksLister = new Listr(
    [
        {
            title:"clean build and tsc",
            task:async ()=>{
                fse.removeSync(path.join(__dirname, "..", "build"));
                exec_sync("npx tsc")
            }
        },
        {
            title:"compile plugin to build/plugin dir",
            task:async ()=>{
                exec_sync("npx tsc -p tsconfig.plugin.json")
            }
        },
        {
            title:"worker build",
            task:async ()=>{
                return  Promise.all([new Promise((res, rej) => {
                    const config = {...serverConfig};
                    config['entry'] = path.join(__dirname, "..", "build", "server", "main","threads","filecat","threads.work.filecat.js")
                    config['output'] = {...config['output']}
                    config['output']['filename'] = 'threads.work.filecat.js'
                        // 第一个
                    webpack(config, (err, stats) => {
                        if (err || stats.hasErrors()) {
                            console.error(err || stats.toString());
                            rej(false);
                            return;
                        }
                        res(true);
                    });

                })])
            }
        },
        {
            title: "server build",
            task: async () => {
                return new Promise((res, rej) => {
                    const server_config = {...serverConfig};
                    server_config['entry'] = path.join(__dirname, "..", "build", "server", "main", "main.js")
                    server_config['output'] = {...server_config['output']}
                    server_config['output']['filename'] = 'main.js'
                    webpack(server_config, (err, stats) => {
                        if (err || stats.hasErrors()) {
                            console.error(err || stats.toString());
                            rej(false);
                            return;
                        }
                        if(is_exe) {
                            copy_wintun_dll()
                            fs.copyFileSync(path.resolve('package.json'), path.resolve('build','package.json'));
                            // @lydell/node-pty：index.js 动态 require(平台包)，必须整包复制到 build/node_modules
                            // 复制 @lydell/node-pty 本体 + 当前平台的二进制包（win32-x64 / linux-x64 / darwin-arm64 等）
                            fse.copySync(path.resolve('node_modules','@lydell','node-pty'), path.resolve('build','node_modules','@lydell','node-pty'));
                            const pty_platform_pkg = `node-pty-${process.platform}-${process.arch}`;
                            const pty_platform_src = path.resolve('node_modules','@lydell', pty_platform_pkg);
                            if (fs.existsSync(pty_platform_src)) {
                                fse.copySync(pty_platform_src, path.resolve('build','node_modules','@lydell', pty_platform_pkg));
                            } else {
                                // 缺少平台包会导致 exe 启动时 shell/pty 功能不可用，构建直接失败更好排查
                                throw new Error(`缺少 @lydell/${pty_platform_pkg}，请确认 npm install 时没有 --omit=optional`);
                            }
                            fse.copySync(path.resolve('node_modules','7zip-min'), path.resolve('build','node_modules','7zip-min'));
                            fse.copySync(path.resolve('node_modules','7zip-bin','package.json'), path.resolve('build','node_modules','7zip-bin','package.json'));
                            fse.copySync(path.resolve('node_modules','7zip-bin','index.js'), path.resolve('build','node_modules','7zip-bin','index.js'));
                            fse.copySync(path.resolve('node_modules','7zip-bin',get_platform(),os.arch(),get_7z_exe()), path.resolve('build','node_modules','7zip-bin',get_platform(),os.arch(),get_7z_exe()));
                        }

                        ensure_copyFileSync(path.resolve("node_modules/node-unrar-js/esm/js/unrar.wasm"), path.join(__dirname, "..", "build", "unrar.wasm"))
                        ensure_copyFileSync(path.resolve("node_modules/jieba-wasm/pkg/nodejs/jieba_rs_wasm_bg.wasm"), path.join(__dirname, "..", "build", "jieba_rs_wasm_bg.wasm"))

                        rimraf.sync(path.join(__dirname,"..","build","server"));
                        rimraf.sync(path.join(__dirname,"..","build","build")); //better-sqlite3 莫名其妙的

                        res(true);
                    });
                })
            },
        },
        {
            title: "web build",
            task: async () => {
                return new Promise((res, rej) => {
                    webpack(config, (err, stats) => {
                        if (err || stats.hasErrors()) {
                            console.error(err || stats.toString());
                            rej(false);
                            return;
                        }
                        // fse.copySync(path.join(__dirname, "..", "src", "web", "meta", 'resources',"assets","excalidraw-assets"),path.join(__dirname, "..", "build", "dist","excalidraw-assets"));
                        // fse.copySync(
                        //     path.resolve('node_modules', '@excalidraw', 'excalidraw', 'dist', 'prod', 'fonts'),
                        //     path.join(__dirname, "..", "build", "dist", "fonts")
                        // );
                        copyFileSync(path.join(__dirname, "..", "src", "web", "project", 'component',"file","component","image","js","filerobot-image-editor.min.js"), path.join(__dirname, "..", "build", "dist","filerobot-image-editor.min.js"));
                        copyFileSync(path.join(__dirname, "..", "src", "web", "project", "component","proxy","rdp","client","js","rle.js"), path.join(__dirname, "..", "build", "dist","rle.js"));
                        copyFileSync(path.join(__dirname, "..", "src", "web", "meta","resources","img","favicon-16x16.png"), path.join(__dirname, "..", "build", "dist","favicon-16x16.png"));
                        copyFileSync(path.join(__dirname, "..", "src", "web", "meta", "resources","img","favicon-32x32.png"), path.join(__dirname, "..", "build", "dist","favicon-32x32.png"));
                        const base_theme = path.join(__dirname, "..", "src", "web", "meta", "resources","css","themes")
                        const files = fs.readdirSync(base_theme)
                        for (const file of files) {
                            copyFileSync(path.join(__dirname, "..", "src", "web", "meta", "resources","css","themes",file), path.join(__dirname, "..", "build", "dist",file));
                        }
                        // copyFileSync(path.join(__dirname, "..", "src", "web", "meta", "resources","css","themes","dark.css"), path.join(__dirname, "..", "build", "dist","dark.css"));
                        // copyFileSync(path.join(__dirname, "..", "src", "web", "meta", "resources","css","themes","modern.css"), path.join(__dirname, "..", "build", "dist","modern.css"));
                        // copyFileSync(path.join(__dirname, "..", "src", "web", "meta", "component","resources","img","svg.png"), path.join(__dirname, "..", "build", "dist","svg.png"))
                        copy_office_editor_assets();
                        res(true);
                    });
                })
            },
            // options: {persistentOutput: true},
        },
    ],
    {
        exitOnError: true,
    }
);
tasksLister.run();
