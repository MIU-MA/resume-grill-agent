export function parsePanelPort(value: string | undefined) {
  if (value === undefined) return undefined; // Use startPanel's default port.
  const raw = value.trim();
  const port = Number(raw);
  if (!/^\d+$/.test(raw) || port > 65535)
    throw new Error("RESUME_PANEL_PORT 必须是 0 到 65535 之间的整数，设为 0 可自动分配端口。");
  return port;
}
