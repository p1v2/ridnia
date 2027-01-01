import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { drawTree, Family, personView, Tree, type LivingRule } from '../dist/index.js';

const year = new Date().getFullYear();
const family = () => {
  const t = Tree.empty();
  t.add({ name: 'Тарас Коваль', relation: 'self', sex: 'm', born: String(year - 36) });
  t.add({ name: 'Петро Коваль', relation: 'father', born: `${year - 60}-03-14`, birthplace: 'Полтава', note: 'телефон 555' });
  t.add({ name: 'Олена Коваль', maiden: 'Бойко', relation: 'mother' });
  t.add({ name: 'Микола Коваль', relation: 'father.father', born: String(year - 90), died: String(year - 10), birthplace: 'Лубни' });
  t.add({ name: 'Гнат Коваль', relation: 'father.father.father' });
  t.add({ name: 'Юхим Коваль', relation: 'father.father.father.father' });
  return t;
};
const PRIVATE = [String(year - 36), `${year - 60}`, 'Полтава', '555', 'Бойко'];
const everything = (t: Tree) => JSON.stringify([t.ids().map((id) => personView(t, id)), t.ids().flatMap((id) => [drawTree(t, id), drawTree(t, id, 'descendants')]), t.check(), t.ids().map((id) => t.relationship(id, 'me'))]);

test('who may be alive', () => {
  const t = family();
  const living = t.ids().filter((id) => t.isLiving(id)).map((id) => t.get(id).name);
  // Hnat has no dates: a father of somebody born 90 years ago is at least 110 himself.
  assert.deepEqual(living, ['Тарас Коваль', 'Петро Коваль', 'Олена Коваль', 'Гнат Коваль']);
  t.update('Гнат', { died: 'unknown' });
  assert.ok(!t.isLiving(t.resolve('Гнат')));
  t.add({ name: 'Хтось' });
  assert.ok(t.isLiving(t.resolve('Хтось')), 'in doubt a person counts as living');
});

test('a widow, a child and a sibling of old people are judged by them', () => {
  const t = Tree.empty();
  t.add({ name: 'Іван', born: '1820' });
  t.add({ name: 'Марія', relation: 'wife', of: 'Іван' });
  t.add({ name: 'Степан', relation: 'son', of: 'Іван' });
  assert.deepEqual(t.ids().filter((id) => t.isLiving(id)), []);
});

test('names only: details of the living are not told, only that they exist', () => {
  const t = family();
  t.living = 'names';
  const told = everything(t);
  for (const word of PRIVATE) assert.ok(!told.includes(word), word);
  assert.ok(told.includes('Лубни') && told.includes(String(year - 90)), 'the dead are shown in full');
  const petro = personView(t, 'Петро');
  assert.deepEqual([petro.name, petro.living, petro.hidden], ['Петро Коваль', true, ['born', 'birthplace', 'notes (1)']]);
  assert.deepEqual(t.find('Полтава'), [], 'a search does not give a hidden place away');
  assert.equal(t.find('Петро').length, 1);
});

test('hiding names too, while the names the user says still work', () => {
  const t = family();
  t.living = 'hide';
  const told = everything(t);
  for (const word of [...PRIVATE, 'Тарас', 'Петро', 'Олена']) assert.ok(!told.includes(word), word);
  assert.equal(personView(t, 'Петро').name, '(living father of the user)');
  assert.equal(t.name(t.me!), '(the user)');
  t.add({ name: 'Марта Лис', relation: 'wife' });
  assert.equal(t.name(t.resolve('Марта')), '(living wife of the user)');
  const twin = (() => {
    try {
      t.add({ name: 'Петро Коваль', relation: 'son' });
    } catch (e) {
      return (e as Error).message;
    }
  })();
  assert.match(twin!, /already in the tree: \(living father of the user\) \[I2\]\./);
});

