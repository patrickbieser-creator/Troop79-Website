import { describe, expect, it } from 'vitest';
import { blocksToHtml, blocksToText, parseBlocks } from '@/lib/email-blocks';
import { cleanWording, defaultWording, fillWording, santaMessage, unknownPlaceholders, wordingProblem, type WordingValues } from '@/lib/secret-santa-wording';
import type { Exchange, Party } from '@/lib/secret-santa-shared';

/** A leader's own wording for the two Secret Santa emails: placeholders, paragraphs, lists, the button. */
const exchange: Exchange = {
  id: 1, name: 'Holiday Party 2026', postId: 121, budgetMinCents: 2000, budgetMaxCents: 2500,
  joinClosesAt: '2026-12-10T03:00:00Z', revealAt: '2026-12-10T13:00:00Z', status: 'open', drawnAt: null, revealedAt: null,
  wording: { join: null, ready: null }
};
const party: Party = { title: 'Holiday Party', date: '2026-12-13', startTime: null, endTime: null, location: null, slug: null };
const URL = 'https://example.test/member/secret-santa';

describe('email blocks', () => {
  it('BlankLine_StartsANewParagraph', () => {
    expect(parseBlocks('One.\n\nTwo.')).toEqual([{ kind: 'p', text: 'One.' }, { kind: 'p', text: 'Two.' }]);
  });

  it('DashLines_BecomeOneList', () => {
    expect(parseBlocks('- a\n- b')).toEqual([{ kind: 'list', items: ['a', 'b'] }]);
  });

  it('ButtonLine_BecomesTheButton', () => {
    expect(parseBlocks('Hi.\n\n{button}')).toEqual([{ kind: 'p', text: 'Hi.' }, { kind: 'button' }]);
  });

  it('ButtonLine_InsideAParagraph_IsStillTheButton', () => {
    expect(parseBlocks('Sign in here:\n{button}')).toEqual([{ kind: 'p', text: 'Sign in here:' }, { kind: 'button' }]);
  });

  it('Html_EscapesTheHeadingAndList', () => {
    const html = blocksToHtml('<i>H</i>', [{ kind: 'list', items: ['<x>'] }], { url: URL, label: 'Go' });
    expect([html.includes('<i>'), html.includes('<x>')]).toEqual([false, false]);
  });

  it('Html_EscapesWhatTheLeaderTyped', () => {
    expect(blocksToHtml('H', [{ kind: 'p', text: '<b>x</b>' }], { url: URL, label: 'Go' })).toContain('&lt;b&gt;x&lt;/b&gt;');
  });

  it('Text_PutsTheButtonAsLabelAndLink', () => {
    expect(blocksToText('H', [{ kind: 'button' }], { url: URL, label: 'Go' })).toContain(`Go: ${URL}`);
  });

  it('Button_IsAddedAtTheEnd_WhenTheWordingLeavesItOut', () => {
    expect(blocksToText('H', [{ kind: 'p', text: 'Hi.' }], { url: URL, label: 'Go' })).toContain(`Hi.\n\nGo: ${URL}`);
  });
});

describe('placeholders', () => {
  const values: WordingValues = { party: 'the Holiday Party on Sun, Dec 13', budget: '$20–$25', join_by: 'x', join_day: 'Wed, Dec 9', reveal_day: 'Thu, Dec 10' };

  it('KnownPlaceholders_AreFilledIn', () => {
    expect(fillWording('Bring it to {party} ({budget}).', values)).toBe('Bring it to the Holiday Party on Sun, Dec 13 ($20–$25).');
  });

  it('UnknownPlaceholder_IsNamed', () => {
    expect(unknownPlaceholders('Hi {name} and {budget}')).toEqual(['{name}']);
  });

  it('EmptySubject_IsAProblem', () => {
    expect(wordingProblem({ subject: ' ', body: 'x' })).toBe('The subject is empty.');
  });

  it('UnknownPlaceholder_IsAProblem', () => {
    expect(wordingProblem({ subject: 'x', body: 'Hi {nmae}' })).toBe('The site doesn’t know {nmae}. Fix or remove it.');
  });

  it('DefaultWording_HasNoProblem', () => {
    expect([wordingProblem(defaultWording('join', true)), wordingProblem(defaultWording('ready', true))]).toEqual([null, null]);
  });
});

describe('the Secret Santa message', () => {
  it('Placeholders_AreOnlyExchangeSettings_NeverAPerson', async () => {
    const { PLACEHOLDERS } = await import('@/lib/secret-santa-wording');
    expect(Object.keys(PLACEHOLDERS).sort()).toEqual(['budget', 'button', 'join_by', 'join_day', 'party', 'reveal_day']);
  });

  it('PartyTitle_CannotChangeTheLayout', () => {
    const odd = { ...party, title: 'Party\n\n- not a list' };
    expect(santaMessage('ready', { subject: 's', body: 'At {party}.' }, exchange, odd, URL).html).not.toContain('<li>not a list');
  });

  it('NulCharacters_AreDropped', () => {
    expect(cleanWording({ subject: 'a\u0000b', body: 'c\u0000d' })).toEqual({ subject: 'ab', body: 'cd' });
  });

  it('DefaultJoinEmail_SaysTheBudgetAndTheParty', () => {
    const m = santaMessage('join', null, exchange, party, URL);
    expect([m.text.includes('Gift budget: $20–$25.'), m.text.includes('at the Holiday Party on Sun, Dec 13')]).toEqual([true, true]);
  });

  it('DefaultJoinEmail_LeavesOutTheRevealLine_WhenNoRevealDayIsSet', () => {
    expect(santaMessage('join', null, { ...exchange, revealAt: null }, party, URL).text).not.toContain('Matches come out');
  });

  it('SavedWording_IsWhatGoesOut', () => {
    const m = santaMessage('ready', { subject: 'Ho ho ho', body: 'Budget {budget}.\n\n{button}' }, exchange, party, URL);
    expect([m.subject, m.text.split('\n')[2]]).toEqual(['Ho ho ho', 'Budget $20–$25.']);
  });

  it('SavedWording_AlwaysCarriesTheSignInLink', () => {
    expect(santaMessage('join', { subject: 's', body: 'Nothing else.' }, exchange, party, URL).html).toContain(URL);
  });
});
