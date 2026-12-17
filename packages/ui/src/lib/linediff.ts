export interface DiffRow {
  type: "ctx" | "add" | "del";
  text: string;
}

/** Line-based diff (LCS). Used to show what a contract proposal changes. Huge inputs degrade to "replace everything". */
export function lineDiff(before: string, after: string): DiffRow[] {
  const a = before === "" ? [] : before.split("\n");
  const b = after === "" ? [] : after.split("\n");
  // trim common head/tail first: most edits are local
  let head = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) head++;
  let tail = 0;
  while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++;
  const x = a.slice(head, a.length - tail);
  const y = b.slice(head, b.length - tail);
  const rows: DiffRow[] = a.slice(0, head).map((text) => ({ type: "ctx", text }));
  if (x.length * y.length > 4_000_000) {
    rows.push(...x.map((text): DiffRow => ({ type: "del", text })), ...y.map((text): DiffRow => ({ type: "add", text })));
  } else {
    const w = y.length + 1;
    const lcs = new Uint32Array((x.length + 1) * w);
    for (let i = x.length - 1; i >= 0; i--)
      for (let j = y.length - 1; j >= 0; j--) lcs[i * w + j] = x[i] === y[j] ? lcs[(i + 1) * w + j + 1]! + 1 : Math.max(lcs[(i + 1) * w + j]!, lcs[i * w + j + 1]!);
    let i = 0;
    let j = 0;
    while (i < x.length && j < y.length) {
      if (x[i] === y[j]) rows.push({ type: "ctx", text: x[i++]! }), j++;
      else if (lcs[(i + 1) * w + j]! >= lcs[i * w + j + 1]!) rows.push({ type: "del", text: x[i++]! });
      else rows.push({ type: "add", text: y[j++]! });
    }
    while (i < x.length) rows.push({ type: "del", text: x[i++]! });
    while (j < y.length) rows.push({ type: "add", text: y[j++]! });
  }
  rows.push(...a.slice(a.length - tail).map((text): DiffRow => ({ type: "ctx", text })));
  return rows;
}
