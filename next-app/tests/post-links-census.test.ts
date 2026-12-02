import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

/**
 * Posts Phase 2: links to a post are built with lib/post-paths (/posts/<slug>), never by hand as /events/<id>. The old
 * address still works (a permanent redirect), but a link that lands on it costs every visitor an extra hop and keeps
 * the id-based address alive in emails and calendars. Only the redirect stubs themselves may name /events/<id>.
 * (/admin/events/<id> is a different, admin route and is not matched.)
 */
const SRC = join(__dirname, '..', 'src');
// /news/<slug> too (Phase 3): stories are posts; the old address only redirects.
const BUILT = /(?<![\w/])\/(events|news)\/\$\{/g;
const ALLOWED = new Set<string>([]);

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.(ts|tsx)$/.test(name)) out.push(p);
  }
  return out;
}

describe('post links census', () => {
  it('NoCode_BuildsAnEventsIdLink', () => {
    const found: string[] = [];
    for (const file of walk(SRC)) {
      const rel = relative(SRC, file).replace(/\\/g, '/');
      if (ALLOWED.has(rel)) continue;
      readFileSync(file, 'utf8')
        .split('\n')
        .forEach((line, i) => {
          if (!/^\s*(\*|\/\/)/.test(line) && BUILT.test(line)) found.push(`${rel}:${i + 1}`);
          BUILT.lastIndex = 0;
        });
    }
    expect(found).toEqual([]);
  });
});
