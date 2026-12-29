import assert from 'node:assert/strict';
import { appendFileSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { Family } from '../dist/index.js';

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
