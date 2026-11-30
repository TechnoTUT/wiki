import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { MAIN_PAGE, SITE, displayTitle, fullTitle, parseTitle, pathOf, type Title } from "../shared/title";
import { esc, parse, type ImageInfo } from "../shared/wikitext";
import { allow, endSession, hashPassword, loadUser, startSession, verifyPassword, type App, type User } from "./auth";

const app = new Hono<App>();
const now = () => new Date().toISOString();
const fail = (status: 400 | 401 | 403 | 404 | 409 | 413 | 429, message: string) => new HTTPException(status, { message });

app.onError((e, c) => {
  if (e instanceof HTTPException) return c.json({ error: e.message }, e.status);
  console.error(JSON.stringify({ message: "unhandled", path: c.req.path, error: String(e), stack: (e as Error).stack }));
  return c.json({ error: "サーバーエラーが発生しました" }, 500);
});
app.use(async (c, next) => {
  const url = new URL(c.req.url);
  if (url.protocol === "http:" && url.hostname.includes(".")) {
    url.protocol = "https:";
    return c.redirect(url.href, 301);
  }
  await next();
  c.res.headers.set("X-Content-Type-Options", "nosniff");
  c.res.headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
  c.res.headers.set("X-Frame-Options", "SAMEORIGIN");
});
app.use("/api/*", async (c, next) => {
  if (c.req.method !== "GET" && c.req.method !== "HEAD" && c.req.header("Origin") !== new URL(c.req.url).origin) throw fail(403, "不正なリクエスト元です");
  c.set("user", await loadUser(c));
  await next();
  c.res.headers.set("Cache-Control", "no-store");
});

function editor(user: User | null): User {
  if (!user) throw fail(401, "ログインしてください");
  if (user.blocked !== null) throw fail(403, `投稿をブロックされています: ${user.blocked}`);
  return user;
}
function sysop(user: User | null): User {
  const u = editor(user);
  if (!u.groups.includes("sysop")) throw fail(403, "管理者権限が必要です");
  return u;
}
function titleArg(s: string | undefined): Title {
  const t = parseTitle(s ?? "");
  if (!t) throw fail(400, "ページ名が正しくありません");
  return t;
}
interface PageRow { id: number; ns: number; title: string; latest: number; text: string; updated_at: string; deleted: number }
const findPage = (env: Env, t: Title) =>
  env.DB.prepare("SELECT id, ns, title, latest, text, updated_at, deleted FROM pages WHERE ns = ? AND title = ?").bind(t.ns, t.title).first<PageRow>();
const livePage = async (env: Env, t: Title) => { const p = await findPage(env, t); return p && !p.deleted ? p : null; };

async function render(env: Env, text: string) {
  const first = parse(text, { exists: () => true, image: () => undefined });
  const ok = new Set<string>();
  const images = new Map<string, ImageInfo>();
  // D1 allows at most 100 bound parameters per statement, so pass the list as one JSON value.
  const json = JSON.stringify(first.links.map((l) => [l.ns, l.title]));
  if (first.links.length) {
    const [p, i] = await env.DB.batch<{ ns: number; title: string; name: string } & ImageInfo>([
      env.DB.prepare("SELECT p.ns, p.title FROM json_each(?) j JOIN pages p ON p.ns = json_extract(j.value, '$[0]') AND p.title = json_extract(j.value, '$[1]') WHERE p.deleted = 0").bind(json),
      env.DB.prepare("SELECT i.name, i.path, i.width, i.height FROM json_each(?) j JOIN images i ON i.name = json_extract(j.value, '$[1]') WHERE json_extract(j.value, '$[0]') = 6").bind(json),
    ]);
    for (const r of p.results) ok.add(`${r.ns}:${r.title}`);
    for (const r of i.results) images.set(r.name, r);
  }
  const out = parse(text, { exists: (t) => ok.has(`${t.ns}:${t.title}`) || (t.ns === 6 && images.has(t.title)), image: (n) => images.get(n) });
  return { html: out.html, categories: out.links.filter((l) => l.ns === 14).map((l) => l.title) };
}

