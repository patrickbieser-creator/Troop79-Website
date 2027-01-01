import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { EventSummary } from '../src/lib/article-body/EventSummary';
import { spellOutLinks } from '../src/lib/article-body/excerpt-text';

/** An event's Summary takes links (Patrick, 2027-01-01) and otherwise prints as typed. */
const show = (text: string) => render(<EventSummary text={text} className="x" />).container;

describe('EventSummary', () => {
  it('Visitor_SeesClickableLink_WhenSummaryHasMarkdownLink', () => {
    show('Sign up here:  [Pottery Sign up](https://www.troop-79.com/posts/troop-meeting-2027-01-03/signup)');
    expect(screen.getByRole('link', { name: 'Pottery Sign up' }).getAttribute('href')).toBe(
      'https://www.troop-79.com/posts/troop-meeting-2027-01-03/signup'
    );
  });

  it('Visitor_SeesClickableLink_WhenSummaryHasBareAddress', () => {
    show('See https://www.troop-79.com/planner');
    expect(screen.getByRole('link').getAttribute('href')).toBe('https://www.troop-79.com/planner');
  });

  it('Visitor_SeesBlankLines_WhenSummaryHasParagraphs', () => {
    expect(show('One.\r\n\r\nTwo.\r\nThree.').textContent).toBe('One.\n\nTwo.\nThree.');
  });

  it.each(['- Lunch\n- Water', '1. Lunch\n2. Water', '# 7 is our site', '> note', 'Bring:\n---\nLunch', '1) Lunch', 'Ages <12 & up', 'a | b\n- | -\n1 | 2', 'Lunch\n    Water'])(
    'Visitor_SeesTextAsTyped_WhenSummaryLooksLikeBlockMarkdown: %j',
    (text) => {
      expect(show(text).textContent!.replace(/\n +/g, '\n')).toBe(text.replace(/\n +/g, '\n'));
    }
  );

  it('Visitor_SeesOneParagraph_WhenSummaryHasSeveral', () => {
    expect(show('One.\n\nTwo.').querySelectorAll('p').length).toBe(1);
  });

  it('Visitor_SeesNoScriptLink_WhenHrefIsJavascript', () => {
    show('[bad](javascript:alert(1))');
    expect(screen.queryByRole('link')?.getAttribute('href') ?? '').not.toContain('javascript');
  });

  it('Visitor_SeesClickableLink_WhenLinkWasTypedWithThePictureMark', () => {
    show('Sign up here:  ![Pottery Sign up](https://www.troop-79.com/x)');
    expect(screen.getByRole('link', { name: 'Pottery Sign up' }).getAttribute('href')).toBe('https://www.troop-79.com/x');
  });

  it('Visitor_SeesExclamationPoint_WhenItEndsTheWordBeforeALink', () => {
    expect(show('Hurry![Sign up](https://www.troop-79.com/x)').textContent).toBe('Hurry!Sign up');
  });
});

describe('spellOutLinks — the subscribed calendar', () => {
  it('Subscriber_SeesWordsAndAddress_WhenSummaryHasLink', () => {
    expect(spellOutLinks('Go:\n[Sign up](https://www.troop-79.com/x).')).toBe('Go:\nSign up: https://www.troop-79.com/x.');
  });

  it('Subscriber_SeesNull_WhenThereIsNoSummary', () => {
    expect(spellOutLinks(null)).toBeNull();
  });
});
