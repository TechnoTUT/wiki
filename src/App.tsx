import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { MAIN_PAGE, SITE, displayTitle, fullTitle, parseTitle, pathOf } from "../shared/title";
import { ApiError, api, q, useApi, when, type Me } from "./api";
import { diff } from "./diff";

const go = (url: string) => { history.pushState(null, "", url); dispatchEvent(new Event("wiki:nav")); window.scrollTo(0, 0); };
function useLocation() {
  const [, tick] = useState(0);
  useEffect(() => {
    const f = () => tick((n) => n + 1);
    addEventListener("popstate", f); addEventListener("wiki:nav", f);
    return () => { removeEventListener("popstate", f); removeEventListener("wiki:nav", f); };
  }, []);
  let raw = "";
  try { raw = decodeURIComponent(location.pathname.slice(1)); } catch { /* shown as an invalid title */ }
  return { raw: raw || MAIN_PAGE, params: new URLSearchParams(location.search) };
}
const Link = ({ to, children, className }: { to: string; children: ReactNode; className?: string }) => <a href={to} className={className}>{children}</a>;
const T = ({ t, label }: { t: string; label?: string }) => <a href={pathOf(t)}>{label ?? t.replace(/_/g, " ")}</a>;
const sp = (name: string) => pathOf("特別:" + name);

