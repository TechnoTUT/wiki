import { displayTitle, parseTitle, pathOf, type Title } from "./title";

export interface ImageInfo { path: string; width: number; height: number }
export interface ParseContext {
  exists(t: Title): boolean;
  image(name: string): ImageInfo | undefined;
}
export interface Parsed { html: string; links: Title[] }

export const esc = (s: string) =>
  s.replace(/&(?!(?:[a-zA-Z][a-zA-Z0-9]{1,30}|#\d{1,7}|#x[0-9a-fA-F]{1,6});)/g, "&amp;")
    .replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

const INLINE = "b|i|u|s|del|ins|em|strong|small|big|sub|sup|span|code|kbd|tt|samp|var|cite|abbr|mark|ruby|rt|rp|rb|font|q|bdi";
const BLOCK = "div|blockquote|center|p|h2|h3|h4|h5|h6|ul|ol|li|dl|dt|dd|table|tbody|thead|tr|td|th|caption|pre|figure|figcaption|nav";
const VOID = new Set(["br", "hr", "img", "wbr"]);
const TAG = new RegExp(`<(/?)(${INLINE}|${BLOCK}|br|hr|wbr)\\b([^<>]*?)(/?)>`, "gi");
const BLOCK_LINE = new RegExp(`^\\s*</?(?:div|blockquote|center|p|table|tr|td|th|ul|ol|li|dl|dt|dd|h[2-6])\\b`, "i");
const ATTRS = new Set(["class", "style", "title", "lang", "dir", "align", "valign", "colspan", "rowspan", "width", "height", "scope", "border", "cellpadding", "cellspacing", "color", "size", "bgcolor"]);

function safeStyle(v: string): string {
  const d = v.replace(/&(#x?[0-9a-f]+|[a-z]+);?/gi, "!");
  if (/url\s*\(|expression|image(-set)?\s*\(|@import|javascript|behaviou?r|-moz-binding|[\\<>]|\/\*|attr\s*\(|var\s*\(|position\s*:/i.test(d)) return "";
  return v;
}
export function safeAttrs(src: string): string {
  let out = "";
  const seen = new Set<string>();
  for (const m of src.matchAll(/([a-zA-Z][\w-]*)\s*=\s*(?:"([^"]*)"?|'([^']*)'?|([^\s"'>]+))/g)) {
    const k = m[1].toLowerCase();
    if (!ATTRS.has(k) || seen.has(k)) continue;
    let v = (m[2] ?? m[3] ?? m[4] ?? "").trim();
    if (k === "style") v = safeStyle(v);
    if (!v) continue;
    seen.add(k);
    out += ` ${k}="${esc(v)}"`;
  }
  return out;
}

/** Closes unclosed tags and drops stray closers so a page can never break out of its container. */
function balance(html: string): string {
  const stack: string[] = [];
  let out = "";
  let last = 0;
  for (const m of html.matchAll(/<(\/?)([a-z][a-z0-9]*)\b[^>]*>/g)) {
    out += html.slice(last, m.index);
    last = m.index + m[0].length;
    const tag = m[2];
    if (VOID.has(tag)) { out += m[0]; continue; }
    if (!m[1]) { stack.push(tag); out += m[0]; continue; }
    const at = stack.lastIndexOf(tag);
    if (at < 0) continue;
    // A stray closer inside a cell must not close structure outside of it.
    if (stack.slice(at + 1).some((t) => /^(td|th|table|li|figure)$/.test(t)) && !/^(table|tr|tbody|td|th|ul|ol|dl|li|figure)$/.test(tag)) continue;
    while (stack.length > at) out += `</${stack.pop()}>`;
  }
  out += html.slice(last);
  while (stack.length) out += `</${stack.pop()}>`;
  return out;
}

export function parse(source: string, ctx: ParseContext): Parsed {
  const links = new Map<string, Title>();
  const note = (t: Title) => links.set(`${t.ns}:${t.title}`, t);
  const stash: string[] = [];
  const put = (html: string) => `\x7f${stash.push(html) - 1}\x7f`;
  const unstash = (s: string): string => {
    for (let i = 0; i < 12 && s.includes("\x7f"); i++) s = s.replace(/\x7f(\d+)\x7f/g, (_, n) => stash[+n] ?? "");
    return s;
  };
  const toc: { level: number; text: string; id: string }[] = [];
  const ids = new Map<string, number>();
  let depth = 0;

  function imageTag(info: ImageInfo, alt: string, w?: number, h?: number): string {
    let width = info.width, height = info.height;
    if ((w || h) && width && height) {
      const r = Math.min(w ? w / width : Infinity, h ? h / height : Infinity, 1);
      width = Math.max(1, Math.round(width * r)); height = Math.max(1, Math.round(height * r));
    }
    const dim = width && height ? ` width="${width}" height="${height}"` : "";
    return `<img src="/${esc(encodeURI(info.path))}" alt="${esc(alt)}"${dim} loading="lazy">`;
  }
  function file(t: Title, opts: string[]): string {
    note(t);
    let kind = "", align = "", alt = "", caption = "", link: string | null = null, w: number | undefined, h: number | undefined;
    for (const raw of opts) {
      const o = raw.trim();
      let m: RegExpExecArray | null;
      if (/^(thumb|thumbnail|サムネイル|サムネール)$/i.test(o)) kind = "thumb";
      else if (/^(frame|framed|フレーム)$/i.test(o)) kind = "frame";
      else if (/^(frameless|フレームなし)$/i.test(o)) kind = "frameless";
      else if (/^(border|境界|ボーダー)$/i.test(o)) continue;
      else if (/^(left|左)$/i.test(o)) align = "left";
      else if (/^(right|右)$/i.test(o)) align = "right";
      else if (/^(center|centre|中央)$/i.test(o)) align = "center";
      else if (/^(none|なし|無し)$/i.test(o)) align = "none";
      else if ((m = /^(\d*)(?:x(\d+))?\s*(?:px|ピクセル)$/i.exec(o))) { w = m[1] ? +m[1] : undefined; h = m[2] ? +m[2] : undefined; }
      else if ((m = /^(?:alt|代替文)=(.*)$/is.exec(o))) alt = m[1];
      else if ((m = /^(?:link|リンク)=(.*)$/is.exec(o))) link = m[1].trim();
      else caption = o;
    }
    const info = ctx.image(t.title);
    if (!info) return `<a class="new" href="${esc(pathOf("特別:アップロード"))}?name=${encodeURIComponent(t.title)}">${esc(displayTitle(t))}</a>`;
    if ((kind === "thumb" || kind === "frameless") && !w && !h) w = 300;
    if (kind === "frame") w = h = undefined;
    let href = pathOf(t);
    if (link !== null && /^https?:\/\//i.test(link)) href = link;
    else if (link) { const lt = parseTitle(link); if (lt) href = pathOf(lt); }
    const cap = caption ? inline(caption) : "";
    const img = imageTag(info, alt || (kind === "thumb" || kind === "frame" ? "" : caption.replace(/\x7f\d+\x7f/g, "")), w, h);
    const a = link === "" ? img : `<a class="image" href="${esc(href)}">${img}</a>`;
    if (kind === "thumb" || kind === "frame")
      return `<figure class="thumb ${align || "right"}">${a}${cap ? `<figcaption>${cap}</figcaption>` : ""}</figure>`;
    return align ? `<figure class="plain ${align}">${a}</figure>` : a;
  }
  function wikilink(body: string): string {
    const parts = body.split("|");
    let target = parts[0].trim();
    const colon = target.startsWith(":");
    const hashAt = target.indexOf("#");
    const frag = hashAt >= 0 ? target.slice(hashAt + 1).replace(/\s+/g, "_") : "";
    if (hashAt >= 0) target = target.slice(0, hashAt);
    const label = parts.length > 1 ? parts.slice(1).join("|") : "";
    if (!target && frag) return `<a href="#${esc(encodeURIComponent(frag))}">${inline(label || "#" + frag)}</a>`;
    const iw = /^(mw|mediawikiwiki|wikipedia|w|ja):(.+)$/i.exec(target);
    if (iw) {
      const base = /^m/i.test(iw[1]) ? "https://www.mediawiki.org/wiki/" : "https://ja.wikipedia.org/wiki/";
      return `<a class="external" rel="nofollow noopener" href="${base}${esc(encodeURI(iw[2].replace(/\s/g, "_")))}">${inline(label || target)}</a>`;
    }
    const t = parseTitle(target);
    if (!t) return `[[${inline(body)}]]`;
    if (!colon && t.ns === 6) return file(t, parts.slice(1));
    if (!colon && t.ns === 14) { note(t); return ""; }
    if (t.ns >= 0) note(t);
    const known = t.ns < 0 || ctx.exists(t);
    const href = pathOf(t) + (known ? (frag ? "#" + encodeURIComponent(frag) : "") : "?action=edit");
    return `<a${known ? "" : ' class="new"'} href="${esc(href)}">${label ? inline(label) : esc(target.replace(/_/g, " "))}</a>`;
  }
  function quotes(line: string): string {
    let b = false, i = false, out = "";
    for (const part of line.split(/('{2,})/)) {
      if (!/^'{2,}$/.test(part)) { out += part; continue; }
      let n = part.length;
      if (n === 4) { out += "'"; n = 3; }
      if (n > 5) { out += "'".repeat(n - 5); n = 5; }
      if (n === 2) { out += i ? "</i>" : "<i>"; i = !i; }
      else if (n === 3) { out += b ? "</b>" : "<b>"; b = !b; }
      else if (b && i) { out += "</i></b>"; b = i = false; }
      else if (b || i) { out += b ? "</b><i>" : "</i><b>"; [b, i] = [i, b]; }
      else { out += "<b><i>"; b = i = true; }
    }
    return out + (i ? "</i>" : "") + (b ? "</b>" : "");
  }
  function inline(s: string): string {
    if (++depth > 20) { depth--; return esc(s); }
    s = s.replace(TAG, (_, c, name, attrs) => {
      const n = name.toLowerCase();
      if (c && VOID.has(n)) return n === "br" ? put("<br>") : "";
      return put(c ? `</${n}>` : `<${n}${safeAttrs(attrs)}>`);
    });
    s = s.replace(/(?<!\[)\[((?:https?:)?\/\/[^\s\[\]<>"\x7f]+)[ \t]*([^\[\]\n]*)\]/gi, (_, u, l) =>
      put(`<a class="external" rel="nofollow noopener" href="${esc(u)}">${l ? inline(l) : esc(u)}</a>`));
    for (let n = 0; n < 8; n++) {
      const next = s.replace(/\[\[([^\[\]]+)\]\]/g, (_, b) => put(wikilink(b)));
      if (next === s) break;
      s = next;
    }
    s = s.replace(/https?:\/\/[^\s\[\]<>"\x7f「」、。（）]+/gi, (u) => {
      const tail = /(?:'{2,}.*|[.,;:!?)]+)$/.exec(u)?.[0] ?? "";
      const url = tail ? u.slice(0, -tail.length) : u;
      return put(`<a class="external" rel="nofollow noopener" href="${esc(url)}">${esc(url)}</a>`) + tail;
    });
    s = s.replace(/__(?:NO|FORCE)?(?:TOC|EDITSECTION|GALLERY|目次非表示)__/g, "");
    s = s.split("\n").map((l) => quotes(esc(l))).join("\n");
    depth--;
    return unstash(s);
  }
  function gallery(attrs: string, body: string): string {
    const num = (k: string, d: number) => Math.min(1200, +(new RegExp(`${k}\\s*=\\s*["']?(\\d+)`, "i").exec(attrs)?.[1] ?? d));
    const w = num("widths", 120), h = num("heights", 120);
    let out = "";
    for (const line of body.split("\n")) {
      const [name, ...rest] = line.trim().split("|");
      if (!name) continue;
      let t = parseTitle(name);
      if (t && t.ns !== 6) t = { ns: 6, title: t.title };
      if (!t) continue;
      note(t);
      const info = ctx.image(t.title);
      const cap = rest.filter((o) => !/^(?:alt|代替文|link|リンク)=/i.test(o.trim())).join("|");
      const pic = info ? `<a class="image" href="${esc(pathOf(t))}">${imageTag(info, "", w, h)}</a>` : `<a class="new" href="${esc(pathOf(t))}">${esc(displayTitle(t))}</a>`;
      out += `<li style="max-width:${w + 20}px"><div class="gallery-pic">${pic}</div><div class="gallery-caption">${cap ? inline(cap) : ""}</div></li>`;
    }
    return `<ul class="gallery">${out}</ul>`;
  }
  function table(lines: string[]): string {
    let out = `<table${safeAttrs(lines[0].replace(/^\s*\{\|/, ""))}>`;
    let caption = "", row = "", rowAttrs = "", rows = "", started = false;
    let cell: { tag: string; attrs: string; lines: string[] } | null = null;
    const endCell = () => {
      if (!cell) return;
      const c = cell; cell = null;
      const body = c.lines.length === 1 ? inline(c.lines[0].trim()) : blocks(c.lines);
      if (c.tag === "caption") caption = `<caption${c.attrs}>${body}</caption>`;
      else row += `<${c.tag}${c.attrs}>${body}</${c.tag}>`;
    };
    const endRow = () => { endCell(); if (started && row) rows += `<tr${rowAttrs}>${row}</tr>`; row = ""; rowAttrs = ""; started = true; };
    const cells = (tag: string, text: string, sep: RegExp) => {
      // separators inside [[links]] are not cell boundaries
      const held: string[] = [];
      const safe = text.replace(/\[\[[^\]]*\]\]/g, (x) => `\x01${held.push(x) - 1}\x01`);
      const back = (x: string) => x.replace(/\x01(\d+)\x01/g, (_, n) => held[+n]);
      for (const part of safe.split(sep)) {
        endCell();
        const m = /^([^|]*)\|(?!\|)(.*)$/s.exec(part);
        const isAttr = m && /^[^\x01]*=[^\x01]*$|^\s*$/.test(m[1]);
        cell = { tag, attrs: isAttr ? safeAttrs(m[1]) : "", lines: [back(isAttr ? m[2] : part)] };
      }
    };
    for (let i = 1; i < lines.length; i++) {
      const raw = lines[i], l = raw.trim();
      if (l.startsWith("{|")) {
        const end = tableEnd(lines, i);
        (cell as { lines: string[] } | null)?.lines.push(...lines.slice(i, end + 1));
        i = end;
      } else if (l.startsWith("|}")) break;
      else if (l.startsWith("|-")) { endRow(); rowAttrs = safeAttrs(l.replace(/^\|-+/, "")); }
      else if (l.startsWith("|+")) { endCell(); cells("caption", l.slice(2), /(?!)/); }
      else if (l.startsWith("!")) { started = true; cells("th", l.slice(1), /!!|\|\|/); }
      else if (l.startsWith("|")) { started = true; cells("td", l.slice(1), /\|\|/); }
      else (cell as { lines: string[] } | null)?.lines.push(raw);
    }
    endRow();
    return out + caption + `<tbody>${rows}</tbody></table>`;
  }
  function tableEnd(lines: string[], from: number): number {
    let d = 0;
    for (let i = from; i < lines.length; i++) {
      const l = lines[i].trim();
      if (l.startsWith("{|")) d++;
      else if (l.startsWith("|}") && --d === 0) return i;
    }
    return lines.length - 1;
  }
  function list(items: string[]): string {
    const TAGS: Record<string, [string, string]> = { "*": ["ul", "li"], "#": ["ol", "li"], ":": ["dl", "dd"], ";": ["dl", "dt"] };
    const kind = (c: string) => TAGS[c][0];
    let out = "";
    let stack: string[] = []; // marker characters with an open item
    for (const item of items) {
      const prefix = /^[*#:;]+/.exec(item)![0];
      let body = item.slice(prefix.length).trim(), dd = "";
      if (prefix.endsWith(";")) { const c = body.search(/ ?:(?!\/\/)/); if (c > 0 && !body.slice(0, c).includes("[")) { dd = body.slice(c).replace(/^ ?:/, ""); body = body.slice(0, c); } }
      let common = 0;
      while (common < stack.length && common < prefix.length && kind(stack[common]) === kind(prefix[common])) common++;
      while (stack.length > common) { const c = stack.pop()!; out += `</${TAGS[c][1]}></${kind(c)}>`; }
      if (common === prefix.length && common > 0) {
        out += `</${TAGS[stack[common - 1]][1]}><${TAGS[prefix[common - 1]][1]}>`;
        stack[common - 1] = prefix[common - 1];
      }
      for (let i = common; i < prefix.length; i++) { out += `<${kind(prefix[i])}><${TAGS[prefix[i]][1]}>`; stack.push(prefix[i]); }
      out += inline(body);
      if (dd) { out += `</dt><dd>${inline(dd.trim())}`; stack[stack.length - 1] = ":"; }
    }
    while (stack.length) { const c = stack.pop()!; out += `</${TAGS[c][1]}></${kind(c)}>`; }
    return out;
  }
  function blocks(lines: string[]): string {
    if (++depth > 20) { depth--; return esc(lines.join("\n")); }
    let out = "", para: string[] = [];
    const flush = () => {
      if (!para.length) return;
      const h = inline(para.join("\n")); para = [];
      if (!h.trim()) return;
      out += /<(figure|div|ul|table|pre|blockquote)\b/.test(h) ? `<div class="p">${h}</div>` : `<p>${h}</p>`;
    };
    for (let i = 0; i < lines.length; i++) {
      const l = lines[i];
      let m: RegExpExecArray | null;
      if (!l.trim()) flush();
      else if (/^\s*\{\|/.test(l)) { flush(); const end = tableEnd(lines, i); out += table(lines.slice(i, end + 1)); i = end; }
      else if ((m = /^(={1,6})(.+?)\1\s*(?:\x7f\d+\x7f)?\s*$/.exec(l))) {
        flush();
        const level = m[1].length, h = inline(m[2].trim());
        const text = h.replace(/<[^>]*>/g, "").trim();
        let id = text.replace(/&amp;/g, "&").replace(/\s+/g, "_").replace(/["<>&]/g, "") || "section";
        const n = (ids.get(id) ?? 0) + 1; ids.set(id, n);
        if (n > 1) id += `_${n}`;
        toc.push({ level, text, id });
        if (toc.length === 1) out += "\x02";
        // "= x =" is an h1 in wikitext; the page title already owns h1
        const tag = `h${Math.max(2, level)}`;
        out += `<${tag} id="${esc(id)}">${h}</${tag}>`;
      } else if (/^-{4,}/.test(l)) { flush(); out += "<hr>"; }
      else if (/^[*#:;]/.test(l)) { flush(); const it = [l]; while (i + 1 < lines.length && /^[*#:;]/.test(lines[i + 1])) it.push(lines[++i]); out += list(it); }
      else if (/^ \S/.test(l) && !BLOCK_LINE.test(l)) { flush(); const it = [l.slice(1)]; while (/^ \S/.test(lines[i + 1] ?? "")) it.push(lines[++i].slice(1)); out += `<pre>${inline(it.join("\n"))}</pre>`; }
      else if (/^\x7f\d+\x7f$/.test(l.trim()) && /^<(ul|pre)/.test(stash[+l.trim().slice(1, -1)])) { flush(); out += l.trim(); }
      else if (BLOCK_LINE.test(l)) { flush(); out += inline(l) + "\n"; }
      else para.push(l);
    }
    flush();
    depth--;
    return out;
  }

  let s = source.replace(/\r\n?/g, "\n").replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, "");
  s = s.replace(/<nowiki\s*\/>/gi, "")
    .replace(/<nowiki>([\s\S]*?)<\/nowiki>/gi, (_, b) => put(esc(b)))
    .replace(/<!--[\s\S]*?(?:-->|$)/g, "")
    .replace(/<(pre|syntaxhighlight|source)\b([^>]*)>([\s\S]*?)<\/\1>/gi, (_, _t, _a, b) => `\n${put(`<pre>${esc(b.replace(/^\n/, ""))}</pre>`)}\n`)
    .replace(/<gallery\b([^>]*)>([\s\S]*?)<\/gallery>/gi, (_, a, b) => `\n${put(gallery(a, b))}\n`);
  let html = unstash(blocks(s.split("\n")));
  const wantToc = !/__NOTOC__|__目次非表示__/.test(source) && (toc.length >= 4 || /__(?:FORCE)?TOC__/.test(source));
  let nav = "";
  if (wantToc && toc.length) {
    const min = Math.min(...toc.map((t) => t.level));
    nav = `<nav class="toc"><b>目次</b><ul>${toc.map((t) => `<li style="margin-left:${(t.level - min) * 1.2}em"><a href="#${esc(encodeURIComponent(t.id))}">${t.text}</a></li>`).join("")}</ul></nav>`;
  }
  html = balance(html.replace("\x02", nav).replace(/\x02/g, ""));
  return { html, links: [...links.values()] };
}
