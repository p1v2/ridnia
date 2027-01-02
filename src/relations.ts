import { RidniaError } from './errors.ts';
import type { Sex } from './tree.ts';

/** The only links a relation is ever made of. */
export type Step =
  | 'father' | 'mother' | 'parent'
  | 'son' | 'daughter' | 'child'
  | 'brother' | 'sister' | 'sibling'
  | 'husband' | 'wife' | 'partner';

export type Kind = 'parent' | 'child' | 'sibling' | 'partner';

const STEPS: Record<Step, { kind: Kind; sex?: Sex }> = {
  father: { kind: 'parent', sex: 'm' }, mother: { kind: 'parent', sex: 'f' }, parent: { kind: 'parent' },
  son: { kind: 'child', sex: 'm' }, daughter: { kind: 'child', sex: 'f' }, child: { kind: 'child' },
  brother: { kind: 'sibling', sex: 'm' }, sister: { kind: 'sibling', sex: 'f' }, sibling: { kind: 'sibling' },
  husband: { kind: 'partner', sex: 'm' }, wife: { kind: 'partner', sex: 'f' }, partner: { kind: 'partner' },
};

export const kindOf = (step: Step): Kind => STEPS[step].kind;
export const sexOf = (step: Step): Sex | undefined => STEPS[step].sex;

/** The step of the same kind for a known sex: ('parent', 'm') is 'father'. */
export function withSex(step: Step, sex: Sex | undefined): Step {
  if (!sex || sexOf(step)) return step;
  const { kind } = STEPS[step];
  return (Object.keys(STEPS) as Step[]).find((s) => STEPS[s].kind === kind && STEPS[s].sex === sex)!;
}

// Words that are shorthand for a path. English is what an AI is told to use; Ukrainian is for typing in the CLI.
const WORDS: Record<string, string> = {
  spouse: 'partner', dad: 'father', mom: 'mother', mum: 'mother',
  grandfather: 'parent.father', grandmother: 'parent.mother', grandparent: 'parent.parent',
  grandson: 'child.son', granddaughter: 'child.daughter', grandchild: 'child.child',
  uncle: 'parent.brother', aunt: 'parent.sister', cousin: 'parent.sibling.child',
  nephew: 'sibling.son', niece: 'sibling.daughter',
  'father-in-law': 'partner.father', 'mother-in-law': 'partner.mother',

  тато: 'father', батько: 'father', мама: 'mother', мати: 'mother',
  син: 'son', дочка: 'daughter', донька: 'daughter', дитина: 'child',
  брат: 'brother', сестра: 'sister', чоловік: 'husband', дружина: 'wife',
  дід: 'parent.father', дідусь: 'parent.father', баба: 'parent.mother', бабуся: 'parent.mother',
  прадід: 'parent.parent.father', прабаба: 'parent.parent.mother',
  прадідусь: 'parent.parent.father', прабабуся: 'parent.parent.mother',
  онук: 'child.son', внук: 'child.son', онука: 'child.daughter', внучка: 'child.daughter',
  дядько: 'parent.brother', тітка: 'parent.sister',
  племінник: 'sibling.son', племінниця: 'sibling.daughter',
  'двоюрідний брат': 'parent.sibling.son', 'двоюрідна сестра': 'parent.sibling.daughter',
  тесть: 'wife.father', теща: 'wife.mother', свекор: 'husband.father', свекруха: 'husband.mother',
};

function expandWord(word: string): Step[] {
  if (Object.hasOwn(STEPS, word)) return [word as Step];
  if (Object.hasOwn(WORDS, word)) return WORDS[word]!.split('.') as Step[];

  const great = /^great-(.+)$/.exec(word);
  if (great) {
    const [first, ...rest] = expandWord(great[1]!);
    // great-nephew is sibling.child.son, great-grandson is child.child.son, great-uncle is parent.parent.brother.
    if (rest.length > 0) return [first!, kindOf(first!) === 'parent' ? 'parent' : 'child', ...rest];
  }
  const side = /^(paternal|maternal) (.+)$/.exec(word) ?? undefined;
  const sideUk = /^(.+) по (батьков[іи]|батьку|матері|мамі)$/.exec(word) ?? undefined;
  if (side || sideUk) {
    const rest = expandWord(side ? side[2]! : sideUk![1]!);
    if (rest[0] === 'parent' && rest.length > 1) {
      const father = side ? side[1] === 'paternal' : sideUk![2]!.startsWith('бать');
      return [father ? 'father' : 'mother', ...rest.slice(1)];
    }
  }
  throw new RidniaError(
    `Unknown relation "${word}". Use father, mother, son, daughter, brother, sister, husband, wife (or parent, child, sibling, partner), ` +
      'common words such as grandfather, "maternal aunt" or great-grandmother, or a path such as mother.brother.son.',
  );
}

/** No tree reaches further than some thirty generations, and every step makes the search longer. */
const MOST_STEPS = 30;

/** "maternal grandfather" or "mother.father" becomes ['mother', 'father']. */
export function parseRelation(relation: string): Step[] {
  const tooFar = () => new RidniaError(`This relation is too long. Use at most ${MOST_STEPS} steps, and add the people in between first.`);
  if (relation.length > 500) throw tooFar();
  const words = relation.trim().toLowerCase().replaceAll(/['’]s\s+/g, '.').split('.').map((w) => w.trim().replaceAll(/\s+/g, ' '));
  const steps = words.flatMap(expandWord);
  if (steps.length > MOST_STEPS) throw tooFar();
  return steps;
}

/** English name of a blood relation `up` generations to the common ancestor and `down` to the relative. */
export function bloodName(up: number, down: number, sex: Sex | undefined): string {
  const pick = (m: string, f: string, x: string) => (sex === 'm' ? m : sex === 'f' ? f : x);
  const great = (n: number) => 'great-'.repeat(Math.max(0, n));
  if (up === 0 && down === 0) return 'the same person';
  if (down === 0) return up === 1 ? pick('father', 'mother', 'parent') : great(up - 2) + pick('grandfather', 'grandmother', 'grandparent');
  if (up === 0) return down === 1 ? pick('son', 'daughter', 'child') : great(down - 2) + pick('grandson', 'granddaughter', 'grandchild');
  if (up === 1 && down === 1) return pick('brother', 'sister', 'sibling');
  if (down === 1) return great(up - 2) + pick('uncle', 'aunt', 'uncle or aunt');
  if (up === 1) return great(down - 2) + pick('nephew', 'niece', 'nephew or niece');
  const degree = Math.min(up, down) - 1;
  const ordinal = ['', 'first', 'second', 'third'][degree] ?? `${degree}th`;
  const removed = Math.abs(up - down);
  return `${ordinal} cousin${removed ? ` ${removed === 1 ? 'once' : removed === 2 ? 'twice' : `${removed} times`} removed` : ''}`;
}