async function save(env: Env, t: Title, text: string, user: User, comment: string, minor: boolean, base: number | null) {
  const len = new TextEncoder().encode(text).length;
  if (len > 1_000_000) throw fail(413, "ページが大きすぎます");
  text = text.replace(/~{5}/g, now().slice(0, 16)).replace(/~{4}/g, `[[利用者:${user.name}|${user.name}]] ${now().slice(0, 16)} (UTC)`).replace(/~{3}/g, `[[利用者:${user.name}|${user.name}]]`).trimEnd();
  const page = await findPage(env, t);
  if (base !== null && (page && !page.deleted ? page.latest : 0) !== base) throw fail(409, "編集が競合しました。他の人が先に保存しています。");
  if (page && !page.deleted && page.text === text) return page.latest;
  const ts = now();
  const links = parse(text, { exists: () => true, image: () => undefined }).links;
  const key = "(SELECT id FROM pages WHERE ns = ?1 AND title = ?2)";
  const res = await env.DB.batch<{ id: number }>([
    env.DB.prepare("INSERT INTO pages (ns, title, updated_at) VALUES (?1, ?2, ?3) ON CONFLICT (ns, title) DO NOTHING").bind(t.ns, t.title, ts),
    // The guard makes the conflict check atomic with the insert.
    env.DB.prepare(`INSERT INTO revisions (page_id, parent_id, user_id, user_name, ts, comment, minor, len, text)
      SELECT id, latest, ?3, ?4, ?5, ?6, ?7, ?8, ?9 FROM pages WHERE ns = ?1 AND title = ?2 AND latest = ?10 RETURNING id`)
      .bind(t.ns, t.title, user.id, user.name, ts, comment, minor ? 1 : 0, len, text, page?.latest ?? 0),
  ]);
  const rev = res[1].results[0]?.id;
  if (!rev) throw fail(409, "編集が競合しました。他の人が先に保存しています。");
  await env.DB.batch([
    env.DB.prepare("UPDATE pages SET latest = ?3, len = ?4, text = ?5, updated_at = ?6, deleted = 0 WHERE ns = ?1 AND title = ?2").bind(t.ns, t.title, rev, len, text, ts),
    env.DB.prepare(`DELETE FROM links WHERE page_id = ${key}`).bind(t.ns, t.title),
    env.DB.prepare(`INSERT OR IGNORE INTO links (page_id, ns, title) SELECT ${key}, json_extract(value, '$[0]'), json_extract(value, '$[1]') FROM json_each(?3)`)
      .bind(t.ns, t.title, JSON.stringify(links.map((l) => [l.ns, l.title]))),
  ]);
  return rev;
}
const log = (env: Env, user: string, action: string, target: string, comment: string) =>
  env.DB.prepare("INSERT INTO logs (ts, user_name, action, target, comment) VALUES (?, ?, ?, ?, ?)").bind(now(), user, action, target, comment);

async function pageView(env: Env, t: Title, oldid?: number) {
  const page = await livePage(env, t);
  let text = page?.text ?? null, rev = page?.latest ?? 0, revInfo = null;
  if (oldid && page) {
    const r = await env.DB.prepare("SELECT id, text, ts, user_name FROM revisions WHERE id = ? AND page_id = ?").bind(oldid, page.id)
      .first<{ id: number; text: string; ts: string; user_name: string }>();
    if (!r) throw fail(404, "指定された版はありません");
    text = r.text; rev = r.id; revInfo = { id: r.id, ts: r.ts, user: r.user_name };
  }
  const image = t.ns === 6 ? await env.DB.prepare("SELECT path, size, width, height, mime, user_name, ts FROM images WHERE name = ?").bind(t.title).first() : null;
  const members = t.ns === 14 ? (await env.DB.prepare("SELECT p.ns, p.title FROM links l JOIN pages p ON p.id = l.page_id WHERE l.ns = 14 AND l.title = ? AND p.deleted = 0 ORDER BY p.title").bind(t.title).all<Title>()).results.map(fullTitle) : null;
  const usage = image ? (await env.DB.prepare("SELECT p.ns, p.title FROM links l JOIN pages p ON p.id = l.page_id WHERE l.ns = 6 AND l.title = ? AND p.deleted = 0").bind(t.title).all<Title>()).results.map(fullTitle) : null;
  const r = text === null ? null : await render(env, text);
  return { title: fullTitle(t), display: displayTitle(t), ns: t.ns, exists: !!page || !!image, html: r?.html ?? "", categories: r?.categories ?? [], rev, latest: page?.latest ?? 0, updated: page?.updated_at ?? null, oldrev: revInfo, image, usage, members };
}

