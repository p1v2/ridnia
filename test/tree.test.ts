import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AmbiguousError, drawTree, Tree } from '../dist/index.js';

const start = () => {
  const t = Tree.empty();
  t.add({ name: 'Тарас Коваль', relation: 'self', sex: 'm', born: '1990' });
  return t;
};
/** Names instead of ids, to keep the tests readable. */
const names = (t: Tree, ids: string[]) => ids.map((id) => t.name(id));
const parents = (t: Tree, who: string) => names(t, t.parents(t.resolve(who)));
const choices = (t: Tree, e: unknown) => (e as AmbiguousError).choices.map((c) => `${t.name(c.of)}: ${c.relation}`);
const thrown = (run: () => unknown): Error => {
  try {
    run();
  } catch (e) {
    return e as Error;
  }
  throw new Error('Expected an error');
};

test('a grandfather creates the missing parent, who is named later', () => {
  const t = start();
  const c = t.add({ name: 'Микола Коваль', relation: 'paternal grandfather' });
  assert.deepEqual(names(t, c.placeholders), ['(unnamed father of Тарас Коваль)']);
  assert.deepEqual(parents(t, 'me'), ['(unnamed father of Тарас Коваль)']);
  t.add({ name: 'Петро Коваль', relation: 'father', born: '1958' });
  assert.deepEqual(parents(t, 'me'), ['Петро Коваль']);
  assert.deepEqual(parents(t, 'Петро'), ['Микола Коваль']);
  assert.equal(t.size, 3);
});

test('an unclear side is asked about, and every offered choice works as is', () => {
  const t = start();
  const e = thrown(() => t.add({ name: 'Микола', relation: 'grandfather' })) as AmbiguousError;
  assert.ok(e instanceof AmbiguousError);
  assert.deepEqual(choices(t, e), ['Тарас Коваль: father.father', 'Тарас Коваль: mother.father']);
  for (const { of, relation } of e.choices) {
    const copy = Tree.parse(t.toString());
    copy.add({ name: 'Микола', relation, of });
    assert.equal(copy.relationship('Микола', 'me')?.name, 'grandfather');
  }
  assert.equal(t.size, 1, 'nothing was added while asking');
});

test('the second grandfather needs no question, the third is refused', () => {
  const t = start();
  t.add({ name: 'Микола', relation: 'father.father' });
  t.add({ name: 'Степан', relation: 'grandfather' });
  assert.equal(t.relationship('Степан', 'me')?.path, 'mother.father');
  assert.match(thrown(() => t.add({ name: 'Іван', relation: 'grandfather' })).message, /already has everyone/);
});

test('siblings are siblings before any parent is known, and get parents together', () => {
  const t = start();
  const c = t.add({ name: 'Олег Коваль', relation: 'brother' });
  assert.deepEqual(c.placeholders, []);
  assert.equal(t.relationship('Олег', 'me')?.name, 'brother');
  const mother = t.add({ name: 'Марія', relation: 'mother' });
  assert.deepEqual(parents(t, 'Олег'), ['Марія']);
  assert.match(mother.notes.join(), /also a parent of Олег Коваль/);
});

test('a half-sibling keeps only the shared parent', () => {
  const t = start();
  t.add({ name: 'Марія', relation: 'mother' });
  t.add({ name: 'Петро', relation: 'father' });
  t.add({ name: 'Олег', relation: 'brother' });
  t.unlink('Олег', 'Петро');
  assert.deepEqual(parents(t, 'Олег'), ['Марія']);
  assert.deepEqual(parents(t, 'me'), ['Петро', 'Марія']);
  assert.equal(t.relationship('Олег', 'me')?.name, 'brother');
});

test('a cousin goes through the only uncle, and asks when there are two', () => {
  const t = start();
  t.add({ name: 'Андрій', relation: 'paternal uncle' });
  t.add({ name: 'Юрко', relation: 'father.brother.son' });
  assert.equal(t.relationship('Юрко', 'me')?.name, 'first cousin');
  assert.equal(t.relationship('Юрко', 'me')?.path, 'father.brother.son');
  t.add({ name: 'Богдан', relation: 'paternal uncle' });
  assert.deepEqual(choices(t, thrown(() => t.add({ name: 'Ніна', relation: 'father.brother.daughter' }))), ['Андрій: daughter', 'Богдан: daughter']);
});

