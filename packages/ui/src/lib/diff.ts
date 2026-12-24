export type DiffLineType = "add" | "del" | "ctx" | "hunk" | "meta";

export interface DiffLine {
  type: DiffLineType;
  text: string;
  oldNo?: number;
  newNo?: number;
}

export interface DiffFile {
  path: string;
  status: "added" | "deleted" | "modified" | "renamed";
  adds: number;
  dels: number;
  lines: DiffLine[];
}

/** Parse the output of `git diff` (unified format) into files with per-line numbers. */
export function parseDiff(text: string): DiffFile[] {
  if (!text.trim()) return [];
  const files: DiffFile[] = [];
  for (const chunk of text.split(/^diff --git /m).filter(Boolean)) {
    const rows = chunk.split("\n");
    const header = rows[0] ?? "";
    const file: DiffFile = {
      path: header.match(/ b\/(.+)$/)?.[1] ?? header,
      status: "modified",
      adds: 0,
      dels: 0,
      lines: [],
    };
    let oldNo = 0;
    let newNo = 0;
    let inHunk = false;
    for (const row of rows.slice(1)) {
      if (row.startsWith("@@")) {
        const m = row.match(/^@@ -(\d+)(?:,\d+)? \+(\d+)/);
        oldNo = Number(m?.[1] ?? 0);
        newNo = Number(m?.[2] ?? 0);
        inHunk = true;
        file.lines.push({ type: "hunk", text: row });
        continue;
      }
      if (!inHunk) {
        if (row.startsWith("new file mode")) file.status = "added";
        else if (row.startsWith("deleted file mode")) file.status = "deleted";
        else if (row.startsWith("rename to")) file.status = "renamed";
        continue; // index / --- / +++ lines
      }
      if (row.startsWith("+")) {
        file.adds++;
        file.lines.push({ type: "add", text: row.slice(1), newNo: newNo++ });
      } else if (row.startsWith("-")) {
        file.dels++;
        file.lines.push({ type: "del", text: row.slice(1), oldNo: oldNo++ });
      } else if (row.startsWith("\\")) {
        file.lines.push({ type: "meta", text: row });
      } else if (row !== "") {
        file.lines.push({ type: "ctx", text: row.slice(1), oldNo: oldNo++, newNo: newNo++ });
      }
    }
    files.push(file);
  }
  return files;
}

/**
 * Group the line indexes of a file's diff by hunk (hunk header excluded, "\\ No newline" meta lines excluded).
 */
export function splitHunks(lines: DiffLine[]): number[][] {
  const hunks: number[][] = [];
  let cur: number[] | null = null;
  lines.forEach((l, i) => {
    if (l.type === "hunk") {
      cur = [];
      hunks.push(cur);
    } else if (cur && l.type !== "meta") {
      cur.push(i);
    }
  });
  return hunks;
}

/** The part of a session's diff about one file, as text; `path` starts with the repository's name when the session has several. */
export function fileDiffOf(parts: { mount: string; diff: string }[], path: string): string {
  const [first, ...rest] = path.split("/");
  const part = parts.length > 1 ? parts.find((p) => p.mount === first) : parts[0];
  const rel = parts.length > 1 ? rest.join("/") : path;
  const chunk = part?.diff.split(/^(?=diff --git )/m).find((c) => parseDiff(c)[0]?.path === rel);
  return chunk ?? "";
}
