import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { parsePanelPort } from "../../src/adapters/cli/options.js";

test("面板端口未设置时沿用服务默认值，显式设置只接受范围内的十进制整数", () => {
  assert.equal(parsePanelPort(undefined), undefined);
  for (const port of [0, 4319, 65535])
    assert.equal(parsePanelPort(String(port)), port);
  for (const value of ["", " ", "-1", "65536", "3.5", "abc", "0x10", "1e3"])
    assert.throws(() => parsePanelPort(value), /RESUME_PANEL_PORT.*0.*65535.*整数/);
});

test("CLI 未知命令提示包含 panel，错误端口返回中文提示", async (t) => {
  const home = await mkdtemp(join(tmpdir(), "resume-cli-test-"));
  t.after(() => rm(home, { recursive: true, force: true, maxRetries: 5 }));
  const error = (command: string) => {
    const result = spawnSync(process.execPath, ["dist/adapters/cli/main.js", command], {
      encoding: "utf8",
      timeout: 15000,
      env: { ...process.env, RESUME_AGENT_HOME: home, RESUME_ALLOW_SEND: "0",
        RESUME_LLM_ENABLED: "0", RESUME_PANEL_PORT: "not-a-port" },
    });
    assert.equal(result.status, 1, result.stderr);
    return result.stderr;
  };
  assert.match(error("unknown"), /命令：.*serve.*panel.*history.*approve/);
  assert.match(error("panel"), /RESUME_PANEL_PORT.*0.*65535.*整数/);
});