test('a namesake is only added on purpose', () => {
  const t = start();
  assert.match(thrown(() => t.add({ name: 'тарас  коваль', relation: 'son' })).message, /already in the tree/);
  const son = t.add({ name: 'Тарас Коваль', relation: 'son', allowSameName: true }).person;
  assert.notEqual(son, t.me);
  assert.match(thrown(() => t.resolve('Тарас')).message, /fits 2 people/);
});

test('a wife fills the place of the unnamed mother of the children', () => {
  const t = start();
  t.add({ name: 'Микола', relation: 'mother.father' });
  t.add({ name: 'Петро', relation: 'father' });
  t.add({ name: 'Олена', relation: 'wife', of: 'Петро' });
  assert.deepEqual(parents(t, 'me'), ['Петро', 'Олена']);
  assert.deepEqual(parents(t, 'Олена'), ['Микола']);
});

test('gaps are pointed out and not guessed', () => {
  const t = start();
  t.add({ name: 'Соломія', relation: 'daughter' });
  const wife = t.add({ name: 'Марта', relation: 'wife' });
  assert.match(wife.notes.join(), /Соломія.*only one recorded parent/);
  const son = t.add({ name: 'Лев', relation: 'son' });
  assert.match(son.notes.join(), /other may be Марта/);
  t.add({ name: 'Ада', relation: 'daughter', coParent: 'Марта' });
  assert.deepEqual(parents(t, 'Ада'), ['Тарас Коваль', 'Марта']);
  t.link({ person: 'Марта', relation: 'mother', of: 'Лев' });
  assert.deepEqual(parents(t, 'Лев'), ['Тарас Коваль', 'Марта']);
  assert.deepEqual(parents(t, 'Соломія'), ['Тарас Коваль'], 'only the child that was named');
});

test('linking takes over a placeholder with its relatives', () => {
  const t = start();
  t.add({ name: 'Микола', relation: 'father.father' });
  t.add({ name: 'Петро', sex: 'm' });
  t.link({ person: 'Петро', relation: 'father' });
  assert.deepEqual(parents(t, 'me'), ['Петро']);
  assert.deepEqual(parents(t, 'Петро'), ['Микола']);
  assert.equal(t.size, 3);
});

test('sex that does not fit the relation is refused', () => {
  const t = start();
  t.add({ name: 'Олена', relation: 'mother' });
  assert.match(thrown(() => t.link({ person: 'Олена', relation: 'father', of: 'me' })).message, /female/);
  assert.match(thrown(() => t.add({ name: 'Петро', sex: 'f', relation: 'father' })).message, /female/);
});

test('relationship names', () => {
  const t = start();
  t.add({ name: 'Прадід', relation: 'mother.father.father' });
  t.add({ name: 'Гнат', relation: 'brother', of: 'Прадід' });
  t.add({ name: 'Марта', relation: 'wife' });
  t.add({ name: 'Остап', relation: 'тесть' });
  assert.equal(t.relationship('Прадід', 'me')?.name, 'great-grandfather');
  assert.equal(t.relationship('me', 'Прадід')?.name, 'great-grandson');
  assert.equal(t.relationship('Гнат', 'me')?.name, 'great-great-uncle');
  assert.equal(t.relationship('Гнат', 'me')?.path, 'mother.father.father.brother');
  assert.equal(t.relationship('me', 'me')?.path, 'self');
  assert.equal(t.relationship('Остап', 'me')?.path, 'wife.father');
  t.add({ name: 'Чужий' });
  assert.equal(t.relationship('Чужий', 'me'), undefined);
});

