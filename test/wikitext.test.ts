import { describe, expect, it } from "vitest";
import { parse } from "../shared/wikitext";
import { parseTitle, pathOf } from "../shared/title";

const ctx = { exists: (t: { title: string }) => t.title === "ある", image: (n: string) => (n === "A.png" ? { path: "images/a/ab/A.png", width: 800, height: 400 } : undefined) };
const h = (s: string) => parse(s, ctx).html;

describe("wikitext", () => {
  it("formats", () => expect(h("'''太字''' と ''斜体''")).toBe("<p><b>太字</b> と <i>斜体</i></p>"));
  it("links", () => { expect(h("[[ある|x]]")).toContain('<a href="/%E3%81%82%E3%82%8B">x</a>'); expect(h("[[ない]]")).toContain('class="new"'); });
  it("images", () => { const r = h("[[ファイル:A.png|なし|サムネイル|442x442ピクセル|説明 [https://a.example b]]]"); expect(r).toContain('<figure class="thumb none">'); expect(r).toContain('width="442" height="221"'); expect(r).toContain('href="https://a.example"'); });
  it("lists", () => expect(h("* a\n** b\n* c")).toBe("<ul><li>a<ul><li>b</li></ul></li><li>c</li></ul>"));
  it("tables", () => expect(h('{| class="wikitable"\n|+題\n!A!!B\n|-\n|1||[[ある|2]]\n|}')).toBe('<table class="wikitable"><caption>題</caption><tbody><tr><th>A</th><th>B</th></tr><tr><td>1</td><td><a href="/%E3%81%82%E3%82%8B">2</a></td></tr></tbody></table>'));
  it("gallery", () => expect(h("文<gallery widths=300>\nファイル:A.png|'''c'''\n</gallery>後")).toContain("<b>c</b>"));
  it("balances", () => { expect(h("</div></div>x")).not.toContain("</div></div>"); expect(h('<div style="color:red; >x')).toMatch(/<\/div>$/); });
});
describe("xss", () => {
  const bad = ["<script>alert(1)</script>", "<img src=x onerror=alert(1)>", '<div onclick="x()">a</div>', "[javascript:alert(1) x]", '<span style="background:url(javascript:1)">a</span>',
    '[https://a/"onmouseover="x y]', "[[ある|<svg onload=x>]]", '[[ファイル:A.png|alt="><script>x</script>]]', '<b title="<script>">x</b>', "\x7f0\x7f<script>", '{| onclick="x"\n|a\n|}', "<iframe src=//x>",
    '<a href="javascript:x">y</a>', "<span style='color:red;position:fixed'>a</span>"];
  for (const s of bad) it(s.slice(0, 40), () => {
    const r = h(s);
    const tags = r.match(/<[^>]*>/g) ?? [];
    expect(tags.join("")).not.toMatch(/<(script|iframe|svg)/i);
    for (const t of tags) { const noValues = t.replace(/"[^"]*"/g, '""'); expect(noValues).not.toMatch(/\son\w+\s*=/i); expect(t).not.toMatch(/href="\s*javascript|url\(|position/i); }
  });
});
describe("titles", () => {
  it("normalises", () => { expect(parseTitle("user:foo bar")).toEqual({ ns: 2, title: "Foo_bar" }); expect(parseTitle("ファイル:a.png")).toEqual({ ns: 6, title: "A.png" }); expect(parseTitle("a|b")).toBeNull(); expect(parseTitle("A¢¢hi")).toEqual({ ns: 0, title: "A¢¢hi" }); });
  it("paths", () => expect(decodeURIComponent(pathOf({ ns: 0, title: "a?b/c" }))).toBe("/a?b/c"));
});