// ---- session ----
app.get("/api/me", (c) => { const u = c.get("user"); return c.json({ user: u && { name: u.name, groups: u.groups, blocked: u.blocked }, signup: c.env.ALLOW_SIGNUP === "true" }); });
app.post("/api/login", async (c) => {
  const b = await c.req.json<{ name?: string; password?: string }>();
  const name = parseTitle(String(b.name ?? ""))?.title.replace(/_/g, " ") ?? "";
  const ip = c.req.header("CF-Connecting-IP") ?? "local";
  if (!(await allow(c, `login:${ip}`, 30, 900)) || !(await allow(c, `login:${ip}:${name}`, 8, 900))) throw fail(429, "試行回数が多すぎます。しばらくしてからお試しください。");
  const u = await c.env.DB.prepare("SELECT id, password FROM users WHERE name = ?").bind(name).first<{ id: number; password: string }>();
  if (!u || !(await verifyPassword(u.password, String(b.password ?? "")))) throw fail(401, "利用者名またはパスワードが違います");
  await startSession(c, u.id);
  return c.json({ ok: true });
});
app.post("/api/logout", async (c) => { await endSession(c); return c.json({ ok: true }); });
app.post("/api/signup", async (c) => {
  if (c.env.ALLOW_SIGNUP !== "true") throw fail(403, "アカウント作成は停止しています");
  const b = await c.req.json<{ name?: string; password?: string }>();
  const t = parseTitle(String(b.name ?? ""));
  const pw = String(b.password ?? "");
  if (!t || t.ns !== 0 || /[\/@:]/.test(t.title) || t.title.length > 60) throw fail(400, "この利用者名は使用できません");
  if (pw.length < 10 || pw.length > 512) throw fail(400, "パスワードは10文字以上にしてください");
  if (!(await allow(c, `signup:${c.req.header("CF-Connecting-IP") ?? "local"}`, 5, 86400))) throw fail(429, "試行回数が多すぎます");
  const r = await c.env.DB.prepare("INSERT INTO users (name, password, created_at) VALUES (?, ?, ?) ON CONFLICT (name) DO NOTHING RETURNING id")
    .bind(t.title.replace(/_/g, " "), await hashPassword(pw), now()).first<{ id: number }>();
  if (!r) throw fail(409, "その利用者名は既に使われています");
  await startSession(c, r.id);
  return c.json({ ok: true });
});
app.post("/api/password", async (c) => {
  const u = c.get("user");
  if (!u) throw fail(401, "ログインしてください");
  const b = await c.req.json<{ current?: string; password?: string }>();
  if (!(await allow(c, `pw:${u.id}`, 8, 900))) throw fail(429, "試行回数が多すぎます");
  const row = await c.env.DB.prepare("SELECT password FROM users WHERE id = ?").bind(u.id).first<{ password: string }>();
  if (!row || !(await verifyPassword(row.password, String(b.current ?? "")))) throw fail(403, "現在のパスワードが違います");
  const pw = String(b.password ?? "");
  if (pw.length < 10 || pw.length > 512) throw fail(400, "パスワードは10文字以上にしてください");
  await c.env.DB.batch([
    c.env.DB.prepare("UPDATE users SET password = ? WHERE id = ?").bind(await hashPassword(pw), u.id),
    c.env.DB.prepare("DELETE FROM sessions WHERE user_id = ?").bind(u.id),
  ]);
  await startSession(c, u.id);
  return c.json({ ok: true });
});