test('names: surname, maiden name and lookup by either', () => {
  const t = start();
  t.add({ name: 'Ганна Коваль', maiden: 'Шевченко', relation: 'mother' });
  const hanna = t.get(t.resolve('Ганна Шевченко'));
  assert.deepEqual([hanna.name, hanna.maiden], ['Ганна Коваль', 'Шевченко']);
  assert.match(t.toString(), /1 NAME Ганна \/Шевченко\/\n1 NAME Ганна \/Коваль\/\n2 TYPE married/);
  t.update('Ганна', { name: 'Ганна Бойко' });
  assert.deepEqual([t.get(hanna.id).name, t.get(hanna.id).maiden], ['Ганна Бойко', 'Шевченко']);
  t.update('Ганна', { maiden: '' });
  assert.deepEqual([t.get(hanna.id).name, t.get(hanna.id).maiden], ['Ганна Бойко', undefined]);

  t.add({ name: 'Параска', maiden: 'Лис', relation: 'mother.mother' });
  assert.equal(t.get(t.resolve('Параска')).maiden, 'Лис');
  t.add({ name: 'Людвіг /ван Бетховен/', relation: 'father' });
  assert.match(t.toString(), /1 NAME Людвіг \/ван Бетховен\//);
  t.add({ name: 'Степан Петрович //', relation: 'father.father' });
  assert.match(t.toString(), /1 NAME Степан Петрович\n/);
});

test('notes are added, edited and deleted one by one', () => {
  const t = start();
  t.update('me', { note: 'перша' });
  t.update('me', { note: `друга @ ${'довгий рядок '.repeat(40)}\n\nкінець` });
  t.update('me', { editNote: { number: 1, text: 'виправлена' } });
  const { notes } = Tree.parse(t.toString()).get(t.me!);
  assert.deepEqual(notes, ['виправлена', `друга @ ${'довгий рядок '.repeat(40)}\n\nкінець`]);
  assert.ok(t.toString().split('\n').every((l) => [...l].length <= 255));
  t.update('me', { editNote: { number: 1, text: '' } });
  assert.equal(t.get(t.me!).notes.length, 1);
});

test('check finds impossible dates and broken links', () => {
  const t = Tree.parse(`0 HEAD
1 GEDC
2 VERS 5.5.1
0 @A@ INDI
1 NAME A
1 SEX M
1 BIRT
2 DATE 1950
1 DEAT
2 DATE 1940
1 FAMS @F@
0 @B@ INDI
1 NAME B
1 BIRT
2 DATE 1955
1 FAMC @F@
0 @C@ INDI
1 NAME C
1 BIRT
2 DATE BET 1900 AND 1905
1 DEAT
2 DATE BEF 1903
0 @F@ FAM
1 HUSB @A@
1 WIFE @GHOST@
1 CHIL @B@
0 TRLR
`);
  const found = t.check().map((p) => p.message).join('\n');
  assert.match(found, /A \[A\] died before being born/);
  assert.match(found, /younger than 12 when B/);
  assert.match(found, /"GHOST", which is not in the file/);
  assert.doesNotMatch(found, /C \[C\]/);
});

test('removing a person clears every link to them', () => {
  const t = start();
  t.add({ name: 'Марта', relation: 'wife' });
  t.add({ name: 'Ада', relation: 'daughter', coParent: 'Марта' });
  assert.deepEqual(names(t, t.remove('Марта').unlinked), ['Тарас Коваль', 'Ада']);
  assert.doesNotMatch(t.toString(), /WIFE/);
  assert.deepEqual(t.check(), []);
});

/** Well above what these take, far below what they took before. */
const quickly = <T>(run: () => T): T => {
  const start = performance.now();
  const result = run();
  assert.ok(performance.now() - start < 3000, `took ${Math.round(performance.now() - start)} ms`);
  return result;
};

test('a relation that can mean too many places is refused at once', () => {
  const t = Tree.empty();
  t.add({ name: 'Тарас', relation: 'self' });
  for (const relation of [`${'great-'.repeat(25)}grandfather`, `${'parent.'.repeat(29)}father`]) {
    assert.throws(() => quickly(() => t.add({ name: 'Давній', relation })), /more than 20 different places.*father\.mother\.father/);
  }
  for (const relation of [`${'great-'.repeat(40)}grandfather`, 'great-'.repeat(100_000), `${'father.'.repeat(31)}father`]) {
    assert.throws(() => quickly(() => t.add({ name: 'Давній', relation })), /too long/);
  }
  assert.equal(t.size, 1);
  assert.throws(() => t.add({ name: 'Давній', relation: 'great-great-grandfather' }), (e: { choices: unknown[] }) => e.choices.length === 8, 'a few choices are still listed');
  // A path that leaves no choice may be long.
  const { placeholders } = quickly(() => t.add({ name: 'Давній', relation: `${'father.'.repeat(29)}father` }));
  assert.equal(placeholders.length, 29);
});

test('the same place is offered once, however many ways lead to it', () => {
  const t = Tree.empty();
  t.add({ name: 'Тарас', relation: 'self' });
  for (const name of ['Петро', 'Марія', 'Ганна', 'Степан', 'Ольга', 'Іван']) t.add({ name, relation: 'sibling' });
  const e = (() => {
    try {
      return quickly(() => t.add({ name: 'Дитина', relation: `${'sibling.'.repeat(28)}child` }));
    } catch (error) {
      return error as { choices: { of: string }[] };
    }
  })() as { choices: { of: string }[] };
  assert.equal(new Set(e.choices.map((c) => c.of)).size, e.choices.length);
  assert.equal(e.choices.length, 7);
  // Linking somebody who is on the way is not offered as their own relative.
  quickly(() => assert.throws(() => t.link({ person: 'Петро', relation: `${'sibling.'.repeat(3)}${'parent.'.repeat(25)}father` })));
});

test('a tree in which relatives married each other is drawn once and not over and over', () => {
  const generations = 40;
  let text = '0 HEAD\n';
  for (let i = 0; i < generations; i++) {
    for (const [who, sex] of [['A', 'M'], ['B', 'F']]) text += `0 @${who}${i}@ INDI\n1 NAME ${who}${i}\n1 SEX ${sex}\n${i < generations - 1 ? `1 FAMC @F${i + 1}@\n` : ''}`;
    text += `0 @F${i}@ FAM\n1 HUSB @A${i}@\n1 WIFE @B${i}@\n${i > 0 ? `1 CHIL @A${i - 1}@\n1 CHIL @B${i - 1}@\n` : ''}`;
  }
  const t = Tree.parse(`${text}0 TRLR\n`);
  const up = quickly(() => drawTree(t, 'A0', 'ancestors', 50)).split('\n');
  assert.equal(up.length, 4 * generations - 5, 'the parents of everyone are drawn once');
  assert.equal(up.filter((l) => l.includes('(see above)')).length, 2 * (generations - 3));
  quickly(() => drawTree(t, `A${generations - 1}`, 'descendants', 50));
});

test('somebody who was cut off further down is drawn in full closer to the root', () => {
  // X is the mother, and also the father's grandmother.
  const t = Tree.parse('0 HEAD\n0 @R@ INDI\n1 NAME R\n1 FAMC @F1@\n0 @P@ INDI\n1 NAME P\n1 SEX M\n1 FAMC @F2@\n0 @Q@ INDI\n1 NAME Q\n1 SEX M\n1 FAMC @F3@\n0 @X@ INDI\n1 NAME X\n1 SEX F\n1 FAMC @F4@\n0 @Y@ INDI\n1 NAME Y\n0 @F1@ FAM\n1 HUSB @P@\n1 WIFE @X@\n1 CHIL @R@\n0 @F2@ FAM\n1 HUSB @Q@\n1 CHIL @P@\n0 @F3@ FAM\n1 WIFE @X@\n1 CHIL @Q@\n0 @F4@ FAM\n1 HUSB @Y@\n1 CHIL @X@\n0 TRLR\n');
  assert.equal(drawTree(t, 'R', 'ancestors', 3).split('\n').filter((l) => /: Y /.test(l)).length, 1);
  assert.equal(drawTree(t, 'R', 'ancestors', 10).split('\n').filter((l) => /: Y /.test(l)).length, 2);
});

test('long runs of spaces are no trouble', () => {
  const t = Tree.empty();
  t.add({ name: 'Давній', born: '1850' });
  quickly(() => t.addSource('Давній', 'birth', { title: 'Книга', page: `а${' '.repeat(200_000)}б`, quote: `а${' '.repeat(50_000)}\n\n б` }));
  assert.match(quickly(() => t.get('I1').facts[0]!), /^birth source: Книга/);
  const years = Tree.parse(`0 HEAD\n0 @I1@ INDI\n1 NAME X\n1 BIRT\n2 DATE (${'1850 '.repeat(200_000)})\n0 TRLR\n`);
  quickly(() => years.check());
});
