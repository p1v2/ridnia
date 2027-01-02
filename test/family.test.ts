import assert from 'node:assert/strict';
import { appendFileSync, chmodSync, existsSync, mkdtempSync, readdirSync, readFileSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { Family, type Tree } from '../dist/index.js';

const fresh = () => new Family(join(mkdtempSync(join(tmpdir(), 'ridnia-')), 'family.ged'));

test('undo goes back step by step, down to no file', () => {
  const f = fresh();
  f.change((t) => t.add({ name: 'Я', relation: 'self' }));
  const one = readFileSync(f.file, 'utf8');
  f.change((t) => t.add({ name: 'Петро', relation: 'father' }));
  assert.deepEqual(f.undo(), { restored: [], removed: ['Петро [I2]'], changed: ['Я [I1]'] });
  assert.equal(readFileSync(f.file, 'utf8'), one);
  f.undo();
  assert.ok(!existsSync(f.file));
  assert.throws(() => f.undo(), /nothing to undo/);
});

test('whatever was undone can be brought back, even the whole file', () => {
  const f = fresh();
  const states = ['Я', 'Петро', 'Марія'].map((name) => {
    f.change((t) => t.add({ name, ...(name === 'Я' ? { relation: 'self' } : {}) }));
    return readFileSync(f.file, 'utf8');
  });
  for (let i = 0; i < 3; i++) f.undo();
  assert.ok(!existsSync(f.file));
  for (const [i, state] of states.entries()) {
    const { restored } = f.redo();
    assert.deepEqual([restored.length, readFileSync(f.file, 'utf8')], [1, state], `step ${i + 1}`);
  }
  assert.throws(() => f.redo(), /nothing to bring back/);

  // A change after an undo does not lose what was undone either.
  f.undo();
  f.change((t) => t.add({ name: 'Ганна' }));
  assert.throws(() => f.redo(), /changed since/);
  f.undo();
  assert.deepEqual(f.redo().restored, ['Ганна [I3]'], 'the latest goes first');
});

test('any state that is kept can be restored, also when something was changed after an undo', () => {
  const f = fresh();
  f.change((t) => t.add({ name: 'Я', relation: 'self' }));
  f.change((t) => t.add({ name: 'Петро', relation: 'father' }));
  const full = readFileSync(f.file, 'utf8');
  f.undo();
  f.undo();
  f.change((t) => t.add({ name: 'Чужа' }));
  f.undo();
  f.redo();
  const states = f.history();
  assert.equal(new Set(states.map((s) => s.number)).size, states.length);
  assert.deepEqual(f.restore(states.find((s) => s.people === 2)!.number).removed.length, 0);
  assert.equal(readFileSync(f.file, 'utf8'), full);
  f.undo();
  assert.deepEqual(f.read().all().map((p) => p.name), ['Чужа'], 'which can be undone as well');
  assert.throws(() => f.restore(999), /no state number 999/);
});

test('a forced undo keeps the edit of the other program', () => {
  const f = fresh();
  f.change((t) => t.add({ name: 'Я', relation: 'self' }));
  appendFileSync(f.file, '0 @N1@ NOTE важлива примітка\n');
  f.undo(true);
  f.redo();
  assert.match(readFileSync(f.file, 'utf8'), /важлива примітка/);
});

test('an AI takes back only what was changed through it', () => {
  const owner = fresh();
  const ai = new Family(owner.file, { living: 'names', mcp: true });
  owner.change((t) => t.add({ name: 'Я', relation: 'self' }));
  ai.change((t) => t.add({ name: 'Петро', relation: 'father' }));
  ai.undo();
  assert.deepEqual(ai.redo().restored, ['Петро [I2]']);
  ai.undo();
  assert.throws(() => ai.undo(), /Only the user can take it back/);
  assert.equal(owner.read().size, 1);
  owner.undo();
  assert.throws(() => ai.redo(), /Only the user can bring it back/);
  owner.redo();
  assert.deepEqual(owner.redo().restored, ['Петро [I2]'], 'the owner may bring back either');
});

test('many changes do not push out how the day began, and old days stay', () => {
  const f = fresh();
  const history = join(dirname(f.file), '.family.ged.history');
  const kept = () => readdirSync(history).map((name) => readFileSync(join(history, name), 'utf8'));
  f.change((t) => t.add({ name: 'Вчорашня' }));
  f.change((t) => t.remove('Вчорашня'));
  for (const name of readdirSync(history)) utimesSync(join(history, name), new Date(0), new Date(0));
  f.change((t) => t.add({ name: 'Сьогоднішня' }));
  for (let i = 0; i < 110; i++) f.change((t) => t.update('Сьогоднішня', { born: String(1800 + i) }));
  const names = readdirSync(history).sort();
  assert.equal(names.length, 102, 'the last 100 and the first of both days');
  assert.match(names[0]!, /^000001-/);
  assert.match(names[1]!, /^000003-/);

  // The same when an AI undoes and changes in turn.
  for (let i = 0; i < 110; i++) {
    f.undo();
    f.change((t) => t.update('Сьогоднішня', { note: `n${i}` }));
  }
  assert.ok(kept().some((state) => state.includes('1909')), 'the state before all that is still there');
});

test('undo does not throw away an edit made by another program', () => {
  const f = fresh();
  f.change((t) => t.add({ name: 'Я', relation: 'self' }));
  appendFileSync(f.file, '0 @N1@ NOTE важлива примітка\n');
  assert.throws(() => f.undo(), /edited outside/);
  assert.match(readFileSync(f.file, 'utf8'), /важлива примітка/);
});

test('a change that breaks the tree leaves the file alone', () => {
  const f = fresh();
  f.change((t) => t.add({ name: 'Я', relation: 'self', sex: 'm' }));
  f.change((t) => t.add({ name: 'Петро', relation: 'father' }));
  const before = readFileSync(f.file, 'utf8');
  assert.throws(() => f.change((t) => t.link({ person: 'me', relation: 'father', of: 'Петро' })), /own ancestor/);
  assert.equal(readFileSync(f.file, 'utf8'), before);
});

test('an old UTF-16 file is read, becomes UTF-8 when changed, and undo brings back the very same bytes', () => {
  const f = fresh();
  const bytes = Buffer.from('\uFEFF0 HEAD\r\n1 CHAR UNICODE\r\n0 @I1@ INDI\r\n1 NAME Петро /Коваль/\r\n0 TRLR\r\n', 'utf16le');
  writeFileSync(f.file, bytes);
  f.change((t) => t.update('Петро', { born: '1958' }));
  assert.match(readFileSync(f.file, 'utf8'), /1 CHAR UTF-8\r\n.*Петро \/Коваль\/\r\n1 BIRT\r\n2 DATE 1958\r\n0 TRLR/s);
  f.undo();
  assert.deepEqual(readFileSync(f.file), bytes);
});

test('a new file is for its owner only, and an old one keeps its permissions', { skip: process.platform === 'win32' }, () => {
  const f = fresh();
  f.change((t) => t.add({ name: 'Я', relation: 'self' }));
  assert.equal(statSync(f.file).mode & 0o777, 0o600);
  chmodSync(f.file, 0o644);
  f.change((t) => t.add({ name: 'Петро', relation: 'father' }));
  assert.equal(statSync(f.file).mode & 0o777, 0o644);
});

test('a change made by another program at the same moment is not lost', () => {
  const f = fresh();
  f.change((t) => t.add({ name: 'Я', relation: 'self' }));
  let calls = 0;
  f.change((t) => {
    if (calls++ === 0) new Family(f.file).change((other) => other.add({ name: 'Марія', relation: 'mother' }));
    return t.add({ name: 'Петро', relation: 'father' });
  });
  assert.equal(calls, 2);
  assert.deepEqual(f.read().all().map((p) => p.name), ['Я', 'Марія', 'Петро']);
});

test('an old problem does not stop other changes, even under a new name', () => {
  const f = fresh();
  writeFileSync(f.file, '0 HEAD\n0 @I1@ INDI\n1 SEX M\n1 FAMC @F1@\n1 FAMS @F1@\n0 @I2@ INDI\n1 NAME B\n1 FAMC @F1@\n0 @F1@ FAM\n1 HUSB @I1@\n1 CHIL @I1@\n1 CHIL @I2@\n0 TRLR\n');
  f.change((t) => t.update('I1', { name: 'Петро' }));
  assert.match(readFileSync(f.file, 'utf8'), /1 NAME Петро/);
});

test('what would not read back the same is not saved', () => {
  const f = fresh();
  f.change((t) => t.add({ name: 'Я', relation: 'self' }));
  const before = readFileSync(f.file, 'utf8');
  const broken = (t: Tree) => {
    const text = t.toString();
    t.toString = () => text.replace('1 NAME Я', '1 NAME Хтось');
  };
  assert.throws(() => f.change(broken), /would not read back the same/);
  assert.equal(readFileSync(f.file, 'utf8'), before);
});