export function App() {
  const { raw, params } = useLocation();
  const [rev, setRev] = useState(0);
  const me = useApi<Me>("me", rev).data ?? { user: null, signup: false };
  const refresh = () => setRev((n) => n + 1);
  const title = parseTitle(raw);
  const key = location.pathname + location.search;
  useEffect(() => { document.title = `${title ? displayTitle(title) : "エラー"} - ${SITE}`; }, [key]);
  // In-app navigation for every same-origin link, including those inside rendered wikitext.
  const click = (e: React.MouseEvent) => {
    const a = (e.target as Element).closest("a");
    if (!a || e.defaultPrevented || e.button || e.metaKey || e.ctrlKey || e.shiftKey || a.target || a.origin !== location.origin || a.pathname.startsWith("/images/")) return;
    if (a.hash && a.pathname === location.pathname && a.search === location.search) return;
    e.preventDefault(); go(a.href);
  };
  const action = params.get("action");
  let body: ReactNode;
  if (!title) body = <Err m="ページ名が正しくありません" />;
  else if (title.ns === -1) body = <Special key={key} name={title.title} params={params} me={me} refresh={refresh} />;
  else {
    const t = fullTitle(title);
    if (action === "edit" || action === "submit" || params.get("veaction")) body = <Edit key={key} t={t} oldid={params.get("oldid")} me={me} />;
    else if (action === "history") body = <History key={key} t={t} />;
    else if (params.get("diff")) body = <Diff key={key} t={t} a={params.get("oldid") ?? ""} b={params.get("diff")!} />;
    else if (action === "delete") body = <Delete key={key} t={t} />;
    else body = <View key={key} t={t} oldid={params.get("oldid")} me={me} />;
  }
  return (
    <div className="app" onClick={click}>
      <header>
        <Link to={pathOf(MAIN_PAGE)} className="brand">
          <img className="on-light" src="/logo.svg" alt="TechnoTUT" width="160" height="40" />
          <img className="on-dark" src="/logo_dark.svg" alt="TechnoTUT" width="160" height="40" />
          <span className="rule" />
          <span className="name"><strong>Wiki</strong></span>
        </Link>
        <Search initial={params.get("q") ?? ""} />
        <nav className="user">
          {me.user ? <>
            <T t={"利用者:" + me.user.name} label={me.user.name} />
            <Link to={sp("投稿記録/" + me.user.name)}>投稿記録</Link>
            <Link to={sp("パスワードの変更")}>パスワード</Link>
            <button className="link" onClick={() => api("logout", {}).then(refresh)}>ログアウト</button>
          </> : <>
            {me.signup && <Link to={sp("アカウント作成")}>アカウント作成</Link>}
            <Link to={sp("ログイン") + "?" + q({ returnto: title ? fullTitle(title) : "" })}>ログイン</Link>
          </>}
        </nav>
        <ThemeSwitch />
      </header>
      <div className="cols">
        <aside>
          <T t={MAIN_PAGE} /><Link to={sp("最近の更新")}>最近の更新</Link><Link to={sp("ページ一覧")}>ページ一覧</Link>
          <Link to={sp("ファイル一覧")}>ファイル一覧</Link><Link to={sp("登録利用者一覧")}>利用者一覧</Link><T t="編集方法" />
          {me.user && <Link to={sp("アップロード")}>アップロード</Link>}
          {title && title.ns >= 0 && <Link to={sp("リンク元") + "?" + q({ target: fullTitle(title) })}>リンク元</Link>}
        </aside>
        <main className="content">
          {title && title.ns >= 0 && <Tabs t={fullTitle(title)} cur={action ?? ""} me={me} />}
          {body}
        </main>
      </div>
      <footer><T t="TechnoTUT_Wiki:TechnoTUT_Wikiについて" label={`${SITE}について`} /> · <T t="TechnoTUT_Wiki:免責事項" label="免責事項" /></footer>
    </div>
  );
}
function ThemeSwitch() {
  const [dark, setDark] = useState(() => {
    const t = document.documentElement.dataset.theme;
    return t ? t === "dark" : matchMedia("(prefers-color-scheme: dark)").matches;
  });
  useEffect(() => {
    const mq = matchMedia("(prefers-color-scheme: dark)");
    const f = () => { if (!document.documentElement.dataset.theme) setDark(mq.matches); };
    mq.addEventListener("change", f);
    return () => mq.removeEventListener("change", f);
  }, []);
  const toggle = () => {
    const next = dark ? "light" : "dark";
    document.documentElement.dataset.theme = next;
    try { localStorage.setItem("theme", next); } catch { /* applies to this page only */ }
    setDark(!dark);
  };
  return (
    <button className="theme" role="switch" aria-checked={dark} aria-label="ダークモード" title="テーマを切り替える" onClick={toggle}>
      <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        {dark ? <><circle cx="12" cy="12" r="4" /><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" /></> : <path d="M20 14.5A8.5 8.5 0 0 1 9.5 4 8.5 8.5 0 1 0 20 14.5z" />}
      </svg>
    </button>
  );
}
const Err = ({ m }: { m: string }) => <p className="error" role="alert">{m}</p>;
const Loading = ({ error }: { error?: string }) => (error ? <Err m={error} /> : <p className="muted">読み込み中…</p>);

function Search({ initial }: { initial: string }) {
  const [s, set] = useState(initial);
  return (
    <form className="search" role="search" onSubmit={(e) => { e.preventDefault(); if (s.trim()) go(sp("検索") + "?" + q({ q: s })); }}>
      <input value={s} onChange={(e) => set(e.target.value)} placeholder="検索" aria-label="検索" /><button>検索</button>
    </form>
  );
}
function Tabs({ t, cur, me }: { t: string; cur: string; me: Me }) {
  const on = (a: string) => (cur === a ? "on" : undefined);
  return (
    <nav className="tabs">
      <a href={pathOf(t)} className={on("")}>閲覧</a>
      <a href={pathOf(t) + "?action=edit"} className={on("edit")}>{me.user ? "編集" : "ソースを閲覧"}</a>
      <a href={pathOf(t) + "?action=history"} className={on("history")}>履歴</a>
      {me.user?.groups.includes("sysop") && <a href={pathOf(t) + "?action=delete"} className={on("delete")}>削除</a>}
    </nav>
  );
}
function Wikitext({ html }: { html: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    for (const el of ref.current?.querySelectorAll<HTMLElement>(".mw-collapsible") ?? []) {
      if (el.dataset.ready) continue;
      el.dataset.ready = "1";
      const b = document.createElement("button");
      const label = () => { b.textContent = el.classList.contains("mw-collapsed") ? "[展開]" : "[折りたたむ]"; };
      b.className = "link toggle";
      b.onclick = () => { el.classList.toggle("mw-collapsed"); label(); };
      label();
      const host = el.tagName === "TABLE" ? el.querySelector("caption") ?? el.querySelector("th,td") : el;
      if (host === el) el.prepend(b); else host?.append(" ", b);
    }
    if (location.hash) document.getElementById(decodeURIComponent(location.hash.slice(1)))?.scrollIntoView();
  }, [html]);
  // html comes from shared/wikitext.ts, which escapes everything except an allow-list of tags
  return <div className="wikitext" ref={ref} dangerouslySetInnerHTML={{ __html: html }} />;
}

