/** An error the caller (a person or an AI) can act on; the message says how. */
export class RidniaError extends Error {
  override name = 'RidniaError';
}

/** One precise way to repeat an ambiguous request. */
export interface Choice {
  of: string;
  relation: string;
  meaning: string;
}

/** The request fits several places in the tree. Ask, then repeat with one of `choices`. */
export class AmbiguousError extends RidniaError {
  override name = 'AmbiguousError';
  readonly choices: Choice[];
  constructor(message: string, choices: Choice[]) {
    super(`${message}\n${choices.map((c) => `- ${c.meaning}: of="${c.of}" relation="${c.relation}"`).join('\n')}`);
    this.choices = choices;
  }
}
