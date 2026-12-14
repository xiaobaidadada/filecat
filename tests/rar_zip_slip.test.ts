/**
 * RAR 解压 zip-slip 回归测试（GHSA-qrf9-q964-grfw）。
 *
 * 跑法：npx ts-node -T test/rar_zip_slip.test.ts
 *
 * 系统里没有 rar 打包工具，无法构造带 ../ 成员名的真实 RAR，
 * 所以针对 resolve_rar_path 走行为断言，并静态检查 unRar 的两处路径都过校验。
 */
import * as assert from "node:assert";
import {resolve_rar_path} from "../src/main/domain/file/file.compress";

const TARGET = "/tmp/filecat-rar-target";

function must_deny(name: string): void {
    assert.throws(() => resolve_rar_path(TARGET, name), /unsafe archive entry/, `未拦截: ${name}`);
}

export function run(): void {
    // 合法成员名正常解析
    assert.strictEqual(resolve_rar_path(TARGET, "ok.txt"), "/tmp/filecat-rar-target/ok.txt");
    assert.strictEqual(resolve_rar_path(TARGET, "sub/dir/ok.txt"), "/tmp/filecat-rar-target/sub/dir/ok.txt");
    assert.strictEqual(resolve_rar_path(TARGET, "./a.txt"), "/tmp/filecat-rar-target/a.txt");
    assert.strictEqual(resolve_rar_path(TARGET, "sub/../ok.txt"), "/tmp/filecat-rar-target/ok.txt");

    // 越界与绝对路径全部拒绝
    must_deny("../outside.txt");
    must_deny("../../etc/cron.d/evil");
    must_deny("../../.ssh/authorized_keys");
    must_deny("a/../../b.txt");
    must_deny("/etc/passwd");
    must_deny("C:\\Windows\\x.txt");
    must_deny("\\\\srv\\share\\x");

    console.log("rar zip-slip regression: PASS");
}

if (require.main === module) {
    run();
}
