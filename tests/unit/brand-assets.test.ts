// public/brand/ holds byte-identical copies of the handoff's optimised logos (docs/design-handoff/assets/brand/*.min.png).
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const HANDOFF = join(process.cwd(), 'docs', 'design-handoff', 'assets', 'brand');
const PUBLIC = join(process.cwd(), 'public', 'brand');

describe('brand logos', () => {
  const files = readdirSync(HANDOFF).filter((f) => f.endsWith('.min.png'));
  it('copies every .min.png logo', () => {
    expect(readdirSync(PUBLIC).sort()).toEqual(files.sort());
  });
  for (const file of files) {
    it(`${file} is byte-identical`, () => {
      expect(readFileSync(join(PUBLIC, file)).equals(readFileSync(join(HANDOFF, file)))).toBe(true);
    });
  }
});
