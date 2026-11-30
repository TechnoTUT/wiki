export type Op = { t: " " | "+" | "-"; s: string };
/** Line diff (LCS, with common head and tail trimmed). */
export function diff(a: string[], b: string[]): Op[] {
  let h = 0, e = 0;
  while (h < a.length && h < b.length && a[h] === b[h]) h++;
  while (e < a.length - h && e < b.length - h && a[a.length - 1 - e] === b[b.length - 1 - e]) e++;
  const x = a.slice(h, a.length - e), y = b.slice(h, b.length - e);
  const out: Op[] = a.slice(0, h).map((s) => ({ t: " ", s }));
  if (x.length * y.length > 4e6) out.push(...x.map((s): Op => ({ t: "-", s })), ...y.map((s): Op => ({ t: "+", s })));
  else {
    const w = y.length + 1, L = new Uint32Array((x.length + 1) * w);
    for (let i = x.length - 1; i >= 0; i--) for (let j = y.length - 1; j >= 0; j--)
      L[i * w + j] = x[i] === y[j] ? L[(i + 1) * w + j + 1] + 1 : Math.max(L[(i + 1) * w + j], L[i * w + j + 1]);
    let i = 0, j = 0;
    while (i < x.length || j < y.length) {
      if (i < x.length && j < y.length && x[i] === y[j]) { out.push({ t: " ", s: x[i] }); i++; j++; }
      else if (i < x.length && (j >= y.length || L[(i + 1) * w + j] >= L[i * w + j + 1])) out.push({ t: "-", s: x[i++] });
      else out.push({ t: "+", s: y[j++] });
    }
  }
  return out.concat(a.slice(a.length - e).map((s) => ({ t: " ", s })));
}
