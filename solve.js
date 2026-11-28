// solve.js — a faster drop-in for makefun-diff 1.0.0.
//
// makefun-diff's rule, as its header states it: lines are cut after every
// "\n"; the common prefix is kept, then the common suffix; between them
// Myers's greedy search runs, keeping on each diagonal the path furthest
// into the old text, preferring a deletion when a deletion and an insertion
// reach the same point, never moving past either text's end; the first path
// to reach both ends is the script. The patch is then built with 3 lines
// of context, runs at most 6 kept lines apart sharing a hunk, deletions
// before insertions inside a run, and a "%" line after a line that ends
// its text without a newline.
//
// This module answers exactly as makefun-diff does, but faster:
//   - every distinct line is hashed to a small integer once, so the search
//     compares integers, never strings;
//   - the search runs on Int32Array V-vectors, one per edit distance, with
//     no object allocated in the inner loop (makefun-diff builds a path
//     object per diagonal per distance, plus a linked list of components);
//   - the script is recovered by walking the V-vectors back from the end,
//     which reproduces the same path the forward search chose;
//   - the patch is assembled from the runs with plain string appends.

const KEEP = '=';
const DELETE = '-';
const INSERT = '+';
const CONTEXT = 3;
const FORMAT = 'makefun-diff/1';

// Split a text into lines and map each distinct line to an integer id in
// the tables shared by both texts, so equality is an integer compare. A
// line is its content plus whether it ends in "\n": every line but the
// last ends in one, and the last line ends in one only when the text does
// not end in a newline it is a line of its own. So mid-text lines are
// keyed by their content alone (the "\n" is implied) and the last line, if
// it has none, is keyed in a separate map; the two maps share one id
// counter, so a last line never collides with a mid-text line of the same
// content. The empty text has no lines; "\n" has one, an empty line.
// Returns the split parts, the ids, and the index of the last part.
function tokenize(text, tables) {
  const parts = text.split('\n');
  const last = parts.length - 1;
  const count = last + (parts[last] !== '' ? 1 : 0);
  const ids = new Int32Array(count);
  for (let i = 0; i < last; i++) {
    const content = parts[i];
    let id = tables.map.get(content);
    if (id === undefined) { id = tables.next++; tables.map.set(content, id); }
    ids[i] = id;
  }
  if (parts[last] !== '') {
    const content = parts[last];
    let id = tables.lastMap.get(content);
    if (id === undefined) { id = tables.next++; tables.lastMap.set(content, id); }
    ids[last] = id;
  }
  return { parts, ids, last };
}

// The line at index i of a tokenized text, as the patch writes it.
function lineAt(tok, i) {
  return i < tok.last ? tok.parts[i] + '\n' : tok.parts[tok.last];
}

// The edit script of A[a0..a1) into B[b0..b1) as runs [{ kind, count }],
// by the rule above. A and B hold line ids, so lines compare as integers.
// V-vectors store x + 1 (0 means no path), so a fresh Int32Array needs no
// fill: its zeros already mark the diagonals no path reaches.
function editRuns(A, a0, a1, B, b0, b1) {
  const N = a1 - a0;
  const M = b1 - b0;
  if (N === 0) return M === 0 ? [] : [{ kind: INSERT, count: M }];
  if (M === 0) return [{ kind: DELETE, count: N }];
  const As = A.subarray(a0, a1);
  const Bs = B.subarray(b0, b1);
  // snapshots[d][k + d] is the furthest old-lines-consumed on diagonal k
  // after d edits (and the snake that follows), plus one; 0 is no path.
  const snapshots = [];
  // d = 0: the common prefix of the middle (empty after trimming, but the
  // code stays general).
  let cur = new Int32Array(1);
  let x = 0;
  let y = 0;
  while (x < N && y < M && As[x] === Bs[y]) { x++; y++; }
  cur[0] = x + 1;
  snapshots.push(cur);
  if (x === N && y === M) return [{ kind: KEEP, count: x }];
  let D = -1;
  let kEnd = 0;
  outer: for (let d = 1; d <= N + M; d++) {
    const prev = snapshots[d - 1];
    const plen = prev.length;
    cur = new Int32Array(2 * d + 1);
    // The diagonal index i = k + d runs 0, 2, ..., 2d. The deletion
    // candidate sits at prev[i - 2] (there for i >= 2) and the insertion
    // candidate at prev[i] (there for i <= 2d - 2), so the edges take one
    // candidate each and the interior takes both, with no index checks.
    for (let i = 0; i <= 2 * d; i += 2) {
      const k = i - d;
      let delStored = 0;
      let insStored = 0;
      if (i >= 2) delStored = prev[i - 2];
      if (i < plen) insStored = prev[i];
      const delValid = delStored > 0 && delStored <= N;
      const insValid = insStored > 0 && insStored <= M + k + 1;
      if (!delValid && !insValid) continue;
      // Further into the old text wins; a tie goes to the deletion.
      // The deletion's x is delStored, the insertion's is insStored - 1.
      if (delValid && (!insValid || delStored + 1 >= insStored)) x = delStored;
      else x = insStored - 1;
      y = x - k;
      while (x < N && y < M && As[x] === Bs[y]) { x++; y++; }
      cur[i] = x + 1;
      if (x === N && y === M) { D = d; kEnd = k; break outer; }
    }
    snapshots.push(cur);
  }
  if (D < 0) throw new Error('makefun-diff: the search ended without reaching both ends');
  // Walk back from the end, recovering each edit and the snake after it.
  // steps collects them in reverse: a snake (kept lines), then one edit.
  // Stored values hold x + 1, so the candidates are read off by one.
  const steps = [];
  let k = kEnd;
  x = N;
  for (let d = D; d >= 1; d--) {
    const prev = snapshots[d - 1];
    const delStored = k + d - 2 >= 0 && k + d - 2 < prev.length ? prev[k + d - 2] : 0;
    const delValid = delStored > 0 && delStored <= N;
    const insStored = k + d >= 0 && k + d < prev.length ? prev[k + d] : 0;
    const insValid = insStored > 0 && insStored <= M + k + 1;
    const isDel = delValid && (!insValid || delStored + 1 >= insStored);
    const xEdit = isDel ? delStored : insStored - 1;
    const snake = x - xEdit;
    if (snake > 0) steps.push({ kind: KEEP, count: snake });
    steps.push({ kind: isDel ? DELETE : INSERT, count: 1 });
    if (isDel) { k = k - 1; x = delStored - 1; }
    else { k = k + 1; x = insStored - 1; }
  }
  // The d = 0 snake, the common prefix of the middle.
  if (x > 0) steps.push({ kind: KEEP, count: x });
  // Reverse the steps and merge consecutive runs of one kind.
  const runs = [];
  for (let s = steps.length - 1; s >= 0; s--) {
    const st = steps[s];
    const last = runs[runs.length - 1];
    if (last !== undefined && last.kind === st.kind) last.count += st.count;
    else runs.push({ kind: st.kind, count: st.count });
  }
  return runs;
}