interface PageView { display: string; ns: number; exists: boolean; html: string; categories: string[]; rev: number; latest: number; updated: string | null; oldrev: { id: number; ts: string; user: string } | null; image: { path: string; size: number; width: number; height: number; mime: string; user_name: string; ts: string } | null; usage: string[] | null; members: string[] | null }
function View({ t, oldid, me }: { t: string; oldid: string | null; me: Me }) {
  const { data: p, error } = useApi<PageView>("page?" + q({ title: t, oldid: oldid ?? undefined }));
  if (!p) return <Loading error={error} />;
  return (
    <article>
      <h1>{p.display}</h1>
      {p.oldrev && <p className="notice">{when(p.oldrev.ts)} に {p.oldrev.user} が編集した版です。<a href={pathOf(t)}>最新版</a> · <a href={`${pathOf(t)}?action=edit&oldid=${p.oldrev.id}`}>この版に戻す(編集)</a></p>}
      {p.image && <figure className="file"><a href={"/" + encodeURI(p.image.path)}><img src={"/" + encodeURI(p.image.path)} alt={p.display} /></a>
        <figcaption>{p.image.width} × {p.image.height}、{(p.image.size / 1024).toFixed(0)} KB、{p.image.mime}<br />{when(p.image.ts)} <T t={"利用者:" + p.image.user_name} label={p.image.user_name} /></figcaption></figure>}
      {!p.exists && !p.members?.length && <p className="notice">このページはまだ存在しません。{me.user && <a href={pathOf(t) + "?action=edit"}>作成する</a>}</p>}
      <Wikitext html={p.html} />
      {p.members && <><h2>カテゴリ内のページ</h2><TitleList items={p.members} /></>}
      {p.usage && <><h2>ファイルの使用状況</h2><TitleList items={p.usage} /></>}
      {!!p.categories.length && <p className="cats">カテゴリ: {p.categories.map((c) => <T key={c} t={"カテゴリ:" + c} label={c.replace(/_/g, " ")} />)}</p>}
      {p.updated && <p className="muted">最終更新: {when(p.updated)}</p>}
    </article>
  );
}
const TitleList = ({ items }: { items: string[] }) => (items.length ? <ul>{items.map((i) => <li key={i}><T t={i} /></li>)}</ul> : <p className="muted">ありません</p>);

