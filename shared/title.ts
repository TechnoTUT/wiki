export const SITE = "TechnoTUT Wiki";
export const MAIN_PAGE = "メインページ";

export const NS: Record<number, string> = {
  [-1]: "特別", 0: "", 1: "トーク", 2: "利用者", 3: "利用者・トーク", 4: "TechnoTUT_Wiki", 5: "TechnoTUT_Wiki・トーク",
  6: "ファイル", 7: "ファイル・トーク", 8: "MediaWiki", 10: "テンプレート", 12: "ヘルプ", 14: "カテゴリ", 15: "カテゴリ・トーク",
};
const ALIASES: Record<string, number> = {
  special: -1, talk: 1, user: 2, user_talk: 3, "利用者‐会話": 3, project: 4, project_talk: 5, file: 6, image: 6, 画像: 6,
  file_talk: 7, template: 10, help: 12, category: 14, category_talk: 15,
};
for (const [n, s] of Object.entries(NS)) if (s) ALIASES[s.toLowerCase()] = Number(n);

export interface Title { ns: number; title: string }

/** Normalises user input to a canonical title, or null when it cannot be a title. */
export function parseTitle(input: string): Title | null {
  let t = input.normalize("NFC").replace(/[\s_　]+/g, "_").replace(/^[_:]+|_+$/g, "");
  let ns = 0;
  const m = /^([^:]+):_*(.+)$/s.exec(t);
  if (m) {
    const n = ALIASES[m[1].replace(/_+$/, "").toLowerCase()];
    if (n !== undefined) { ns = n; t = m[2]; }
  }
  if (!t || /[\u0000-\u001f\u007f<>\[\]{}|#�]/.test(t) || new TextEncoder().encode(t).length > 255) return null;
  const [first] = t;
  // MediaWiki only upper-cases when the mapping stays a single character.
  const up = first.toUpperCase();
  if ([...up].length === 1) t = up + t.slice(first.length);
  return { ns, title: t };
}
export const fullTitle = (t: Title) => (NS[t.ns] ? `${NS[t.ns]}:` : "") + t.title;
export const displayTitle = (t: Title) => fullTitle(t).replace(/_/g, " ");
export const pathOf = (t: Title | string) =>
  "/" + encodeURIComponent(typeof t === "string" ? t : fullTitle(t)).replace(/%2F/g, "/").replace(/%3A/g, ":");
