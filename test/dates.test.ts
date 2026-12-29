import assert from 'node:assert/strict';
import { test } from 'node:test';
import { dateFromGedcom, dateToGedcom, tryNormalizeDate, yearRange } from '../dist/dates.js';

test('dates are brought to one spelling', () => {
  const cases: Record<string, string | undefined> = {
    '1932': '1932', '12.5.1932': '1932-05-12', 'about 1932': '~1932', 'c. 1932': '~1932', '< 1940': 'before 1940',
    '1930-1935': '1930..1935', '1930 – 1935': '1930..1935', '1932-05': '1932-05',
    '1932-13': undefined, '1931-02-29': undefined, 'spring 1932': undefined, '32': undefined,
    'julian 1900-02-29': 'julian 1900-02-29', '1900-02-29': undefined,
  };
  for (const [input, expected] of Object.entries(cases)) assert.equal(tryNormalizeDate(input), expected, input);
});

test('year ranges', () => {
  assert.deepEqual(yearRange('1932-05-12'), { min: 1932, max: 1932 });
  assert.deepEqual(yearRange('~1932'), { min: 1927, max: 1937 });
  assert.deepEqual(yearRange('1930-05..1935'), { min: 1930, max: 1935 });
  assert.equal(yearRange('unknown'), undefined);
});

test('dates to GEDCOM and back', () => {
  const cases = { '12 MAY 1932': '1932-05-12', 'ABT 1932': '~1932', 'BEF MAY 1932': 'before 1932-05', 'BET 1930 AND 1935': '1930..1935', '@#DJULIAN@ 1 JAN 1890': 'julian 1890-01-01' };
  for (const [gedcom, ours] of Object.entries(cases)) {
    assert.equal(dateFromGedcom(gedcom), ours);
    assert.equal(dateToGedcom(ours, false), gedcom);
  }
  assert.equal(dateToGedcom('julian 1890-01-01', true), 'JULIAN 1 JAN 1890');
  assert.equal(dateFromGedcom('EST 1850'), '~1850');
  assert.equal(dateFromGedcom('(навесні)'), 'навесні');
  assert.equal(dateFromGedcom('INT 1850 (з листа)'), 'INT 1850 (з листа)');
});