function Edit({ t, oldid, me }: { t: string; oldid: string | null; me: Me }) {
  const { data, error } = useApi<{ text: string; base: number; exists: boolean }>("source?" + q({ title: t, oldid: oldid ?? undefined }));
  const [text, setText] = useState<string>();
  const [comment, setComment] = useState("");
  const [minor, setMinor] = useState(false);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState<string>();
  const area = useRef<HTMLTextAreaElement>(null);
  const dirty = text !== undefined && text !== data?.text;
  useEffect(() => {
    const f = (e: BeforeUnloadEvent) => { if (dirty) e.preventDefault(); };
    addEventListener("beforeunload", f);
    return () => removeEventListener("beforeunload", f);
  }, [dirty]);
  if (!data) return <Loading error={error} />;
  const value = text ?? data.text;
  const can = !!me.user && me.user.blocked === null;
  const wrap = (a: string, b = "") => {
    const el = area.current!;
    const { selectionStart: s, selectionEnd: e } = el;
    setText(value.slice(0, s) + a + value.slice(s, e) + b + value.slice(e));
    requestAnimationFrame(() => { el.focus(); el.setSelectionRange(s + a.length, e + a.length); });
  };
  const run = async (f: () => Promise<void>) => { setBusy(true); setErr(""); try { await f(); } catch (e) { setErr(e instanceof ApiError && e.status === 409 ? e.message + " 本文をコピーしてから再読み込みしてください。" : (e as Error).message); } setBusy(false); };
  return (
    <form onSubmit={(e) => { e.preventDefault(); void run(async () => { await api("edit", { title: t, text: value, comment, minor, base: data.base }); go(pathOf(t)); }); }}>
      <h1>{t.replace(/_/g, " ")} を{!can ? "閲覧(ソース)" : data.exists ? "編集" : "作成"}</h1>
      {oldid && <p className="notice">過去の版を編集しています。保存すると、それ以降の変更は上書きされます。</p>}
      {!can && <p className="notice">{me.user ? `投稿をブロックされています: ${me.user.blocked}` : "編集するにはログインしてください。"}</p>}
      {can && <div className="tools">
        <button type="button" onClick={() => wrap("'''", "'''")}><b>B</b></button><button type="button" onClick={() => wrap("''", "''")}><i>I</i></button>
        <button type="button" onClick={() => wrap("[[", "]]")}>リンク</button><button type="button" onClick={() => wrap("[https://", " ]")}>外部リンク</button>
        <button type="button" onClick={() => wrap("[[ファイル:", "|サムネイル|]]")}>画像</button><button type="button" onClick={() => wrap("\n== ", " ==\n")}>見出し</button>
        <button type="button" onClick={() => wrap("\n* ")}>箇条書き</button><button type="button" onClick={() => wrap('\n{| class="wikitable"\n! 見出し1 !! 見出し2\n|-\n| ', " || \n|}\n")}>表</button>
        <button type="button" onClick={() => wrap("~~~~")}>署名</button>
      </div>}
      <textarea ref={area} value={value} readOnly={!can} onChange={(e) => setText(e.target.value)} rows={24} spellCheck={false} aria-label="本文" />
      {can && <><label>要約 <input value={comment} maxLength={500} onChange={(e) => setComment(e.target.value)} /></label>
        <label className="check"><input type="checkbox" checked={minor} onChange={(e) => setMinor(e.target.checked)} /> 細部の編集</label>
        <p><button className="primary" disabled={busy}>保存</button> <button type="button" disabled={busy} onClick={() => void run(async () => setPreview((await api<{ html: string }>("preview", { text: value })).html))}>プレビュー</button> <a href={pathOf(t)}>中止</a></p></>}
      {err && <Err m={err} />}
      {preview !== undefined && <section className="preview"><h2>プレビュー</h2><Wikitext html={preview} /></section>}
    </form>
  );
}
interface Rev { id: number; parent_id: number; user_name: string; ts: string; comment: string; minor: number; len: number; delta: number; title: string }
function History({ t }: { t: string }) {
  const { data, error } = useApi<Rev[]>("history?" + q({ title: t }));
  const [a, setA] = useState<number>();
  const [b, setB] = useState<number>();
  if (!data) return <Loading error={error} />;
  const A = a ?? data[1]?.id, B = b ?? data[0]?.id;
  return (
    <>
      <h1>{t.replace(/_/g, " ")} の変更履歴</h1>
      {data.length > 1 && <p><button onClick={() => go(`${pathOf(t)}?diff=${Math.max(A, B)}&oldid=${Math.min(A, B)}`)}>選択した版を比較</button></p>}
      <ul className="revs">{data.map((r) => <li key={r.id}>
        {data.length > 1 && <><input type="radio" name="a" checked={A === r.id} onChange={() => setA(r.id)} aria-label="比較元" /><input type="radio" name="b" checked={B === r.id} onChange={() => setB(r.id)} aria-label="比較先" /></>}
        <a href={`${pathOf(t)}?oldid=${r.id}`}>{when(r.ts)}</a> <T t={"利用者:" + r.user_name} label={r.user_name} /> {!!r.minor && <b>細</b>} <span className="muted">{r.len.toLocaleString()} バイト</span> {r.comment && <i>({r.comment})</i>}
        {!!r.parent_id && <> <a href={`${pathOf(t)}?diff=${r.id}&oldid=${r.parent_id}`}>差分</a></>}
      </li>)}</ul>
    </>
  );
}
interface DiffRev { id: number; text: string; ts: string; user_name: string; comment: string }
function Diff({ t, a, b }: { t: string; a: string; b: string }) {
  const { data, error } = useApi<{ a: DiffRev | null; b: DiffRev }>("diff?" + q({ title: t, oldid: a, diff: b }));
  if (!data) return <Loading error={error} />;
  const ops = diff(data.a ? data.a.text.split("\n") : [], data.b.text.split("\n"));
  const near = ops.map((_, i) => ops.slice(Math.max(0, i - 2), i + 3).some((o) => o.t !== " "));
  const info = (r: DiffRev) => <><a href={`${pathOf(t)}?oldid=${r.id}`}>{when(r.ts)}</a> {r.user_name} {r.comment && <i>({r.comment})</i>}</>;
  return (
    <>
      <h1>{t.replace(/_/g, " ")} の差分</h1>
      <p>{data.a ? info(data.a) : "(新規)"} → {info(data.b)}</p>
      <div className="diff">{ops.map((o, i) => near[i] ? <pre key={i} className={o.t === "+" ? "add" : o.t === "-" ? "del" : ""}>{o.t} {o.s}</pre> : near[i - 1] ? <hr key={i} /> : null)}</div>
    </>
  );
}
function Delete({ t }: { t: string }) {
  const [reason, set] = useState("");
  return <Form title={`${t.replace(/_/g, " ")} を削除`} submit="削除する" run={async () => { await api("delete", { title: t, reason }); go(pathOf(t)); }}><label>理由 <input value={reason} onChange={(e) => set(e.target.value)} /></label></Form>;
}
function Form({ title, submit, run, children }: { title: string; submit: string; run: () => Promise<void>; children: ReactNode }) {
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const on = async (e: FormEvent) => { e.preventDefault(); setBusy(true); setErr(""); try { await run(); } catch (x) { setErr((x as Error).message); } setBusy(false); };
  return <form className="form" onSubmit={on}><h1>{title}</h1>{children}{err && <Err m={err} />}<p><button className="primary" disabled={busy}>{submit}</button></p></form>;
}

