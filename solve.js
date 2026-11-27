// makefun-diff 1.0.0's rule, re-implemented for speed. run(input) returns the
// same patch string for every input — byte for byte the house baseline's — but
// computes it much faster:
//
//  1. Lines are interned to integers once per case (a Map from line text to
//     its id), so every equality test in the search is a === on small ints
//     instead of a code-unit scan of a long string.
//  2. The search keeps jsdiff's exact structure (positions are oldPos, the
//     last old line consumed, -1 for none; candidates that would step past an
//     end are no candidate; the candidate further into the old text wins and
//     the deletion wins ties) but replaces the per-step { oldPos,
//     lastComponent } object allocation — roughly D²/2 objects on a hard case
//     — with flat Int32Arrays: the frontier is two rows (oldPos, node) and
//     every path component is one row (kind, count, prev) in growable
//     Int32Arrays. The edit script is read off the same chain the objects
//     would have formed.
//
// The patch assembly mirrors the house rule directly (context 3, runs of
// changes merged when ≤ 6 kept lines apart, deletions before insertions, "%"
// after a final line with no newline).
import { deflateSync } from 'node:zlib';
void deflateSync;

const FORMAT = 'makefun-diff/1';
const CONTEXT = 3;
const KEEP = 0;
const DELETE = 1;
const INSERT = 2;

/** A text's lines, each with its "\n" (the last one without, when the text does not end in one). */
export function tokenize(text) {
  const parts = text.split('\n');
  const lines = [];
  const last = parts.length - 1;
  for (let i = 0; i < last; i++) lines.push(parts[i] + '\n');
  if (parts[last] !== '') lines.push(parts[last]);
  return lines;
}

/** Growable Int32Array of `width`-value rows, appended one row at a time. */
class Rows {
  constructor(width) {
    this.width = width;
    this.buf = new Int32Array(1 << 16);
    this.count = 0;
  }
  /** Returns the row's index; values set via this.buf[row * width + i]. */
  push() {
    const need = (this.count + 1) * this.width;
    if (need > this.buf.length) {
      const grown = new Int32Array(this.buf.length * 2);
      grown.set(this.buf);
      this.buf = grown;
    }
    return this.count++;
  }
}

/**
 * The runs of the edit script of a into b, where both are Int32Arrays of
 * interned line ids: [{ kind, count }], in order — exactly jsdiff's
 * editRuns on the same tokens, tie-breaks included.
 */
function editRuns(a, b) {
  const oldLen = a.length;
  const newLen = b.length;
  const runsOf = (nodes, node) => {
    const runs = [];
    while (node >= 0) {
      const at = node * 3;
      if (nodes.buf[at] >= 0) runs.push({ kind: nodes.buf[at], count: nodes.buf[at + 1] });
      node = nodes.buf[at + 2];
    }
    return runs.reverse();
  };
  const maxEdit = oldLen + newLen;
  const offset = maxEdit + 1;
  // The frontier: oldPos and node per diagonal; -1 in nodeRow = undefined.
  const oldPosRow = new Int32Array(2 * maxEdit + 3);
  const nodeRow = new Int32Array(2 * maxEdit + 3).fill(-1);
  const nodes = new Rows(3);
  const diag = offset;
  // d = 0: the seed path on diagonal 0, then its diagonal keeps (extractCommon).
  {
    const node = nodes.push();
    nodes.buf[node * 3] = -1; // no component yet
    nodes.buf[node * 3 + 2] = -1; // no previous (defaults to 0 = itself!)
    let oldPos = -1;
    let newPos = oldPos;
    let common = 0;
    while (newPos + 1 < newLen && oldPos + 1 < oldLen && a[oldPos + 1] === b[newPos + 1]) {
      newPos++; oldPos++; common++;
    }
    let last = node;
    if (common > 0) {
      const keep = nodes.push();
      nodes.buf[keep * 3] = KEEP;
      nodes.buf[keep * 3 + 1] = common;
      nodes.buf[keep * 3 + 2] = node === last ? -1 : -1; // seed has no component
      last = keep;
    }
    oldPosRow[diag] = oldPos;
    nodeRow[diag] = last;
    if (oldPos + 1 >= oldLen && newPos + 1 >= newLen) return runsOf(nodes, last);
  }
  for (let d = 1; d <= maxEdit; d++) {
    for (let k = -d; k <= d; k += 2) {
      const removeDiag = diag + k - 1;
      const addDiag = diag + k + 1;
      // Nothing else reads diagonal k - 1 at this d (k - 2 read it as its insertion's path already).
      const removeNode = nodeRow[removeDiag];
      nodeRow[removeDiag] = -1;
      const canRemove = removeNode >= 0 && oldPosRow[removeDiag] + 1 < oldLen;
      const canAdd = nodeRow[addDiag] >= 0 && oldPosRow[addDiag] - k < newLen;
      if (!canRemove && !canAdd) {
        nodeRow[diag + k] = -1;
        continue;
      }
      // make.fun's tie-break: the candidate further into the old text, and the deletion when both reach one point.
      const byDeletion = canRemove ? oldPosRow[removeDiag] + 1 : -2;
      const byInsertion = canAdd ? oldPosRow[addDiag] : -2;
      let oldPos;
      let prev;
      if (byDeletion >= byInsertion) {
        oldPos = oldPosRow[removeDiag] + 1;
        prev = removeNode;
        var kind = DELETE;
      } else {
        oldPos = oldPosRow[addDiag];
        prev = nodeRow[addDiag];
        kind = INSERT;
      }
      // extractCommon along diagonal k
      let newPos = oldPos - k;
      let common = 0;
      while (newPos + 1 < newLen && oldPos + 1 < oldLen && a[oldPos + 1] === b[newPos + 1]) {
        newPos++; oldPos++; common++;
      }
      // One component per path — jsdiff never mutates shared nodes (other frontier
      // paths chain through them), so every move pushes a fresh node.
      let node;
      {
        node = nodes.push();
        nodes.buf[node * 3] = kind;
        nodes.buf[node * 3 + 1] = 1;
        nodes.buf[node * 3 + 2] = prev;
      }
      if (common > 0) {
        const keep = nodes.push();
        nodes.buf[keep * 3] = KEEP;
        nodes.buf[keep * 3 + 1] = common;
        nodes.buf[keep * 3 + 2] = node;
        node = keep;
      }
      oldPosRow[diag + k] = oldPos;
      nodeRow[diag + k] = node;
      if (oldPos + 1 >= oldLen && newPos + 1 >= newLen) return runsOf(nodes, node);
    }
  }
  throw new Error('makefun-diff: the search ended without reaching both ends');
}

