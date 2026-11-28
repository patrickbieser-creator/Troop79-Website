/**
 * The scripts/*.mts files run under plain Node (the daily backup task runs scripts/backup-prod.mts),
 * not a bundler. Node's ESM loader does not guess extensions, so a relative import without one
 * fails with ERR_MODULE_NOT_FOUND before the script does anything. That silently stopped the
 * production backup for two weeks (2026-11-13 to 11-28).
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const dir = join(__dirname, '..', 'scripts');
const scripts = readdirSync(dir).filter((f) => f.endsWith('.mts'));

function extensionlessRelativeImports(source: string): string[] {
  const specs = [...source.matchAll(/(?:import|export)\s[^'"]*?from\s*['"](\.{1,2}\/[^'"]+)['"]/g)].map((m) => m[1]);
  return specs.filter((s) => !/\.(m?[jt]s|json)$/.test(s));
}

describe('node scripts', () => {
  it('NodeScripts_NameTheExtension_OnEveryRelativeImport', () => {
    const bad = scripts.flatMap((f) => extensionlessRelativeImports(readFileSync(join(dir, f), 'utf8')).map((s) => `${f}: ${s}`));
    expect(bad).toEqual([]);
  });
});
