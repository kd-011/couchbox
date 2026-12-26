// Answer filter. HARD_BLOCKED (slurs, wishing harm) is refused in every game;
// SOFT_BLOCKED (ordinary swearing) only when the host turns the profanity
// filter on. Whole words and simple plurals, so "class" never trips "ass".
export const HARD_BLOCKED = [
  'nigger', 'nigga', 'chink', 'spic', 'kike', 'wetback', 'faggot', 'fag', 'tranny', 'retard',
  'kill yourself', 'kys',
];

export const SOFT_BLOCKED = [
  'cunt', 'whore', 'slut', 'rapist', 'pedo', 'paedo', 'molest',
  'fuck', 'fucking', 'motherfucker', 'shit', 'shitty', 'bullshit', 'bitch', 'bastard', 'dick', 'pussy', 'asshole', 'arse', 'piss', 'twat', 'wanker',
];

const compile = (words) => words.map((w) => new RegExp(`\\b${w}s?\\b`, 'i'));
const HARD = compile(HARD_BLOCKED);
const SOFT = compile(SOFT_BLOCKED);

// 'ok' | 'hard' | 'soft': which list the text trips first.
export function screen(text) {
  const t = String(text || '').toLowerCase().replace(/[^a-z0-9' ]+/g, ' ');
  if (HARD.some((re) => re.test(t))) return 'hard';
  if (SOFT.some((re) => re.test(t))) return 'soft';
  return 'ok';
}
