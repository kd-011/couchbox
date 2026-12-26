// How Categories reads an answer: what counts as the same answer, whether it
// starts with the letter, whether it alliterates. Pure text, no dictionary:
// the rules are forgiving of case, spacing, plurals and small slips, and
// strict enough that "bear" and "beer" stay two different answers.

export const AWKWARD = 'QUVXYZ';

const ARTICLES = new Set(['the', 'a', 'an']);
const LITTLE = new Set(['the', 'a', 'an', 'of', 'and', 'in', 'on', 'for', 'to', 'at', 'or']);

// Lower case, no accents, no punctuation, single spaces. Apostrophes vanish
// ("Bob's" is "bobs"); every other symbol is a gap.
export function norm(text) {
  return String(text ?? '')
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/['’]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

// The words of an answer, a leading "the", "a" or "an" dropped.
function wordsOf(text) {
  const w = norm(text).split(' ').filter(Boolean);
  return w.length > 1 && ARTICLES.has(w[0]) ? w.slice(1) : w;
}

// The singular forms a word might be: "berries" is berry, "boxes" is box,
// "horses" is horse. Two words match when they share a form.
function forms(word) {
  const out = new Set([word]);
  if (word.length > 3) {
    if (word.endsWith('ies')) out.add(`${word.slice(0, -3)}y`);
    if (word.endsWith('es')) out.add(word.slice(0, -2));
    if (word.endsWith('s') && !word.endsWith('ss')) out.add(word.slice(0, -1));
  }
  return [...out];
}

// Edits between two words, a swapped pair of letters counting as one.
function distance(a, b, max) {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev2 = null;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
      if (prev2 && i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) cur[j] = Math.min(cur[j], prev2[j - 2] + 1);
    }
    prev2 = prev;
    prev = cur;
  }
  return prev[b.length];
}

// One slip is forgiven from six letters, two from ten. Shorter words must be
// exact: one letter is the whole difference between a bat and a cat.
function slip(a, b) {
  const short = Math.min(a.length, b.length);
  if (short < 6) return false;
  return distance(a, b, 2) <= (short >= 10 ? 2 : 1);
}

function wordSame(a, b) {
  const fa = forms(a);
  const fb = forms(b);
  if (fa.some((x) => fb.includes(x))) return true;
  return fa.some((x) => fb.some((y) => slip(x, y)));
}

// Every way the answer can read once its last word is made singular, joined
// with no spaces, so "ice creams" meets "icecream".
function compacts(words) {
  const last = words[words.length - 1];
  const head = words.slice(0, -1).join('');
  return forms(last).map((f) => head + f);
}

export function same(a, b) {
  const wa = wordsOf(a);
  const wb = wordsOf(b);
  if (!wa.length || !wb.length) return false;
  if (wa.length === wb.length && wa.every((w, i) => wordSame(w, wb[i]))) return true;
  const cb = compacts(wb);
  return compacts(wa).some((x) => cb.includes(x));
}

// Groups of ids whose answers match, singletons included. [{ id, text }] in,
// [[id, ...]] out. Matching chains: if A matches B and B matches C, all three
// are one group.
export function groupAnswers(items) {
  const parent = items.map((_, i) => i);
  const find = (i) => { while (parent[i] !== i) { parent[i] = parent[parent[i]]; i = parent[i]; } return i; };
  for (let i = 0; i < items.length; i++) {
    for (let j = i + 1; j < items.length; j++) if (same(items[i].text, items[j].text)) parent[find(j)] = find(i);
  }
  const groups = new Map();
  items.forEach((it, i) => {
    const r = find(i);
    if (!groups.has(r)) groups.set(r, []);
    groups.get(r).push(it.id);
  });
  return [...groups.values()];
}

// The first real word starts with the letter, or the one after a leading
// article does ("The Beatles" is good for T and for B).
export function startsWithLetter(text, letter) {
  const w = norm(text).split(' ').filter(Boolean);
  if (!w.length) return false;
  const l = String(letter).toLowerCase();
  if (w[0][0] === l) return true;
  return w.length > 1 && ARTICLES.has(w[0]) && w[1][0] === l;
}

// Two or more real words, every one of them starting with the letter. Little
// words (the, of, and) can sit between them without breaking it.
export function alliterates(text, letter) {
  const l = String(letter).toLowerCase();
  const w = norm(text).split(' ').filter((x) => x && !LITTLE.has(x));
  return w.length >= 2 && w.every((x) => x[0] === l);
}

// A real answer: starts with the letter and is more than a single character.
export function isValid(text, letter) {
  return startsWithLetter(text, letter) && norm(text).replace(/ /g, '').length >= 2;
}