test('nothing private slips out through marriages, mentions, warnings or undo', () => {
  const now = String(year - 20);
  const file = join(mkdtempSync(join(tmpdir(), 'ridnia-')), 'family.ged');
  const text = `0 HEAD\n1 _ROOT @I1@\n0 @I1@ INDI\n1 NAME Тарас /Коваль/\n1 SEX M\n1 BIRT\n2 DATE (десь ${now})\n1 OCCU шпигун\n1 FAMS @F1@\n0 @I2@ INDI\n1 NAME Марта /Лис/\n1 SEX F\n1 BIRT\n2 DATE навесні\n1 FAMS @F1@\n0 @I3@ INDI\n1 NAME Давній\n1 DEAT Y\n1 ASSO @I1@\n0 @F1@ FAM\n1 HUSB @I1@\n1 WIFE @I2@\n1 MARR\n2 DATE ${now}\n2 PLAC Ужгород\n0 TRLR\n`;
  for (const living of ['names', 'hide'] satisfies LivingRule[]) {
    writeFileSync(file, text);
    const f = new Family(file, { living });
    const told = [everything(f.read())];
    const { result, warnings } = f.change((t) => t.unlink('Тарас', 'Марта'));
    assert.deepEqual(result, ['marriage']);
    told.push(JSON.stringify(warnings));
    told.push(JSON.stringify(f.undo()));
    assert.equal(readFileSync(file, 'utf8'), text);
    for (const word of [now, 'шпигун', 'навесні', 'Ужгород', ...(living === 'hide' ? ['Тарас', 'Марта'] : [])]) assert.ok(!told.join().includes(word), `${living}: ${word}`);
  }
});

/** A living mother with everything that must not be told, and a dead grandfather. */
const SECRET = ['1962', 'Львів', '555', 'Бойко', 'Свідоцтво', 'ДРАЦС', 'AB-77'];
const withSecrets = (living: LivingRule) => {
  const file = join(mkdtempSync(join(tmpdir(), 'ridnia-')), 'family.ged');
  writeFileSync(file, `0 HEAD
1 _ROOT @I1@
0 @I1@ INDI
1 NAME Тарас /Коваль/
1 SEX M
1 FAMC @F1@
0 @I2@ INDI
1 NAME Олена /Бойко/
2 _MARNM Коваль
1 SEX F
1 BIRT
2 DATE 14 MAR 1962
2 PLAC Львів
2 SOUR @S1@
1 NOTE телефон 555
1 FAMS @F1@
1 FAMC @F2@
0 @I3@ INDI
1 NAME Гнат /Бойченко/
1 SEX M
1 DEAT Y
2 SOUR @S2@
1 FAMS @F2@
0 @F1@ FAM
1 WIFE @I2@
1 CHIL @I1@
0 @F2@ FAM
1 HUSB @I3@
1 CHIL @I2@
0 @S1@ SOUR
1 TITL Свідоцтво про народження
1 REPO @R1@
2 CALN AB-77
0 @S2@ SOUR
1 TITL Метрична книга
0 @R1@ REPO
1 NAME ДРАЦС
0 TRLR
`);
  return { ai: new Family(file, { living, mcp: true }), owner: new Family(file) };
};
const untold = (told: unknown, words = SECRET) => {
  const text = typeof told === 'string' ? told : JSON.stringify(told);
  for (const word of words) assert.ok(!text.includes(word), `${word} in ${text}`);
};
const message = (run: () => unknown) => {
  try {
    run();
  } catch (e) {
    return (e as Error).message;
  }
  return assert.fail('nothing was thrown');
};

for (const living of ['names', 'hide'] satisfies LivingRule[]) {
  test(`${living}: a change cannot bring out what was hidden before it, until the owner confirms`, () => {
    const attempts: [string, (t: Tree) => unknown][] = [
      ['died', (t) => t.update('I2', { died: 'unknown' })],
      ['born long ago', (t) => t.update('I2', { born: '1800' })],
      ['a child born long ago', (t) => t.add({ name: 'Давній', relation: 'son', of: 'I2', born: '1850' })],
      ['a husband born long ago', (t) => t.add({ name: 'Давній', relation: 'husband', of: 'I2', born: '1750' })],
      ['a place that looks like lines of a file', (t) => t.update('I2', { birthplace: '@#Dx\n1 DEAT Y\n0 @I77@ INDI\n1 NAME Хтось\n1 DEAT Y' })],
    ];
    for (const [how, attempt] of attempts) {
      const { ai, owner } = withSecrets(living);
      const { tree, warnings } = ai.change(attempt);
      const secrets = how.startsWith('a place') ? SECRET.filter((w) => w !== 'Львів') : SECRET;
      untold([everything(tree), everything(ai.read()), tree.sources(), warnings], secrets);
      if (living === 'hide') untold([everything(ai.read()), warnings], ['Олена']);
      if (how === 'died') {
        assert.match(warnings.join(), /stays hidden until the user runs "ridnia confirm I2"/);
        const seen = personView(ai.read(), 'I2');
        assert.deepEqual([seen.unconfirmed, seen.living, seen.name], [true, undefined, living === 'hide' ? '(unconfirmed mother of the user)' : 'Олена Коваль']);
        assert.deepEqual(owner.read().unconfirmed(), ['I2']);
        assert.equal(personView(owner.read(), 'I2').birthplace, 'Львів', 'the owner sees everything all along');
        owner.change((t) => t.confirm('I2'));
        assert.equal(personView(ai.read(), 'I2').birthplace, 'Львів');
        assert.doesNotMatch(readFileSync(owner.file, 'utf8'), /_RIDNIA_HELD/);
        assert.throws(() => owner.change((t) => t.confirm('I2')), /does not wait/);
      }
    }
  });
}

