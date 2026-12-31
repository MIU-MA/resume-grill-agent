import { test } from "node:test";
import assert from "node:assert/strict";
import { nativeMail } from "../../src/adapters/dsh/settings/native-mail.js";
import { NativeConfig } from "../../src/adapters/dsh/settings/config.js";
import {
  nativeControls,
  selectedSessionId,
} from "../../src/adapters/dsh/bridge/controls.js";
import {
  mailCredentialRef,
  defaultMailSettings,
  type MailSettings,
} from "../../src/shared/mail-settings.js";

test("原生邮箱设置实时生效，凭据按账号隔离，删除授权码停用发送", async () => {
  let value: MailSettings = { ...defaultMailSettings },
    watch!: () => Promise<void>,
    changed!: () => Promise<void>;
  const secrets = new Map<string, string>(),
    effects: Array<() => void> = [];
  const ctx = {
    settings: {
      register: (_name: string, schema: any, options: any) => {
        assert.deepEqual(schema({}), defaultMailSettings);
        options.validate(value);
        assert.throws(() =>
          options.validate({ ...value, provider: "unknown" }),
        );
        return {
          get: () => value,
          watch: (fn: any) => {
            watch = fn;
            return () => {};
          },
        };
      },
    },
    credentials: {
      describe: async (ref: string) => ({ configured: secrets.has(ref) }),
      resolve: async (ref: string) =>
        secrets.has(ref) ? { value: secrets.get(ref) } : undefined,
    },
    on: (_event: string, fn: any) => {
      changed = fn;
      return () => {};
    },
    effect: (fn: () => () => void) => {
      effects.push(fn());
    },
  };
  const mail = await nativeMail(ctx);
  value = { address: "first@qq.com", provider: "qq", enabled: true };
  await watch();
  assert.equal(mail.enabled(), false);
  secrets.set(
    mailCredentialRef(value.address, value.provider),
    "fake-authorization-code",
  );
  await changed();
  assert.equal(mail.enabled(), true);
  value = { ...value, address: "other@qq.com" };
  assert.equal(mail.enabled(), false);
  await watch();
  assert.equal(mail.enabled(), false);
  value = { ...value, address: "FIRST@qq.com" };
  await watch();
  assert.equal(mail.enabled(), true);
  value = { ...value, enabled: false };
  assert.equal(mail.enabled(), false);
  value = { ...value, enabled: true };
  secrets.clear();
  await changed();
  assert.equal(mail.enabled(), false);
  assert.ok(!JSON.stringify(value).includes("authorization-code"));
  value = { address: "candidate@example.com", provider: "custom", enabled: true, host: "smtp.example.com", port: 587, security: "starttls" };
  secrets.set(mailCredentialRef(value.address, value.provider, value), "fake-company-code");
  await watch();
  assert.equal(mail.enabled(), true);
  value = { ...value, host: "smtp.other.com" };
  await watch();
  assert.equal(mail.enabled(), false);
  for (const dispose of effects) dispose();
});

test("桌面版 volatile Config 与主会话选择可用，侧栏恢复只执行引用查询", async () => {
  const parsed = NativeConfig({});
  assert.equal(parsed.address.get(), "");
  assert.equal(parsed.provider.get(), "qq");
  assert.equal(parsed.enabled.get(), false);
  const mail = await nativeMail(
    {
      settings: {},
      credentials: { describe: async () => ({ configured: false }) },
      on: () => () => {},
      effect: (fn: any) => fn(),
    },
    parsed,
  );
  assert.equal(mail.enabled(), false);
  assert.equal(
    selectedSessionId({
      byId: {
        one: { id: "one", retainedBy: { mainView: 1 } },
        two: { id: "two", retainedBy: { mainView: 0 } },
      },
    }),
    "one",
  );
  let received: any;
  const controls = nativeControls(
    {
      remote: {
        commands: {
          execute: async (_id: string, text: string) => {
            received = JSON.parse(text.slice("/resume-grill ".length));
            return {
              ok: true,
              value: {
                result: { kind: "success", text: '{"kind":"workspace"}' },
              },
            };
          },
        },
      },
    },
    "one",
    "workbench",
  );
  await controls.act({ action: "restore", reference: { action: "workspace" } });
  assert.deepEqual(received, {
    action: "restore",
    reference: { action: "workspace" },
    surface: "workbench",
  });
});

test("volatile 入口配置优先于 settings.register，未填完的自定义 SMTP 不阻断启动但禁止发信", async () => {
  let reload!: () => Promise<void>;
  const secrets = new Map<string, string>();
  const config: any = {
    ...NativeConfig({ provider: "custom", host: "", enabled: true }),
    address: "candidate@example.com",
  };
  const mail = await nativeMail(
    {
      settings: {
        register: () => assert.fail("entry config must take precedence over settings.register"),
      },
      credentials: {
        describe: async (ref: string) => ({ configured: secrets.has(ref) }),
        resolve: async (ref: string) =>
          secrets.has(ref) ? { value: secrets.get(ref) } : undefined,
      },
      on: (event: string, fn: () => Promise<void>) => {
        if (event === "app-boot/config-reload") reload = fn;
        return () => {};
      },
      effect: (fn: () => unknown) => fn(),
    },
    config,
  );
  assert.equal(mail.enabled(), false);
  await assert.rejects(mail.verify(), /自定义 SMTP 需要服务器、端口和加密方式/);

  config.host = "smtp.example.com";
  config.port = 587;
  config.security = "starttls";
  secrets.set(
    mailCredentialRef("candidate@example.com", "custom", {
      host: "smtp.example.com",
      port: 587,
      security: "starttls",
    }),
    "fake-custom-code",
  );
  await reload();
  assert.equal(mail.enabled(), true);
});
