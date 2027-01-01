import { Fragment } from 'react';
import Markdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import styles from './article-excerpt.module.css';

/**
 * An event's or meeting's Summary where it prints in full (home headline,
 * post page): links, bold and italic work, as in a story's excerpt
 * (ArticleExcerpt). Everything else stays as the leader typed it. These are
 * plain-text notes with line breaks, "- bring a lunch" lines and the like, so
 * block markdown is switched off and blank lines are kept for the caller's
 * `white-space: pre-line`.
 */
const ALLOWED = ['p', 'a', 'strong', 'em', 'del', 'code'];

const BLOCKS_OFF = [
  'blockQuote', 'codeFenced', 'codeIndented', 'definition', 'gfmFootnoteDefinition', 'headingAtx',
  'htmlFlow', 'htmlText', 'list', 'setextUnderline', 'table', 'thematicBreak'
];

function inlineOnly(this: { data(): object }) {
  const data = this.data() as { micromarkExtensions?: unknown[] };
  (data.micromarkExtensions ??= []).push({ disable: { null: BLOCKS_OFF } });
}

/**
 * A summary holds no pictures, so a link typed with the picture mark ("![Sign up](…)", Patrick, 2027-01-01) is still a
 * link. "Hurry![Sign up](…)" keeps its exclamation point.
 */
const linkNotPicture = (text: string) => text.replace(/(\w?)!(?=\[[^\]\n]+\]\()/g, (_, word: string) => (word ? `${word}\\!` : ''));

const components: Components = { p: ({ children }) => <>{children}</> };

export function EventSummary({ text, className }: { text: string; className: string }) {
  const paragraphs = linkNotPicture(text.trim().replace(/\r\n?/g, '\n')).split(/\n[ \t]*\n\s*/);
  return (
    <p className={`${className} ${styles.excerpt}`}>
      {paragraphs.map((paragraph, i) => (
        <Fragment key={i}>
          {i > 0 && '\n\n'}
          <Markdown remarkPlugins={[remarkGfm, inlineOnly]} allowedElements={ALLOWED} unwrapDisallowed components={components}>
            {paragraph}
          </Markdown>
        </Fragment>
      ))}
    </p>
  );
}