test('relatives with old dates do not bring out the notes of somebody without dates', () => {
  for (const [relation, born] of [['son', '1850'], ['husband', '1750'], ['mother', '1750']] as const) {
    const { ai, owner } = withSecrets('names');
    owner.change((t) => t.update('I2', { born: '' }));
    const { tree } = ai.change((t) => t.add({ name: 'Давній', relation, of: 'I2', born }));
    assert.ok(!tree.isLiving('I2'), relation);
    untold(everything(ai.read()), ['555', 'Львів']);
  }
});

test('somebody about whom nothing was hidden needs no confirmation', () => {
  const { ai } = withSecrets('names');
  ai.change((t) => t.add({ name: 'Степан', relation: 'brother', of: 'I3' }));
  ai.change((t) => t.add({ name: 'Юхим', relation: 'father', of: 'I3' }));
  const { tree, warnings } = ai.change((t) => t.update('Юхим', { born: '1890', died: '1950', note: 'коваль' }));
  assert.deepEqual([warnings, personView(tree, 'Юхим').notes], [[], ['коваль']]);
});

test('an unnamed living person does not give their notes to the dead one who takes their place', () => {
  const t = Tree.parse(`0 HEAD\n0 @I1@ INDI\n1 NAME Тарас\n1 FAMC @F1@\n0 @I2@ INDI\n1 SEX M\n1 NOTE телефон 555\n1 FAMS @F1@\n0 @I3@ INDI\n1 NAME Давній\n1 SEX M\n1 DEAT Y\n0 @F1@ FAM\n1 HUSB @I2@\n1 CHIL @I1@\n0 TRLR\n`);
  t.living = 'names';
  t.link({ person: 'I3', relation: 'father', of: 'I1' });
  const seen = personView(t, 'I3');
  assert.deepEqual([seen.unconfirmed, seen.hidden], [true, ['died', 'notes (1)']]);
});

test('sources of the living are listed without what they say', () => {
  const { ai, owner } = withSecrets('names');
  assert.deepEqual(ai.read().sources().map((s) => [s.id, s.title]), [['S1', '(hidden: cited only for people who may be alive)'], ['S2', 'Метрична книга']]);
  assert.deepEqual(ai.read().sources('Свідоцтво'), []);
  assert.equal(owner.read().sources('Свідоцтво').length, 1);

  // Citing it for a dead person would show it there.
  for (const source of [{ title: 'S1' }, { title: 'Свідоцтво про народження' }]) {
    untold(message(() => ai.change((t) => t.addSource('I3', 'person', source))), ['ДРАЦС', 'AB-77']);
  }
  untold(ai.change((t) => t.addSource('I2', 'person', { title: 'S1' })).result);
  // Nor does it come out when the person it belongs to is gone.
  ai.change((t) => t.remove('I2'));
  untold(ai.read().sources());
  // Somebody who knows it all may use it.
  ai.change((t) => t.addSource('I3', 'person', { title: 'Свідоцтво про народження', archive: 'ДРАЦС', callNumber: 'AB-77' }));
  assert.equal(ai.read().sources()[0]!.callNumber, 'AB-77');
});

test('the source of a wedding stays hidden when one of the couple is removed', () => {
  const t = Tree.parse('0 HEAD\n0 @I1@ INDI\n1 NAME Давній\n1 DEAT Y\n0 @I2@ INDI\n1 NAME Олена\n0 @F1@ FAM\n1 HUSB @I1@\n1 WIFE @I2@\n1 MARR\n2 DATE 1985\n2 SOUR @S1@\n0 @S1@ SOUR\n1 TITL Свідоцтво про шлюб 1985\n0 TRLR\n');
  t.living = 'names';
  untold(t.sources(), ['1985']);
  t.remove('I2');
  untold(t.sources(), ['1985']);
});