function Special({ name, params, me, refresh }: { name: string; params: URLSearchParams; me: Me; refresh: () => void }) {
  const [page, ...rest] = name.split("/");
  const arg = rest.join("/").replace(/_/g, " ");
  switch (page.toLowerCase()) {
    case "最近の更新": case "recentchanges": return <RevList title="最近の更新" path="recent" />;
    case "投稿記録": case "contributions": return <Contribs user={arg || params.get("user") || ""} me={me} />;
    case "検索": case "search": return <SearchPage s={params.get("q") ?? params.get("search") ?? ""} />;
    case "ページ一覧": case "allpages": return <Pages />;
    case "ファイル一覧": case "listfiles": return <Files />;
    case "登録利用者一覧": case "listusers": return <Users />;
    case "リンク元": case "whatlinkshere": return <Backlinks t={arg || params.get("target") || ""} />;
    case "ログイン": case "userlogin": return <Login back={params.get("returnto")} refresh={refresh} signup={false} />;
    case "アカウント作成": case "createaccount": return me.signup ? <Login back={null} refresh={refresh} signup /> : <Err m="アカウント作成は停止しています" />;
    case "パスワードの変更": case "changepassword": return <Password />;
    case "アップロード": case "upload": return me.user ? <Upload name={params.get("name") ?? ""} /> : <Err m="アップロードするにはログインしてください" />;
    default: return <Err m="その特別ページはありません" />;
  }
}
function Revs({ revs }: { revs: Rev[] }) {
  return <ul className="revs">{revs.map((r) => <li key={r.id}>
    <span className="muted">{when(r.ts)}</span> <T t={r.title} /> {r.parent_id ? <a href={`${pathOf(r.title)}?diff=${r.id}&oldid=${r.parent_id}`}>差分</a> : <b>新</b>} <a href={pathOf(r.title) + "?action=history"}>履歴</a>{" "}
    <span className={r.delta < 0 ? "neg" : "pos"}>{r.delta > 0 ? "+" : ""}{r.delta}</span> <T t={"利用者:" + r.user_name} label={r.user_name} /> (<a href={sp("投稿記録/" + r.user_name)}>投稿記録</a>) {r.comment && <i>({r.comment})</i>}
  </li>)}</ul>;
}
function RevList({ title, path }: { title: string; path: string }) {
  const { data, error } = useApi<Rev[]>(path);
  return <><h1>{title}</h1>{data ? <Revs revs={data} /> : <Loading error={error} />}</>;
}
function Contribs({ user, me }: { user: string; me: Me }) {
  const [n, setN] = useState(0);
  const { data, error } = useApi<{ block: { reason: string; expires_at: string | null } | null; revs: Rev[] }>("contribs?" + q({ user }), n);
  const [reason, set] = useState("");
  const block = async (unblock: boolean) => { await api("block", { name: user, reason, unblock }); setN((x) => x + 1); };
  return <><h1>{user} の投稿記録</h1>
    {data?.block && <p className="notice">ブロック中: {data.block.reason}({data.block.expires_at ? when(data.block.expires_at) + " まで" : "無期限"})</p>}
    {me.user?.groups.includes("sysop") && data && (data.block ? <Form title="" submit="ブロック解除" run={() => block(true)}>{null}</Form>
      : <Form title="" submit="無期限ブロック" run={() => block(false)}><label>ブロック理由 <input value={reason} onChange={(e) => set(e.target.value)} /></label></Form>)}
    {data ? <Revs revs={data.revs} /> : <Loading error={error} />}</>;
}
function SearchPage({ s }: { s: string }) {
  const { data, error } = useApi<{ title: string; snippet: string }[]>("search?" + q({ q: s }));
  const exact = parseTitle(s);
  return <><h1>「{s}」の検索結果</h1>{exact && exact.ns >= 0 && <p>ページ名: <T t={fullTitle(exact)} /></p>}
    {data ? data.length ? <ul className="results">{data.map((r) => <li key={r.title}><T t={r.title} /><div className="muted">{r.snippet}</div></li>)}</ul> : <p>見つかりませんでした。</p> : <Loading error={error} />}</>;
}
function Pages() {
  const { data, error } = useApi<{ title: string; len: number }[]>("pages");
  return <><h1>ページ一覧</h1>{data ? <TitleList items={data.map((p) => p.title)} /> : <Loading error={error} />}</>;
}
function Files() {
  const { data, error } = useApi<{ name: string; path: string; user_name: string; ts: string }[]>("files");
  return <><h1>ファイル一覧</h1>{data ? <ul className="gallery">{data.map((f) => <li key={f.name}><div className="gallery-pic"><a href={pathOf("ファイル:" + f.name)}><img src={"/" + encodeURI(f.path)} alt="" loading="lazy" /></a></div><div className="gallery-caption"><T t={"ファイル:" + f.name} label={f.name.replace(/_/g, " ")} /><br />{f.user_name}</div></li>)}</ul> : <Loading error={error} />}</>;
}
function Users() {
  const { data, error } = useApi<{ name: string; edits: number; groups: string | null }[]>("users");
  return <><h1>登録利用者一覧</h1>{data ? <ul>{data.map((u) => <li key={u.name}><T t={"利用者:" + u.name} label={u.name} /> {u.groups && <span className="muted">({u.groups})</span>} <a href={sp("投稿記録/" + u.name)}>{u.edits} 回編集</a></li>)}</ul> : <Loading error={error} />}</>;
}
function Backlinks({ t }: { t: string }) {
  const { data, error } = useApi<{ title: string }[]>("backlinks?" + q({ title: t }));
  return <><h1>「{t.replace(/_/g, " ")}」へのリンク元</h1>{data ? <TitleList items={data.map((p) => p.title)} /> : <Loading error={error} />}</>;
}
function Login({ back, refresh, signup }: { back: string | null; refresh: () => void; signup: boolean }) {
  const [name, setName] = useState("");
  const [password, setPw] = useState("");
  return <Form title={signup ? "アカウント作成" : "ログイン"} submit={signup ? "作成" : "ログイン"} run={async () => { await api(signup ? "signup" : "login", { name, password }); refresh(); go(pathOf(back || MAIN_PAGE)); }}>
    <label>利用者名 <input value={name} onChange={(e) => setName(e.target.value)} autoComplete="username" required /></label>
    <label>パスワード <input type="password" value={password} onChange={(e) => setPw(e.target.value)} autoComplete={signup ? "new-password" : "current-password"} minLength={signup ? 10 : undefined} required /></label>
  </Form>;
}
function Password() {
  const [current, setC] = useState("");
  const [password, setP] = useState("");
  return <Form title="パスワードの変更" submit="変更" run={async () => { await api("password", { current, password }); go(pathOf(MAIN_PAGE)); }}>
    <label>現在のパスワード <input type="password" value={current} onChange={(e) => setC(e.target.value)} autoComplete="current-password" required /></label>
    <label>新しいパスワード <input type="password" value={password} onChange={(e) => setP(e.target.value)} autoComplete="new-password" minLength={10} required /></label>
  </Form>;
}
function Upload({ name: initial }: { name: string }) {
  const [file, setFile] = useState<File>();
  const [name, setName] = useState(initial);
  const [description, setD] = useState("");
  return <Form title="ファイルをアップロード" submit="アップロード" run={async () => {
    if (!file) throw new Error("ファイルを選択してください");
    const f = new FormData(); f.set("file", file); f.set("name", name || file.name); f.set("description", description);
    go(pathOf((await api<{ title: string }>("upload", f)).title));
  }}>
    <label>画像 (PNG / JPEG / GIF / WebP、10MBまで) <input type="file" accept="image/png,image/jpeg,image/gif,image/webp" onChange={(e) => { const f = e.target.files?.[0]; setFile(f); if (f && !name) setName(f.name); }} required /></label>
    <label>ファイル名 <input value={name} onChange={(e) => setName(e.target.value)} /></label>
    <label>説明 <textarea rows={4} value={description} onChange={(e) => setD(e.target.value)} /></label>
  </Form>;
}