// ---- pages ----
app.get("/api/page", async (c) => c.json(await pageView(c.env, titleArg(c.req.query("title")), Number(c.req.query("oldid")) || undefined)));
app.get("/api/source", async (c) => {
  const t = titleArg(c.req.query("title"));
  const page = await livePage(c.env, t);
  const oldid = Number(c.req.query("oldid"));
  const old = oldid && page ? await c.env.DB.prepare("SELECT text FROM revisions WHERE id = ? AND page_id = ?").bind(oldid, page.id).first<{ text: string }>() : null;
  if (oldid && !old) throw fail(404, "指定された版はありません");
  return c.json({ text: old?.text ?? page?.text ?? "", base: page?.latest ?? 0, exists: !!page });
});
app.post("/api/preview", async (c) => { editor(c.get("user")); const b = await c.req.json<{ text?: string }>(); return c.json(await render(c.env, String(b.text ?? "").slice(0, 1_000_000))); });
app.post("/api/edit", async (c) => {
  const user = editor(c.get("user"));
  const b = await c.req.json<{ title?: string; text?: string; comment?: string; minor?: boolean; base?: number }>();
  const t = titleArg(b.title);
  if (t.ns < 0) throw fail(400, "このページは編集できません");
  if (t.ns === 8) sysop(user);
  if (typeof b.base !== "number" || typeof b.text !== "string") throw fail(400, "リクエストが正しくありません");
  if (!b.text.trim()) throw fail(400, "本文が空です");
  if (!(await allow(c, `edit:${user.id}`, 30, 300))) throw fail(429, "編集の間隔が短すぎます");
  return c.json({ rev: await save(c.env, t, b.text, user, String(b.comment ?? "").slice(0, 500), !!b.minor, b.base), title: fullTitle(t) });
});
app.post("/api/delete", async (c) => {
  const user = sysop(c.get("user"));
  const b = await c.req.json<{ title?: string; reason?: string }>();
  const t = titleArg(b.title);
  const stmts = [
    c.env.DB.prepare("UPDATE pages SET deleted = 1 WHERE ns = ? AND title = ?").bind(t.ns, t.title),
    c.env.DB.prepare("DELETE FROM links WHERE page_id = (SELECT id FROM pages WHERE ns = ? AND title = ?)").bind(t.ns, t.title),
    log(c.env, user.name, "delete", fullTitle(t), String(b.reason ?? "")),
  ];
  const img = t.ns === 6 ? await c.env.DB.prepare("SELECT path FROM images WHERE name = ?").bind(t.title).first<{ path: string }>() : null;
  if (img) stmts.push(c.env.DB.prepare("DELETE FROM images WHERE name = ?").bind(t.title));
  await c.env.DB.batch(stmts);
  if (img) await c.env.FILES.delete(img.path);
  return c.json({ ok: true });
});
app.post("/api/block", async (c) => {
  const user = sysop(c.get("user"));
  const b = await c.req.json<{ name?: string; reason?: string; days?: number; unblock?: boolean }>();
  const target = await c.env.DB.prepare("SELECT id FROM users WHERE name = ?").bind(String(b.name ?? "")).first<{ id: number }>();
  if (!target) throw fail(404, "利用者が見つかりません");
  const reason = String(b.reason ?? "");
  await c.env.DB.batch([
    b.unblock ? c.env.DB.prepare("DELETE FROM blocks WHERE user_id = ?").bind(target.id)
      : c.env.DB.prepare("INSERT OR REPLACE INTO blocks (user_id, by_name, reason, created_at, expires_at) VALUES (?, ?, ?, ?, ?)")
        .bind(target.id, user.name, reason, now(), b.days ? new Date(Date.now() + b.days * 864e5).toISOString() : null),
    log(c.env, user.name, b.unblock ? "unblock" : "block", `利用者:${b.name}`, reason),
  ]);
  return c.json({ ok: true });
});
app.get("/api/history", async (c) => {
  const t = titleArg(c.req.query("title"));
  const p = await livePage(c.env, t);
  if (!p) return c.json([]);
  return c.json((await c.env.DB.prepare("SELECT id, parent_id, user_name, ts, comment, minor, len FROM revisions WHERE page_id = ? ORDER BY id DESC LIMIT 500").bind(p.id).all()).results);
});
app.get("/api/diff", async (c) => {
  const p = await livePage(c.env, titleArg(c.req.query("title")));
  if (!p) throw fail(404, "ページがありません");
  const get = (id: number) => c.env.DB.prepare("SELECT id, text, ts, user_name, comment FROM revisions WHERE id = ? AND page_id = ?").bind(id, p.id).first<{ id: number }>();
  const b = await get(Number(c.req.query("diff")));
  if (!b) throw fail(404, "指定された版はありません");
  const a = await get(Number(c.req.query("oldid")));
  return c.json({ a, b });
});

