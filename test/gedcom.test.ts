import assert from 'node:assert/strict';
import { test } from 'node:test';
import { personView, Tree } from '../dist/index.js';
import { decodeGedcom } from '../dist/gedcom.js';

// Written the way MyHeritage does it: CRLF, _MARNM, its own tags, and text that runs on in lines without a level number.
const SAMPLE = `\uFEFF0 HEAD
1 SOUR MYHERITAGE
1 GEDC
2 VERS 5.5.1
1 CHAR UTF-8
0 @I500001@ INDI
1 _UPD 24 FEB 2024 08:20:59 GMT -0500
1 NAME Петро /Коваль/
2 GIVN Петро
2 SURN Коваль
1 SEX M
1 BIRT
2 DATE EST 1958
2 PLAC Полтава, Україна
2 SOUR @S1@
3 PAGE арк. 12
1 OCCU інженер
1 OBJE
2 FORM jpg
2 FILE https://example.com/petro.jpg
2 TITL Петро на заводі
1 SOUR @S1@
2 DATA
3 TEXT Запис
\tПовіт\tПолтавський

12 дворів, 3 хати
1 FAMS @F1@
1 _UID 5F348D6AD7A567115EEAB47A5BD84C5E
0 @I500002@ INDI
1 NAME Олена /Бойко/
2 GIVN Олена
2 SURN Бойко
2 _MARNM Коваль
1 DEAT Y
1 NOTE Перший рядок
2 CONT Другий ря
2 CONC док, olena@@example.com
1 FAMS @F1@
0 @I500003@ INDI
1 NAME Тарас /Коваль/
1 SEX M
1 FAMC @F1@
2 PEDI birth
1 FAMC @F2@
2 PEDI adopted
0 @I500004@ INDI
1 NAME Вуйко /Лис/
1 FAMS @F2@
0 @F1@ FAM
1 HUSB @I500001@
1 WIFE @I500002@
1 CHIL @I500003@
1 MARR
2 DATE 7 SEP 1985
2 PLAC Львів
0 @F2@ FAM
1 HUSB @I500004@
1 CHIL @I500003@
0 @S1@ SOUR
1 TITL Метрична книга
0 TRLR`.replaceAll('\n', '\r\n');

test('an untouched file comes back byte for byte', () => {
  assert.equal(Tree.parse(SAMPLE).toString(), SAMPLE);
});

test('everything in the file can be read', () => {
  const t = Tree.parse(SAMPLE);
  const petro = personView(t, 'Петро');
  assert.equal(petro.born, '~1958');
  assert.deepEqual(petro.facts, ['birth source: Метрична книга [S1]; арк. 12', 'occupation: інженер', 'media: Петро на заводі; https://example.com/petro.jpg', 'source: Метрична книга [S1]; "Запис Повіт\tПолтавський 12 дворів, 3 хати"']);
  assert.deepEqual(petro.partners, [{ id: 'I500002', name: 'Олена Коваль', years: '? – unknown', married: '1985-09-07, Львів' }]);
  const olena = t.get(t.resolve('Олена Бойко'));
  assert.deepEqual([olena.maiden, olena.sex, olena.died], ['Бойко', 'f', 'unknown']);
  assert.deepEqual(olena.notes, ['Перший рядок\nДругий рядок, olena@example.com']);
  assert.deepEqual(personView(t, 'Тарас').otherParents, [{ id: 'I500004', name: 'Вуйко Лис', relation: 'adopted' }]);
});

test('a change touches only its own lines', () => {
  const t = Tree.parse(SAMPLE);
  t.update('Тарас', { me: true, born: '1990' });
  t.update('Петро', { born: '~1958', birthplace: 'Полтава' });
  t.add({ name: 'Ганна Коваль', maiden: 'Шевченко', relation: 'paternal grandmother' });
  const [before, after] = [SAMPLE, t.toString()].map((s) => s.split('\r\n'));
  assert.deepEqual(before!.filter((l) => !after!.includes(l)), ['2 PLAC Полтава, Україна']);
  assert.deepEqual(after!.filter((l) => !before!.includes(l)), [
    '1 _ROOT @I500003@', '2 PLAC Полтава', '1 FAMC @F3@', '2 DATE 1990', '0 @I500005@ INDI', '1 NAME Ганна /Шевченко/',
    '1 SEX F', '1 FAMS @F3@', '0 @F3@ FAM', '1 WIFE @I500005@', '1 CHIL @I500001@',
  ]);
  assert.ok(after!.includes('2 _MARNM Коваль'), 'follows the way this file writes married names');
});

test('unlinking says what else was recorded about a couple', () => {
  const t = Tree.parse(SAMPLE);
  assert.throws(() => t.unlink('Петро', 'Олена'), /parents of Тарас/);
  t.remove('Тарас');
  assert.deepEqual(t.unlink('Петро', 'Олена'), ['marriage: 1985-09-07; Львів']);
});

test('GEDCOM 7 keeps its own rules', () => {
  const t = Tree.parse('0 HEAD\n1 GEDC\n2 VERS 7.0\n0 @I1@ INDI\n1 NAME Ганна /Шевченко/\n1 SEX F\n0 TRLR\n');
  t.update('Ганна', { name: 'Ганна Коваль', maiden: 'Шевченко', note: `@ma ${'a'.repeat(400)}`, born: 'julian 1890-05-12' });
  const text = t.toString();
  assert.match(text, /2 TYPE MARRIED/);
  assert.match(text, /2 DATE JULIAN 12 MAY 1890/);
  assert.match(text, /1 NOTE @@ma a{400}\n/);
  assert.equal(t.get('I1').notes[0], `@ma ${'a'.repeat(400)}`);
});

test('files that cannot be read safely are refused', () => {
  assert.throws(() => decodeGedcom(new Uint8Array([0x30, 0x20, 0xcf, 0x20])), /not UTF-8/);
  assert.throws(() => Tree.parse('hello'), /does not look like/);
  assert.throws(() => Tree.parse('me: taras\npeople: {}\n'), /does not look like/);
});

test('the line separators of Unicode do not break a record', () => {
  const t = Tree.empty();
  t.add({ name: 'Іван', born: '1850', birthplace: 'Київ', note: 'перший\u2028другий\u2029третій' });
  assert.match(t.toString(), /1 NOTE перший\n2 CONT другий\n2 CONT третій\n/);
  const again = Tree.parse(t.toString()).get('I1');
  assert.deepEqual([again.birthplace, again.notes], ['Київ', ['перший\nдругий\nтретій']]);

  // In a file of another program they are part of the value, and stay as they are.
  for (const version of ['5.5.1', '7.0']) {
    const text = `0 HEAD\n1 GEDC\n2 VERS ${version}\n0 @I1@ INDI\n1 NAME Іван\n1 BIRT\n2 PLAC Київ\n1 NOTE перший\u2028@@другий\n2 CONT кінець\n0 TRLR\n`;
    const old = Tree.parse(text);
    assert.equal(old.get('I1').birthplace, 'Київ');
    assert.deepEqual(old.get('I1').notes, [`перший\u2028${version === '7.0' ? '@@' : '@'}другий\nкінець`]);
    old.update('I1', { died: '1900' });
    assert.equal(old.toString(), text.replace('1 NOTE', '1 DEAT\n2 DATE 1900\n1 NOTE'));
  }
});
