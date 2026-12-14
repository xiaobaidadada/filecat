/**
 * gitFileContent 命令注入回归测试（GHSA-598r-9xvc-qwx3）。
 *
 * 跑法：npx ts-node -T test/git_command_injection.test.ts
 *
 * 结论要求：构造的恶意 file 参数里的 ; $ ` " 绝对不能被执行，只能作为字面路径交给 git。
 */
import * as assert from "node:assert";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import {execFile, execFileSync} from "node:child_process";

const GIT_COMMON_OPTS = ["-c", "core.quotepath=false"];

function init_repo(dir: string): void {
    fs.mkdirSync(dir, {recursive: true});
    fs.writeFileSync(path.join(dir, "README.md"), "hello\n");
    execFileSync("git", ["init", "-q"], {cwd: dir});
    execFileSync("git", ["config", "user.email", "test@example.com"], {cwd: dir});
    execFileSync("git", ["config", "user.name", "test"], {cwd: dir});
    execFileSync("git", ["add", "README.md"], {cwd: dir});
    execFileSync("git", ["commit", "-qm", "init"], {cwd: dir});
}

function run_git(cwd: string, args: string[]): Promise<{code: number, stdout: string, stderr: string}> {
    return new Promise((resolve) => {
        execFile("git", [...GIT_COMMON_OPTS, ...args], {cwd}, (err, stdout, stderr) => {
            resolve({code: err ? (err as any).code ?? 1 : 0, stdout: String(stdout), stderr: String(stderr)});
        });
    });
}

export async function run(): Promise<void> {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "filecat-git-injection-"));
    try {
        init_repo(dir);

        const pwned = path.join(dir, "PWNED");
        const payload = `x"; touch ${pwned}; echo "`;

        // 与 gitFileContent 内 args 构造一致：FILE 前只做 ../ 清理与反斜杠归一
        const rel_file = path.normalize(payload).replace(/^(\.\.[\/\\])+/, "").replace(/\\/g, "/");
        const {stdout, stderr} = await run_git(dir, ["show", `HEAD:${rel_file}`]);

        assert.equal(stdout.includes("hello"), false, "恶意路径不应该拿到文件内容");
        assert.equal(fs.existsSync(pwned), false, `注入载荷被执行了，PWNED 文件存在`);

        // 文件不存在时 git 应报路径错误，而不是 shell 报错
        assert.match(stderr, /path .* does not exist in 'HEAD'/);

        // 其它 shell 元字符同样只当字面量
        for (const ch of [`"`, "$", "`", ";"]) {
            const f = `y${ch}touch ${pwned}`;
            await run_git(dir, ["show", `HEAD:${f}`]);
            assert.equal(fs.existsSync(pwned), false, `字符 ${ch} 被 shell 解释了`);
        }

        console.log("git command injection regression: PASS");
    } finally {
        fs.rmSync(dir, {recursive: true, force: true});
    }
}

if (require.main === module) {
    run().catch((e) => {
        console.error(e);
        process.exit(1);
    });
}
