/** '$1,234.50', '-20' or '−20.00' as a number; null when it isn't a dollar amount. */
export function parseMoney(text: string): number | null {
  const t = text.trim().replace(/−/g, '-').replace(/[$,\s]/g, '');
  return /^-?(\d+(\.\d{1,2})?|\.\d{1,2})$/.test(t) ? Number(t) : null;
}
