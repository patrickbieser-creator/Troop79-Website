import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Posts admin UX acceptance: "No pin control exists anywhere" on the post surfaces. The home page's order is the two
 * dragged lists (Headline queue, In Other News); a pin would be a second way to say the same thing. The admin
 * sidebar's own "Pinned" shortcuts are a different feature and live outside these folders.
 */
const ROOTS = [
  'src/app/admin/(workspace)/posts',
  'src/app/admin/(workspace)/calendar',
  'src/app/admin/(workspace)/news',
  'src/app/(public)/posts'
];

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? files(p) : /\.tsx$/.test(f) ? [p] : [];
  });
}

describe('no pin control', () => {
  it('NoPostScreen_OffersAPin', () => {
    const hits = ROOTS.flatMap(files).filter((f) => />[^<{]*\b(Pin|Unpin|Pinned)\b[^<]*</.test(readFileSync(f, 'utf8')));
    expect(hits).toEqual([]);
  });
});
