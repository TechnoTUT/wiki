import type { Context } from "hono";
import { getCookie, setCookie, deleteCookie } from "hono/cookie";

export interface User { id: number; name: string; groups: string[]; blocked: string | null }
export type App = { Bindings: Env; Variables: { user: User | null } };
type Ctx = Context<App>;

const COOKIE = "wiki_session";
const DAYS = 30;
const b64 = (b: Uint8Array) => btoa(String.fromCharCode(...b));
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");
const sha256 = async (s: string) => hex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)));

async function pbkdf2(password: string, salt: Uint8Array<ArrayBuffer>, iterations: number, length: number, hash: string) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(password.normalize("NFC")), "PBKDF2", false, ["deriveBits"]);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: "PBKDF2", hash, salt, iterations }, key, length * 8));
}
/** Same format MediaWiki's Pbkdf2 password type uses, so migrated accounts keep their passwords. */
export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  return `:pbkdf2:sha512:30000:64:${b64(salt)}:${b64(await pbkdf2(password, salt, 30000, 64, "SHA-512"))}`;
}
export async function verifyPassword(stored: string, password: string): Promise<boolean> {
  const m = /^:pbkdf2:(sha256|sha512):(\d+):(\d+):([^:]+):([^:]+)$/.exec(stored);
  if (!m || +m[2] > 100000) return false;
  const want = unb64(m[5]);
  const got = await pbkdf2(password, unb64(m[4]), +m[2], +m[3], m[1] === "sha512" ? "SHA-512" : "SHA-256");
  return want.byteLength === got.byteLength && crypto.subtle.timingSafeEqual(want, got);
}

export async function loadUser(c: Ctx): Promise<User | null> {
  const token = getCookie(c, COOKIE);
  if (!token) return null;
  const now = new Date().toISOString();
  const row = await c.env.DB.prepare(
    `SELECT u.id, u.name, (SELECT json_group_array(grp) FROM user_groups g WHERE g.user_id = u.id AND (g.expires_at IS NULL OR g.expires_at > ?2)) AS groups,
       (SELECT reason FROM blocks b WHERE b.user_id = u.id AND (b.expires_at IS NULL OR b.expires_at > ?2)) AS blocked
     FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ?1 AND s.expires_at > ?2`)
    .bind(await sha256(token), now).first<{ id: number; name: string; groups: string; blocked: string | null }>();
  return row && { ...row, groups: JSON.parse(row.groups) as string[] };
}
export async function startSession(c: Ctx, userId: number) {
  const token = hex(crypto.getRandomValues(new Uint8Array(32)).buffer);
  const exp = new Date(Date.now() + DAYS * 864e5);
  await c.env.DB.batch([
    c.env.DB.prepare("DELETE FROM sessions WHERE expires_at < ?").bind(new Date().toISOString()),
    c.env.DB.prepare("INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)").bind(await sha256(token), userId, exp.toISOString()),
  ]);
  setCookie(c, COOKIE, token, { path: "/", httpOnly: true, secure: new URL(c.req.url).protocol === "https:", sameSite: "Lax", expires: exp });
}
export async function endSession(c: Ctx) {
  const token = getCookie(c, COOKIE);
  if (token) await c.env.DB.prepare("DELETE FROM sessions WHERE token_hash = ?").bind(await sha256(token)).run();
  deleteCookie(c, COOKIE, { path: "/" });
}
/** Returns false once `max` attempts were made for the key inside the window. */
export async function allow(c: Ctx, key: string, max: number, seconds: number): Promise<boolean> {
  const now = Math.floor(Date.now() / 1000);
  const [, , n] = await c.env.DB.batch<{ n: number }>([
    c.env.DB.prepare("DELETE FROM attempts WHERE at < ?").bind(now - 86400),
    c.env.DB.prepare("INSERT INTO attempts (key, at) VALUES (?, ?)").bind(key, now),
    c.env.DB.prepare("SELECT count(*) AS n FROM attempts WHERE key = ? AND at > ?").bind(key, now - seconds),
  ]);
  return n.results[0].n <= max;
}
