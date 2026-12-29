import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Tree } from '../dist/index.js';

const book = { title: 'Метрична книга, с. Вереміївка, 1890', archive: 'ЦДІАК', callNumber: 'ф. 127, оп. 1012, спр. 345', page: 'арк. 12 зв.' };
const start = () => {
  const t = Tree.empty();
  t.add({ name: 'Тарас Коваль', relation: 'self' });
  return t;
};
const facts = (t: Tree, who: string) => t.get(t.resolve(who)).facts;

test('a source given with a birth is written the way GEDCOM wants it', () => {
  const t = start();
  const c = t.add({ name: 'Микола Коваль', relation: 'father.father', born: 'julian 1890-05-12', source: { ...book, quote: 'родился Николай', url: 'https://example.com/scan/7' } });
  assert.match(c.notes.join(), /Cited a new source for the birth/);
  const text = t.toString();
  assert.match(text, /1 BIRT\n2 DATE @#DJULIAN@ 12 MAY 1890\n2 SOUR @S1@\n3 PAGE арк\. 12 зв\.\n3 DATA\n4 TEXT родился Николай\n3 NOTE https:\/\/example\.com\/scan\/7\n/);
  assert.match(text, /0 @S1@ SOUR\n1 TITL Метрична книга, с\. Вереміївка, 1890\n1 REPO @R1@\n2 CALN ф\. 127, оп\. 1012, спр\. 345\n0 @R1@ REPO\n1 NAME ЦДІАК\n0 TRLR/);
  assert.deepEqual(facts(t, 'Микола'), ['birth source: Метрична книга, с. Вереміївка, 1890 [S1]; арк. 12 зв.; "родился Николай"; note: https://example.com/scan/7']);
});

test('one book is described once and cited many times', () => {
  const t = start();
  t.add({ name: 'Микола', relation: 'father.father', born: '1890', source: book });
  t.add({ name: 'Гнат', relation: 'brother', of: 'Микола', born: '1892', source: { title: ' метрична книга,  с. вереміївка, 1890', page: 'арк. 40' } });
  t.addSource('Гнат', 'person', { title: 'S1' });
  t.addSource('Микола', 'birth', { ...book, title: 'S1' });
  assert.deepEqual(t.sources(), [{ id: 'S1', title: book.title, archive: 'ЦДІАК', callNumber: book.callNumber, cited: 3 }]);
  t.addSource('Гнат', 'birth', { ...book, callNumber: 'ф. 127, оп. 1012, спр. 999' });
  assert.deepEqual(t.sources().map((s) => [s.id, s.archive]), [['S1', 'ЦДІАК'], ['S2', 'ЦДІАК']], 'another file of the same archive is another source');
  assert.equal(t.toString().match(/^0 @R/gm)?.length, 1);
  assert.throws(() => t.addSource('Гнат', 'birth', { title: 'S77' }), /no source S77/);
});

test('without a birth or death the source is for the person', () => {
  const t = start();
  t.add({ name: 'Ганна', relation: 'mother', source: { title: 'Розповідь тітки' } });
  assert.deepEqual(facts(t, 'Ганна'), ['source: Розповідь тітки [S1]']);
  assert.throws(() => t.addSource('Ганна', 'birth', { title: 'S1' }), /Nothing is recorded about the birth/);
});

test('a new date under an old source is pointed out, and the source can be taken away', () => {
  const t = start();
  t.add({ name: 'Микола', relation: 'father', born: '1890', source: book });
  assert.deepEqual(t.update('Микола', { born: '1890', note: 'коваль' }).notes, []);
  assert.match(t.update('Микола', { born: '1891' }).notes.join(), /already had a source/);
  t.removeSource('Микола', 'birth', book.title);
  assert.deepEqual(facts(t, 'Микола'), []);
  assert.equal(t.sources()[0]!.cited, 0);
  assert.throws(() => t.removeSource('Микола', 'birth', 'S1'), /not cited/);
});

test('a marriage in the file can be given a source', () => {
  const t = Tree.parse('0 HEAD\n0 @I1@ INDI\n1 NAME А\n1 FAMS @F1@\n0 @I2@ INDI\n1 NAME Б\n1 FAMS @F1@\n0 @F1@ FAM\n1 HUSB @I1@\n1 WIFE @I2@\n1 MARR\n2 DATE 1900\n0 TRLR\n');
  t.addSource('А', 'marriage', { title: 'Книга шлюбів' }, 'Б');
  assert.match(t.toString(), /1 MARR\n2 DATE 1900\n2 SOUR @S1@\n/);
});
