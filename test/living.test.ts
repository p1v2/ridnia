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
