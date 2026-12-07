/**
 * An email written as plain text by a leader, turned into the site's email HTML and plain text. A plain module (no
 * mailer import) so the admin screen can show the same text in the browser as it types.
 *
 * Format: a blank line starts a new paragraph; a run of lines that each start with "- " is a list; a line that is
 * only {button} is where the button goes. A message without {button} gets it at the end: the link is never lost.
 * The look matches renderEmail in lib/email.
 */

export type EmailBlock = { kind: 'p'; text: string } | { kind: 'list'; items: string[] } | { kind: 'button' };

export interface EmailAction {
  url: string;
  label: string;
}

export const BUTTON_TOKEN = '{button}';

export function parseBlocks(body: string): EmailBlock[] {
  const out: EmailBlock[] = [];
  for (const chunk of body.replace(/\r\n?/g, '\n').split(/\n\s*\n/)) {
    // A {button} line is the button wherever it sits: the lines either side of it are blocks of their own.
    let run: string[] = [];
    for (const line of chunk.split('\n').map((l) => l.trim()).filter(Boolean)) {
      if (line === BUTTON_TOKEN) {
        pushText(out, run);
        run = [];
        out.push({ kind: 'button' });
      } else run.push(line);
    }
    pushText(out, run);
  }
  return out;
}

function pushText(out: EmailBlock[], lines: string[]): void {
  if (!lines.length) return;
  if (lines.every((l) => /^[-•*]\s+/.test(l))) out.push({ kind: 'list', items: lines.map((l) => l.replace(/^[-•*]\s+/, '')) });
  else out.push({ kind: 'p', text: lines.join('\n') });
}

/** The same blocks with every piece of text passed through `fn`: values go in after the layout is read. */
export function mapBlockText(blocks: EmailBlock[], fn: (text: string) => string): EmailBlock[] {
  return blocks.map((b) => (b.kind === 'p' ? { kind: 'p', text: fn(b.text) } : b.kind === 'list' ? { kind: 'list', items: b.items.map(fn) } : b));
}

const withButton = (blocks: EmailBlock[]): EmailBlock[] => (blocks.some((b) => b.kind === 'button') ? blocks : [...blocks, { kind: 'button' }]);
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const FOOTER_TEXT = 'Scout Troop 79 - Milwaukee, WI';

export function blocksToHtml(heading: string, blocks: EmailBlock[], action: EmailAction): string {
  const body = withButton(blocks)
    .map((b) => {
      if (b.kind === 'p') return `<p style="margin:0 0 12px">${esc(b.text).replace(/\n/g, '<br>')}</p>`;
      if (b.kind === 'list') return `<ul style="margin:0 0 12px;padding-left:20px">${b.items.map((i) => `<li>${esc(i)}</li>`).join('')}</ul>`;
      return `<p style="margin:0 0 16px"><a href="${esc(action.url)}" style="background:#1e3a4a;color:#fff;text-decoration:none;padding:9px 18px;border-radius:3px;display:inline-block">${esc(action.label)}</a></p>`;
    })
    .join('\n  ');
  return `<div style="font-family:-apple-system,Segoe UI,Arial,sans-serif;font-size:15px;line-height:1.55;color:#363636;max-width:560px">
  <h1 style="font-size:19px;color:#1e3a4a;margin:0 0 12px">${esc(heading)}</h1>
  ${body}
  <p style="margin:18px 0 0;font-size:12px;color:#787060">Scout Troop 79 · Milwaukee, WI</p>
</div>`;
}

export function blocksToText(heading: string, blocks: EmailBlock[], action: EmailAction): string {
  const parts = withButton(blocks).map((b) => (b.kind === 'p' ? b.text : b.kind === 'list' ? b.items.map((i) => `  - ${i}`).join('\n') : `${action.label}: ${action.url}`));
  return [heading, ...parts, FOOTER_TEXT].join('\n\n');
}
