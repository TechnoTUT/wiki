import { useEffect, useState } from "react";

export class ApiError extends Error { constructor(public status: number, m: string) { super(m); } }
export async function api<T>(path: string, body?: unknown): Promise<T> {
  const init: RequestInit = body === undefined ? {} : { method: "POST", body: body instanceof FormData ? body : JSON.stringify(body), headers: body instanceof FormData ? {} : { "Content-Type": "application/json" } };
  const r = await fetch("/api/" + path, init);
  const j = await r.json().catch(() => ({ error: "通信エラー" }));
  if (!r.ok) throw new ApiError(r.status, (j as { error?: string }).error ?? "エラー");
  return j as T;
}
export function useApi<T>(path: string, rev = 0): { data?: T; error?: string } {
  const [s, set] = useState<{ path?: string; data?: T; error?: string }>({});
  useEffect(() => {
    let live = true;
    api<T>(path).then((data) => live && set({ path, data }), (e: Error) => live && set({ path, error: e.message }));
    return () => { live = false; };
  }, [path, rev]);
  return s.path === path ? s : {};
}
export const q = (o: Record<string, string | number | undefined>) =>
  Object.entries(o).filter(([, v]) => v !== undefined && v !== "").map(([k, v]) => `${k}=${encodeURIComponent(v!)}`).join("&");
export const when = (ts: string) => new Date(ts).toLocaleString("ja-JP", { timeZone: "Asia/Tokyo", dateStyle: "medium", timeStyle: "short" });
export interface Me { user: { name: string; groups: string[]; blocked: string | null } | null; signup: boolean }
