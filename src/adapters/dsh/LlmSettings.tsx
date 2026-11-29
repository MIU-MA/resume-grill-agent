import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import {
  defaultLlmSettings,
  llmCredentialRef,
  llmEndpoint,
  llmPresets,
  type LlmSettings as Settings,
} from "../../shared/llm-settings.js";
import { selectedSessionId } from "./controls.js";
declare const __NATIVE_CSS__: string;

const fieldName = (key: string) => "llm" + key[0].toUpperCase() + key.slice(1);

export function LlmSettings({ scope, credentials, useSessions, testLlm }: any) {
  const snapshot: any = useSyncExternalStore(
    scope.subscribe.bind(scope),
    scope.getSnapshot.bind(scope),
  );
  const sessionId = useSessions ? useSessions(selectedSessionId) : undefined;
  const [edit, setEdit] = useState<{ value: Settings; revision: number }>();
  const [secret, setSecret] = useState("");
  const [configured, setConfigured] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const lock = useRef(false);

  const saved = Object.fromEntries(
    Object.entries(defaultLlmSettings).map(([key, fallback]) => [
      key,
      snapshot.value?.[fieldName(key)] ?? fallback,
    ]),
  ) as Settings;
  const draft = edit?.value ?? saved;
  const endpoint = llmEndpoint(draft);
  const ref = llmCredentialRef(draft.provider, draft.baseUrl);

  useEffect(() => {
    if (snapshot.status !== "ready" || !credentials?.describe) return;
    let live = true;
    setConfigured(false);
    void credentials
      .describe([ref])
      .then((result: any) => {
        if (live && result?.ok) setConfigured(!!result.value?.[ref]?.configured);
      })
      .catch(() => {
        if (live) setConfigured(false);
      });
    return () => {
      live = false;
    };
  }, [snapshot.status, ref, credentials]);

  if (snapshot.status !== "ready")
    return <p role="status">暂时无法读取模型设置。</p>;

  const change = (value: Partial<Settings>) => {
    if ("baseUrl" in value || "provider" in value) setSecret("");
    setEdit({
      value: { ...draft, ...value },
      revision: edit?.revision ?? snapshot.revision,
    });
    setMessage("");
  };
  const run = async (work: () => Promise<string>) => {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    try {
      setMessage(await work());
    } catch {
      setMessage("操作未完成，请核对模型设置和 DSH 连接。");
    } finally {
      lock.current = false;
      setBusy(false);
    }
  };
  return (
    <section className="rg-native rg-settings" aria-label="模型设置">
      <style>{__NATIVE_CSS__}</style>
      <form
        className="rg-mail-editor"
        onSubmit={(e) => {
          e.preventDefault();
          void run(async () => {
            if (!endpoint && (draft.enabled || secret))
              return "请填写有效的模型地址和名称。";
            if (secret.trim()) {
              if (!(await credentials.set(ref, secret.trim())).ok)
                throw new Error();
              setSecret("");
            }
            const info = await credentials.describe([ref]);
            if (!info.ok) throw new Error();
            const hasKey = !!info.value?.[ref]?.configured;
            setConfigured(hasKey);
            if (draft.enabled && endpoint?.requiresApiKey && !hasKey)
              return "此模型地址需要 API Key。";
            const ok = await scope.mutate(
              Object.entries(draft).map(([key, value]) => ({
                op: "set",
                path: [fieldName(key)],
                value,
              })),
              edit?.revision ?? snapshot.revision,
            );
            if (ok === false) return "其他窗口已修改设置，请重新打开并核对。";
            setEdit(undefined);
            return "已保存模型设置。";
          });
        }}
      >
        <fieldset disabled={busy || !snapshot.writable}>
          <label>
            模型服务{" "}
            <select
              value={draft.provider}
              onChange={(e) =>
                change({
                  provider: e.target.value as Settings["provider"],
                  baseUrl: "",
                  model: "",
                })
              }
            >
              {Object.keys(llmPresets).map((p) => (
                <option key={p}>{p}</option>
              ))}
            </select>
          </label>
          <label>
            Base URL{" "}
            <input
              type="url"
              value={draft.baseUrl}
              placeholder={llmPresets[draft.provider].baseUrl}
              onChange={(e) => change({ baseUrl: e.target.value })}
            />
          </label>
          <label>
            模型名称{" "}
            <input
              value={draft.model}
              placeholder={llmPresets[draft.provider].model}
              onChange={(e) => change({ model: e.target.value })}
            />
          </label>
          <label>
            API Key{" "}
            <input
              type="password"
              autoComplete="new-password"
              value={secret}
              placeholder={
                configured
                  ? "已保存；留空保留，填写则替换"
                  : endpoint?.requiresApiKey === false
                    ? "本机模型可留空"
                    : "填写此模型服务的 API Key"
              }
              onChange={(e) => {
                if (!edit) setEdit({ value: draft, revision: snapshot.revision });
                setSecret(e.target.value);
              }}
            />
          </label>
          <p className="rg-note">
            {endpoint?.requiresApiKey === false
              ? "本机回环模型无需 API Key。"
              : configured
                ? "此模型地址的 API Key 已保存（由 DSH 凭据服务管理）。"
                : "此模型地址还没有保存 API Key。"}
          </p>
          <label>
            <input
              type="checkbox"
              checked={draft.redactPii}
              onChange={(e) => change({ redactPii: e.target.checked })}
            />
            发送公网模型前自动脱敏手机号/邮箱/证件号
          </label>
          <label>
            <input
              type="checkbox"
              checked={draft.enabled}
              onChange={(e) => change({ enabled: e.target.checked })}
            />
            启用 LLM 辅助简历分析
          </label>
          <p className="rg-note">
            启用后，分析会将简历和岗位内容发送至所选服务。公网服务可能按用量收费。
          </p>
          <button type="submit">保存模型设置</button>
          <button
            type="button"
            disabled={!sessionId || !!edit || !!secret || !saved.enabled}
            onClick={() =>
              void run(async () => (await testLlm(sessionId)).message)
            }
          >
            测试模型连接
          </button>
          <button
            type="button"
            disabled={!endpoint || !!edit || !configured}
            onClick={() =>
              void run(async () => {
                if (!(await credentials.unset(ref)).ok) throw new Error();
                setConfigured(false);
                setSecret("");
                return "已移除 API Key。";
              })
            }
          >
            移除 API Key
          </button>
        </fieldset>
      </form>
      {message && <p role="status">{message}</p>}
    </section>
  );
}
