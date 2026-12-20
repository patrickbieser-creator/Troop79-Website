import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';

const css = readFileSync(join(__dirname, '../src/app/_components/news-cards.module.css'), 'utf8');

it('fits the whole home headline image in its frame instead of cropping it', () => {
  const rule = css.match(/\.storyImg img\s*\{([^}]*)\}/)?.[1] ?? '';
  expect(rule).toMatch(/object-fit:\s*contain/);
});