/** make.fun's own patch of input.old into input.new (the header's rule). */
export function run(input) {
  if (input === null || typeof input !== 'object' || typeof input.old !== 'string' || typeof input.new !== 'string') {
    throw new TypeError('makefun-diff: the input is { old, new }, two strings');
  }
  const aLines = tokenize(input.old);
  const bLines = tokenize(input.new);
  // Intern both texts' lines to ids: identical text ⇒ identical id, so the
  // search's comparisons are `===` on ints.
  const ids = new Map();
  const intern = (lines) => {
    const out = new Int32Array(lines.length);
    for (let i = 0; i < lines.length; i++) {
      let id = ids.get(lines[i]);
      if (id === undefined) { id = ids.size; ids.set(lines[i], id); }
      out[i] = id;
    }
    return out;
  };
  const a = intern(aLines);
  const b = intern(bLines);
  const n = a.length;
  const m = b.length;
  let prefix = 0;
  while (prefix < n && prefix < m && a[prefix] === b[prefix]) prefix++;
  let suffix = 0;
  while (suffix < n - prefix && suffix < m - prefix && a[n - 1 - suffix] === b[m - 1 - suffix]) suffix++;
  const midA = a.subarray(prefix, n - suffix);
  const midB = b.subarray(prefix, m - suffix);
  const runs = [];
  if (prefix > 0) runs.push({ kind: KEEP, count: prefix });
  runs.push(...editRuns(midA, midB));
  if (suffix > 0) runs.push({ kind: KEEP, count: suffix });

  // The change runs: each a stretch of deletions and insertions between two kept lines.
  const changes = [];
  let o = 0, p = 0, deleted = 0, inserted = 0;
  for (const r of runs) {
    if (r.kind === KEEP) { o += r.count; p += r.count; continue; }
    let c = changes[changes.length - 1];
    if (c === undefined || c.o + c.dels !== o || c.p + c.ins !== p) {
      c = { o, p, dels: 0, ins: 0 };
      changes.push(c);
    }
    if (r.kind === DELETE) { c.dels += r.count; o += r.count; deleted += r.count; }
    else { c.ins += r.count; p += r.count; inserted += r.count; }
  }

  // The hunks: change runs at most 2 * CONTEXT kept lines apart share one.
  const hunks = [];
  for (const c of changes) {
    const h = hunks[hunks.length - 1];
    const prev = h !== undefined ? h[h.length - 1] : undefined;
    if (prev !== undefined && c.o - (prev.o + prev.dels) <= 2 * CONTEXT) h.push(c);
    else hunks.push([c]);
  }
  const out = [`${FORMAT} old=${n} new=${m} hunks=${hunks.length} deleted=${deleted} inserted=${inserted}\n`];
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
      for (; at < c.o; at++) out.push(written(KEEP, aLines[at]));
      for (let i = 0; i < c.dels; i++) out.push(written(DELETE, aLines[c.o + i]));
      for (let i = 0; i < c.ins; i++) out.push(written(INSERT, bLines[c.p + i]));
      at = c.o + c.dels;
    }
    for (; at < oldEnd; at++) out.push(written(KEEP, aLines[at]));
  }
  return out.join('');
}

/** A line as the patch writes it: op, the line, and "%" on its own when it had no newline. */
const OPS = ['=', '-', '+'];
function written(op, line) {
  const s = line.endsWith('\n') ? `${OPS[op]}${line}` : `${OPS[op]}${line}\n%\n`;
  return s;
}