test('a hidden wedding does not pass to somebody who takes the place of the removed one', () => {
  const file = join(mkdtempSync(join(tmpdir(), 'ridnia-')), 'family.ged');
  writeFileSync(file, '0 HEAD\n1 _ROOT @I3@\n0 @I1@ INDI\n1 NAME Давній\n1 SEX M\n1 DEAT Y\n0 @I2@ INDI\n1 NAME Олена\n1 SEX F\n0 @I3@ INDI\n1 NAME Тарас\n0 @F1@ FAM\n1 HUSB @I1@\n1 WIFE @I2@\n1 CHIL @I3@\n1 MARR\n2 DATE 1985\n2 SOUR @S1@\n0 @S1@ SOUR\n1 TITL Свідоцтво про шлюб 1985\n0 TRLR\n');
  const [ai, owner] = [new Family(file, { living: 'names', mcp: true }), new Family(file)];
  ai.change((t) => t.remove('I2'));
  ai.change((t) => t.add({ name: 'Хтось', relation: 'mother', of: 'I3', died: 'unknown' }));
  untold([everything(ai.read()), ai.read().sources()], ['1985']);
  untold(ai.change((t) => t.unlink('I3', 'I1')).result, ['1985']);
  ai.undo();
  owner.change((t) => t.confirm('I1'));
  assert.ok(everything(ai.read()).includes('1985'));
});

test('a source with nothing but a title serves the living and the dead', () => {
  const { ai } = withSecrets('names');
  const story = { title: 'Розповідь тітки' };
  ai.change((t) => t.addSource('I2', 'person', story));
  ai.change((t) => t.addSource('I3', 'person', story));
  assert.deepEqual(ai.read().sources('розповідь').map((s) => s.cited), [2]);
});

test('hidden names cannot be spelled out by searching', () => {
  const names = withSecrets('names').ai.read();
  for (const guess of ['бойко', 'бой', 'Олена Бойко']) {
    assert.deepEqual(names.find(guess).filter((p) => p.id === 'I2'), [], guess);
    assert.ok(!/\[I2\]/.test(message(() => names.resolve(`${guess} х`))), guess);
  }
  assert.throws(() => names.resolve('Олена Бойко'), /Nobody/);
  assert.equal(names.resolve('Ол'), 'I2', 'a name that is shown can be shortened');

  const hide = withSecrets('hide').ai.read();
  for (const guess of ['о', 'олен', 'коваль о', 'бойко']) assert.deepEqual(hide.find(guess).map((p) => p.id).filter((id) => id === 'I2'), [], guess);
  assert.throws(() => hide.resolve('Олен'), /Nobody/);
  assert.equal(hide.resolve('Олена'), 'I2');
  assert.deepEqual(hide.find('олена коваль').map((p) => p.id), ['I2']);
});

test('warnings and remarks do not answer guesses about a hidden date', () => {
  for (const born of ['1963', '1970', '2020']) {
    const { ai } = withSecrets('names');
    assert.deepEqual(ai.change((t) => t.add({ name: 'Дитина', relation: 'son', of: 'I2', born, died: '2021' })).warnings, [], born);
  }
  const remarks = ['1962-03-14', '1950'].map((born) => withSecrets('names').ai.change((t) => t.update('I2', { born })).result.notes);
  assert.deepEqual(remarks[0], remarks[1]);
  const { ai, owner } = withSecrets('names');
  assert.deepEqual(ai.change((t) => t.update('I2', { died: '1950' })).warnings.filter((w) => w.includes('before being born')), []);
  assert.match(owner.read().check().map((p) => p.message).join(), /died before being born/, 'the owner is told');
});

test('a shared note of a living person cannot be reached through a pointer', () => {
  const t = Tree.parse('0 HEAD\n1 GEDC\n2 VERS 7.0\n0 @I1@ INDI\n1 NAME Тарас\n1 SNOTE @N1@\n0 @I2@ INDI\n1 NAME Давній\n1 DEAT Y\n0 @N1@ SNOTE телефон 555\n0 TRLR\n');
  t.living = 'names';
  t.addSource('I2', 'person', { title: 'x', url: ' @N1@', page: ' @N1@', quote: ' @N1@' });
  untold(personView(Tree.parse(t.toString()), 'I2'), ['555']);
});