// ---- lists ----
const REV = `SELECT r.id, r.parent_id, p.ns, p.title, r.user_name, r.ts, r.comment, r.minor, r.len,
  r.len - coalesce((SELECT len FROM revisions q WHERE q.id = r.parent_id), 0) AS delta FROM revisions r JOIN pages p ON p.id = r.page_id WHERE p.deleted = 0`;
const withTitle = <T extends Title>(rows: T[]) => rows.map((r) => ({ ...r, title: fullTitle(r) }));
app.get("/api/recent", async (c) => c.json(withTitle((await c.env.DB.prepare(`${REV} ORDER BY r.id DESC LIMIT 100`).all<Title>()).results)));
app.get("/api/contribs", async (c) => {
  const name = c.req.query("user") ?? "";
  const b = await c.env.DB.prepare("SELECT b.reason, b.expires_at FROM blocks b JOIN users u ON u.id = b.user_id WHERE u.name = ? AND (b.expires_at IS NULL OR b.expires_at > ?)").bind(name, now()).first();
  return c.json({ block: b, revs: withTitle((await c.env.DB.prepare(`${REV} AND r.user_name = ? ORDER BY r.id DESC LIMIT 500`).bind(name).all<Title>()).results) });
});
app.get("/api/pages", async (c) => c.json(withTitle((await c.env.DB.prepare("SELECT ns, title, len, updated_at FROM pages WHERE deleted = 0 AND ns <> 6 ORDER BY ns, title").all<Title>()).results)));
app.get("/api/users", async (c) => c.json((await c.env.DB.prepare("SELECT u.name, u.created_at, (SELECT count(*) FROM revisions r WHERE r.user_id = u.id) AS edits, (SELECT group_concat(grp, ', ') FROM user_groups g WHERE g.user_id = u.id AND (g.expires_at IS NULL OR g.expires_at > ?)) AS groups FROM users u WHERE u.password <> '' ORDER BY u.name").bind(now()).all()).results));
app.get("/api/files", async (c) => c.json((await c.env.DB.prepare("SELECT name, path, size, width, height, user_name, ts FROM images ORDER BY ts DESC").all()).results));
app.get("/api/backlinks", async (c) => {
  const t = titleArg(c.req.query("title"));
  return c.json(withTitle((await c.env.DB.prepare("SELECT p.ns, p.title FROM links l JOIN pages p ON p.id = l.page_id WHERE l.ns = ? AND l.title = ? AND p.deleted = 0 ORDER BY p.title").bind(t.ns, t.title).all<Title>()).results));
});
app.get("/api/search", async (c) => {
  const q = (c.req.query("q") ?? "").trim().slice(0, 100);
  if (!q) return c.json([]);
  const rows = await c.env.DB.prepare(
    `SELECT ns, title, instr(lower(replace(title, '_', ' ')), lower(?1)) AS ti, substr(text, max(1, instr(lower(text), lower(?1)) - 40), 160) AS snippet
     FROM pages WHERE deleted = 0 AND (instr(lower(replace(title, '_', ' ')), lower(?1)) > 0 OR instr(lower(text), lower(?1)) > 0) ORDER BY ti = 0, ns, title LIMIT 50`).bind(q).all<Title>();
  return c.json(withTitle(rows.results));
});

