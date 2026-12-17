import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { BrowserTask } from "../../src/domain/browser-application.js";
import { createBossBatch } from "../../src/infrastructure/boss-executor/boss-batch.js";
import { createBossDeliveryAdapter } from "../../src/infrastructure/boss-executor/boss-delivery-adapter.js";
import { readBossDetailDocument } from "../../src/infrastructure/boss-executor/boss-inspection.js";
import type { BossBrowserReader } from "../../src/infrastructure/boss-executor/boss-reader.js";

test("执行器预览回显冻结 JD；详情打开后正文发生变化时，不占用联系人或点击沟通", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "boss-frozen-jd-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  let description = "工作职责：开发前端组件";
  const job = {
    url: "https://www.zhipin.com/job_detail/test.html", title: "前端开发", company: "测试公司",
    greeting: "使用默认招呼", jdHash: createHash("sha256").update(description).digest("hex"),
  };
  let clicks = 0, claims = 0, inspections = 0;
  const page = {
    isClosed: () => false,
    async evaluate(fn: unknown, input?: { action: string }) {
      if (fn === readBossDetailDocument) {
        inspections++;
        return { ...job, description, kind: "detail", truncated: false,
          communication: { count: 1, enabled: 1, labels: ["立即沟通"] } };
      }
      if (input?.action === "contact") clicks++;
      return { outgoingTexts: [] };
    },
  } as unknown as Parameters<Parameters<BossBrowserReader["withJobPage"]>[2]>[0];
  const browser = {
    isConnected: () => true,
    withJobPage: async (_url: string, _source: unknown, read: (value: typeof page) => Promise<void>) => read(page),
  } as unknown as BossBrowserReader;
  const batches = createBossBatch(directory, () => ({ browser, source: page }), () => {});
  const preview = await batches.preview({ id: randomUUID(), jobs: [job], images: [] });
  assert.equal(preview.jobs[0].jdHash, job.jdHash);
  const live = createBossDeliveryAdapter(browser, page, new Map(), async () => { claims++; });
  const task: BrowserTask = { ...preview.jobs[0], state: "queued", steps: [] };
  try {
    await live.adapter.open(task);
    description += "，此岗位已调整为销售。";
    await assert.rejects(live.adapter.send(task, {
      id: "contact", value: job.url, kind: "contact", state: "sending",
    }), /岗位描述与本次冻结的 JD 不一致/);
    assert.equal(inspections, 2);
    assert.equal(clicks, 0);
    assert.equal(claims, 0);
  } finally {
    await live.close();
    await batches.close();
  }
});
