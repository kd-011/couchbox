// How Categories decides two answers are "the same", and what counts as a
// valid or alliterative answer. Forgiving of case, spacing, plurals and close
// spellings, but never so loose that two different things cancel out.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { norm, same, groupAnswers, startsWithLetter, alliterates, AWKWARD } from './match.js';

test('case, spacing and punctuation never make a difference', () => {
  assert.ok(same('Banana', 'banana'));
  assert.ok(same('BANANA', ' banana  '));
  assert.ok(same('ice cream', 'Ice   Cream'));
  assert.ok(same('ice cream', 'icecream'));
  assert.ok(same('ice-cream', 'ice cream'));
  assert.ok(same("Bob's Burgers", 'bobs burgers'));
  assert.ok(same('Béchamel', 'bechamel'));
  assert.equal(norm('  Hello,   World! '), 'hello world');
});

test('a leading the, a or an does not count', () => {
  assert.ok(same('The Beatles', 'Beatles'));
  assert.ok(same('a bicycle', 'Bicycle'));
  assert.ok(same('An Bear', 'bear'));
});

test('plurals match their singular', () => {
  assert.ok(same('dog', 'dogs'));
  assert.ok(same('berry', 'berries'));
  assert.ok(same('box', 'boxes'));
  assert.ok(same('bus', 'buses'));
  assert.ok(same('glass', 'glasses'));
  assert.ok(same('horse', 'horses'));
  assert.ok(same('beach ball', 'beach balls'));
  assert.ok(same('baked bean', 'baked beans'));
  assert.ok(same('butterflies', 'butterfly'));
});

test('close spellings match, from a typo up', () => {
  assert.ok(same('banana', 'bananna'));
  assert.ok(same('broccoli', 'brocoli'));
  assert.ok(same('bicycle', 'bicylce'), 'a swapped pair of letters is one slip');
  assert.ok(same('basketball', 'baskitball'));
  assert.ok(same('bartholomew', 'bartholomeu'));
});

test('but different things stay different', () => {
  assert.ok(!same('bat', 'cat'));
  assert.ok(!same('bear', 'beer'));
  assert.ok(!same('bake', 'baker'));
  assert.ok(!same('horse', 'house'), 'short words are not fuzzy');
  assert.ok(!same('ball', 'bell'));
  assert.ok(!same('bread', 'bead'));
  assert.ok(!same('bat', 'bats and balls'));
  assert.ok(!same('big bear', 'big boar'));
  assert.ok(!same('', 'banana'));
  assert.ok(!same('', ''), 'two blanks never cancel');
});

test('groups: matching answers share a group, the rest stand alone', () => {
  const g = groupAnswers([
    { id: 'a', text: 'Banana' },
    { id: 'b', text: 'bananas' },
    { id: 'c', text: 'Bear' },
    { id: 'd', text: 'BANANNA' },
    { id: 'e', text: 'Bus' },
  ]);
  const sets = g.map((x) => [...x].sort().join('')).sort();
  assert.deepEqual(sets, ['abd', 'c', 'e']);
});

test('an answer must start with the letter, an article skipped or not', () => {
  assert.ok(startsWithLetter('Banana', 'B'));
  assert.ok(startsWithLetter('banana', 'B'));
  assert.ok(startsWithLetter('  Big Bird', 'B'));
  assert.ok(startsWithLetter('The Beatles', 'B'), 'article skipped');
  assert.ok(startsWithLetter('The Beatles', 'T'), 'or taken as typed');
  assert.ok(!startsWithLetter('Apple', 'B'));
  assert.ok(!startsWithLetter('', 'B'));
  assert.ok(!startsWithLetter('!!', 'B'));
  assert.ok(startsWithLetter('Élan', 'E'));
});

test('alliteration: two or more real words, every one starting with the letter', () => {
  assert.ok(alliterates('Big Bird', 'B'));
  assert.ok(alliterates('bouncy beach ball', 'B'));
  assert.ok(alliterates('Bread and Butter', 'B'), 'little words do not break it');
  assert.ok(alliterates('Best of the Bunch', 'B'));
  assert.ok(!alliterates('Banana', 'B'), 'one word is not alliteration');
  assert.ok(!alliterates('Big Red', 'B'));
  assert.ok(!alliterates('Big Bird', 'C'));
  assert.ok(!alliterates('the and of', 'T'), 'only little words');
  assert.ok(!alliterates('', 'B'));
});

test('awkward letters are Q U V X Y Z', () => {
  assert.equal([...AWKWARD].sort().join(''), 'QUVXYZ');
});