// ---- files ----
function sniff(b: Uint8Array): { mime: string; ext: string[]; w: number; h: number } | null {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const s = (o: number, n: number) => String.fromCharCode(...b.subarray(o, o + n));
  if (b.length > 24 && s(1, 3) === "PNG") return { mime: "image/png", ext: ["png"], w: v.getUint32(16), h: v.getUint32(20) };
  if (b.length > 10 && /^GIF8[79]a/.test(s(0, 6))) return { mime: "image/gif", ext: ["gif"], w: v.getUint16(6, true), h: v.getUint16(8, true) };
  if (b.length > 30 && s(0, 4) === "RIFF" && s(8, 4) === "WEBP") {
    const k = s(12, 4);
    const [w, h] = k === "VP8X" ? [1 + (v.getUint32(24, true) & 0xffffff), 1 + (v.getUint32(26, true) >>> 8)] : k === "VP8 " ? [v.getUint16(26, true) & 0x3fff, v.getUint16(28, true) & 0x3fff] : [0, 0];
    return { mime: "image/webp", ext: ["webp"], w, h };
  }
  if (b.length > 4 && b[0] === 0xff && b[1] === 0xd8) {
    for (let o = 2; o + 9 < b.length;) {
      if (b[o] !== 0xff) break;
      const m = b[o + 1];
      if (m >= 0xc0 && m <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(m)) return { mime: "image/jpeg", ext: ["jpg", "jpeg"], w: v.getUint16(o + 7), h: v.getUint16(o + 5) };
      o += 2 + v.getUint16(o + 2);
    }
    return { mime: "image/jpeg", ext: ["jpg", "jpeg"], w: 0, h: 0 };
  }
  return null;
}
app.post("/api/upload", async (c) => {
  const user = editor(c.get("user"));
  if (Number(c.req.header("Content-Length") ?? 0) > 11e6) throw fail(413, "ファイルは10MBまでです");
  if (!(await allow(c, `upload:${user.id}`, 20, 600))) throw fail(429, "アップロードの間隔が短すぎます");
  const form = await c.req.formData();
  const f = form.get("file");
  if (!(f instanceof File) || f.size > 10e6) throw fail(400, "10MBまでの画像ファイルを選択してください");
  const t = parseTitle(String(form.get("name") || f.name).replace(/[\/\\:]/g, "-"));
  if (!t) throw fail(400, "ファイル名が正しくありません");
  const name = t.title;
  const bytes = new Uint8Array(await f.arrayBuffer());
  const kind = sniff(bytes);
  if (!kind) throw fail(400, "PNG / JPEG / GIF / WebP のみアップロードできます");
  if (!kind.ext.includes(name.split(".").pop()!.toLowerCase())) throw fail(400, `拡張子が内容(${kind.mime})と一致しません`);
  if (await c.env.DB.prepare("SELECT 1 FROM images WHERE name = ?").bind(name).first()) throw fail(409, "同名のファイルがあります");
  const path = `images/u/${crypto.randomUUID()}/${name}`;
  await c.env.FILES.put(path, bytes, { httpMetadata: { contentType: kind.mime } });
  await c.env.DB.prepare("INSERT INTO images (name, path, size, width, height, mime, user_name, ts) VALUES (?, ?, ?, ?, ?, ?, ?, ?)").bind(name, path, bytes.length, kind.w, kind.h, kind.mime, user.name, now()).run();
  await log(c.env, user.name, "upload", `ファイル:${name}`, "").run();
  const desc = String(form.get("description") ?? "").trim();
  if (desc) await save(c.env, { ns: 6, title: name }, desc, user, "アップロード", false, null);
  return c.json({ title: `ファイル:${name}` });
});
app.get("/images/*", async (c) => {
  let key = decodeURIComponent(new URL(c.req.url).pathname).slice(1);
  if (/^images\/(deleted|temp|tmp|lockdir)\//.test(key)) return c.notFound();
  // old thumbnail URLs: images/thumb/a/ab/Name.png/300px-Name.png
  key = key.replace(/^images\/thumb\/(.+)\/[^/]+$/, "images/$1");
  const obj = await c.env.FILES.get(key, { onlyIf: c.req.raw.headers });
  if (!obj) return c.notFound();
  const h = new Headers({ ETag: obj.httpEtag, "Cache-Control": "public, max-age=86400", "Content-Security-Policy": "default-src 'none'; sandbox" });
  obj.writeHttpMetadata(h);
  return "body" in obj && obj.body ? new Response(obj.body, { headers: h }) : new Response(null, { status: 304, headers: h });
});

// ---- compatibility with old MediaWiki URLs, then the app shell ----
app.all("/api/*", (c) => c.json({ error: "not found" }, 404));
app.get("/index.php", (c) => {
  const q = new URL(c.req.url).searchParams;
  const t = parseTitle(q.get("title") || MAIN_PAGE);
  const out = new URLSearchParams();
  for (const k of ["action", "oldid", "diff"]) if (q.get(k)) out.set(k, q.get(k)!);
  if (q.get("search")) return c.redirect(`${pathOf("特別:検索")}?q=${encodeURIComponent(q.get("search")!)}`, 302);
  const qs = out.toString();
  return c.redirect(pathOf(t ?? MAIN_PAGE) + (qs ? `?${qs}` : ""), 301);
});
app.get("/index.php/*", (c) => c.redirect(new URL(c.req.url).pathname.slice("/index.php".length), 301));
app.get("/", (c) => c.redirect(pathOf(MAIN_PAGE), 302));
app.get("/robots.txt", (c) => c.text("User-agent: *\nDisallow: /api/\nDisallow: /*?action=\nDisallow: /*?oldid=\nDisallow: /*?diff=\n"));
app.get("/:rest{(load|api|rest|thumb|opensearch_desc|img_auth)\\.php}", (c) => c.text("Gone", 410));
app.get("/:rest{(load|api|rest|thumb|opensearch_desc|img_auth)\\.php/.*}", (c) => c.text("Gone", 410));
app.get("*", async (c) => {
  const url = new URL(c.req.url);
  if (/^\/(@|src\/|shared\/|node_modules\/|favicon|logo(_dark)?\.svg|theme\.js)/.test(url.pathname)) {
    const r = await c.env.ASSETS.fetch(c.req.raw);
    return new Response(r.body, r);
  }
  let raw: string;
  try { raw = decodeURIComponent(url.pathname.slice(1)); } catch { return c.text("Bad Request", 400); }
  const shell = await c.env.ASSETS.fetch(new URL("/index.html", url));
  const t = parseTitle(raw);
  const plain = t && t.ns >= 0 && !url.search;
  const view = plain ? await pageView(c.env, t) : null;
  const special = t?.ns === -1;
  const status = !t || (view && !view.exists) ? 404 : 200;
  const res = new HTMLRewriter()
    .on("title", { element(e) { e.setInnerContent(`${t ? displayTitle(t) : "エラー"} - ${SITE}`); } })
    .on("#root", { element(e) { if (view?.exists) e.setInnerContent(`<main class="content"><h1>${esc(view.display)}</h1>${view.html}</main>`, { html: true }); } })
    .on("head", { element(e) { if (url.search || special || status === 404) e.append('<meta name="robots" content="noindex">', { html: true }); } })
    .transform(new Response(shell.body, { status, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-cache", "Content-Security-Policy": CSP } }));
  return res;
});
// Zaraz itself is same-origin (/cdn-cgi/zaraz/); these are the endpoints its Google Analytics tool sends to.
const ANALYTICS = "https://*.google-analytics.com https://*.analytics.google.com https://stats.g.doubleclick.net https://www.google.com https://www.google.co.jp";
const CSP = import.meta.env.DEV ? "default-src * 'unsafe-inline' 'unsafe-eval' data: ws:" :
  `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: ${ANALYTICS}; connect-src 'self' ${ANALYTICS}; frame-ancestors 'self'; base-uri 'none'; form-action 'self'; object-src 'none'`;

export default { fetch: app.fetch } satisfies ExportedHandler<Env>;