// make.fun's own patch of input.old into input.new, as one string.
export function run(input) {
  if (input === null || typeof input !== 'object' || typeof input.old !== 'string' || typeof input.new !== 'string') {
    throw new TypeError('makefun-diff: the input is { old, new }, two strings');
  }
  const tables = { map: new Map(), lastMap: new Map(), next: 0 };
  const a = tokenize(input.old, tables);
  const b = tokenize(input.new, tables);
  const n = a.ids.length;
  const m = b.ids.length;
  // The common prefix, then the common suffix of what is left.
  let prefix = 0;
  while (prefix < n && prefix < m && a.ids[prefix] === b.ids[prefix]) prefix++;
  let suffix = 0;
  while (suffix < n - prefix && suffix < m - prefix && a.ids[n - 1 - suffix] === b.ids[m - 1 - suffix]) suffix++;
  const runs = [];
  if (prefix > 0) runs.push({ kind: KEEP, count: prefix });
  runs.push(...editRuns(a.ids, prefix, n - suffix, b.ids, prefix, m - suffix));
  if (suffix > 0) runs.push({ kind: KEEP, count: suffix });

  // The change spans: each a stretch of deletions and insertions between
  // two kept lines, at old line o and new line p.
  const spans = [];
  let o = 0;
  let p = 0;
  let deleted = 0;
  let inserted = 0;
  for (const r of runs) {
    if (r.kind === KEEP) { o += r.count; p += r.count; continue; }
    let c = spans[spans.length - 1];
    if (c === undefined || c.o + c.dels !== o || c.p + c.ins !== p) {
      c = { o, p, dels: 0, ins: 0 };
      spans.push(c);
    }
    if (r.kind === DELETE) { c.dels += r.count; o += r.count; deleted += r.count; }
    else { c.ins += r.count; p += r.count; inserted += r.count; }
  }

  // The hunks: spans at most 2 * CONTEXT kept lines apart share one.
  const hunks = [];
  for (const c of spans) {
    const h = hunks[hunks.length - 1];
    const prev = h !== undefined ? h[h.length - 1] : undefined;
    if (prev !== undefined && c.o - (prev.o + prev.dels) <= 2 * CONTEXT) h.push(c);
    else hunks.push([c]);
  }
  const out = [`${FORMAT} old=${n} new=${m} hunks=${hunks.length} deleted=${deleted} inserted=${inserted}\n`];
  const written = (op, line) => line.endsWith('\n') ? `${op}${line}` : `${op}${line}\n%\n`;
  for (const h of hunks) {
    const first = h[0];
    const last = h[h.length - 1];
    const oldStart = Math.max(0, first.o - CONTEXT);
    const newStart = first.p - (first.o - oldStart);
    const after = Math.min(CONTEXT, n - (last.o + last.dels));
    const oldEnd = last.o + last.dels + after;
    const newEnd = last.p + last.ins + after;
    out.push(`@ ${oldStart + 1} ${oldEnd - oldStart} ${newStart + 1} ${newEnd - newStart}\n`);
    let at = oldStart;
    for (const c of h) {
      for (; at < c.o; at++) out.push(written(KEEP, lineAt(a, at)));
      for (let i = 0; i < c.dels; i++) out.push(written(DELETE, lineAt(a, c.o + i)));
      for (let i = 0; i < c.ins; i++) out.push(written(INSERT, lineAt(b, c.p + i)));
      at = c.o + c.dels;
    }
    for (; at < oldEnd; at++) out.push(written(KEEP, lineAt(a, at)));
  }
  return out.join('');
}
