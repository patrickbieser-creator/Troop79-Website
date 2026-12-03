'use client';

/**
 * The one post editor (Plans/Completed/Posts-Admin-UX.md step 5, Posts Phase 4e): every post, dated or not, is edited here, on
 * the workbench's Post tab, and a new post starts here (/admin/posts/new). It replaces the news editor and the
 * workbench's entry form. Sections: 1 Story · 2 Date & place · 3 Placement, under the sticky EditBar, with the live
 * preview beside them. "+ Add a date" opens the date fields in place and saves with Save (no page change); "Remove
 * the date" does the reverse while nothing hangs off the date. Rules: lib/post-form; writes: ./save-post.
 */
import { useEffect, useRef, useState, useTransition } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import type { AuthorRole, Media } from '@/lib/supabase/types';
import type { CalendarCategoryRow } from '@/lib/calendar-categories';
import { dateOfIso } from '@/lib/article-publish';
import { postFormProblems, parsePostForm, placementOf, type HomePlacement, type PostField } from '@/lib/post-form';
import { ADD_DATE_EVENT } from '@/lib/post-growth';
import { adminPostHref } from '@/lib/post-paths';
import { MediaPicker } from '../news/_components/media-picker';
import { DatePickerField } from '../_components/date-picker-field';
import { MarkdownPreview, MarkdownSource, type MarkdownEditorHandle } from '../_components/markdown-split-pane';
import { useMarkdownBlockTools } from '../_components/markdown-block-tools';
import { useDraftSnapshot, SaveProblem } from '../_components/save-state';
import { EditBar } from '../_components/edit-bar';
import { SegmentedControl } from '../_components/segmented-control';
import { ActionsMenu, type ActionsMenuOption } from '../_components/actions-menu';
import { Dialog, DialogActions, DialogBody, DialogHeader } from '../_components/dialog';
import { Button } from '../../_components/button';
import { FormSection } from '../../_components/form-panel';
import marks from '../_components/save-state.module.css';
import articleStyles from '../news/articles/[id]/article-editor.module.css';
import styles from './post-form.module.css';
import { savePost, publishPost, unpublishPost } from './save-post';
import { archivePost, deletePost, unarchivePost } from './actions';

/** The post as the editor loads it (calendar_entries + its hero). */
export interface PostFormRow {
  id: number;
  slug: string;
  title: string;
  status: 'draft' | 'published' | 'pending';
  archived_at: string | null;
  /** The money bucket: let go when the date is removed (a story has none). */
  bucket_id?: number | null;
  published_at: string | null;
  is_dated: boolean;
  category: string;
  description: string | null;
  details_md: string | null;
  hero_media: Media | null;
  show_hero: boolean | null;
  author_name: string | null;
  author_role: AuthorRole | null;
  auto_archive_at: string | null;
  entry_date: string;
  end_date: string | null;
  start_time: string | null;
  end_time: string | null;
  day_note: string | null;
  location: string | null;
  on_calendar: boolean;
  home_placement: 'none' | 'headline' | 'other_news';
  promo_start: string | null;
  promo_end: string | null;
}

interface Props {
  /** null: a new post. */
  post: PostFormRow | null;
  categories: CalendarCategoryRow[];
  /** What hangs off the date (posts_dependents), or null. Remove the date is refused while there is any. */
  dependents: string | null;
  /** A new post opened from "New event with a date" (or an old Add Event link) starts with the date fields open. */
  startDated?: boolean;
  /** Where the saved post stands on the home page today ("Card 4 of 9 in In Other News today."); null for a new post. */
  homePlace?: string | null;
}

const hhmm = (t: string | null) => (t ? t.slice(0, 5) : '');

/** Where focus goes for each problem (the field's input id). */
const FIELD_ID: Record<PostField, string> = {
  title: 'post-title',
  category: 'post-category',
  entryDate: 'post-date',
  endDate: 'post-end-date',
  startTime: 'post-start',
  endTime: 'post-end',
  promoEnd: 'post-promo-end'
};

export function PostForm({ post, categories, dependents, startDated = false, homePlace = null }: Props) {
  const router = useRouter();
  const isNew = !post;
  const published = post?.status === 'published';
  const slugFixed = post?.published_at != null;

  const [title, setTitle] = useState(post?.title ?? '');
  const [body, setBody] = useState(post?.details_md ?? '');
  const [summary, setSummary] = useState(post?.description ?? '');
  const [hero, setHero] = useState<Media | null>(post?.hero_media ?? null);
  const [showHero, setShowHero] = useState(post?.show_hero ?? true);
  const [category, setCategory] = useState(post?.category ?? '');
  const [authorRole, setAuthorRole] = useState<AuthorRole>(post?.author_role ?? 'leader');
  const [authorName, setAuthorName] = useState(post?.author_name ?? '');
  const [publishedOn, setPublishedOn] = useState(dateOfIso(post?.published_at));
  const [slug, setSlug] = useState(post?.slug ?? '');
  const [isDated, setIsDated] = useState(post ? post.is_dated : startDated);
  const [entryDate, setEntryDate] = useState(post?.is_dated ? post.entry_date : '');
  const [endDate, setEndDate] = useState(post?.end_date ?? '');
  const [startTime, setStartTime] = useState(hhmm(post?.start_time ?? null));
  const [endTime, setEndTime] = useState(hhmm(post?.end_time ?? null));
  const [dayNote, setDayNote] = useState(post?.day_note ?? '');
  const [location, setLocation] = useState(post?.location ?? '');
  const [onCalendar, setOnCalendar] = useState(post ? post.on_calendar || !post.is_dated : true);
  const [home, setHome] = useState<HomePlacement>(post ? placementOf(post) : 'none');
  const [promoStart, setPromoStart] = useState(post?.promo_start ?? '');
  const [promoEnd, setPromoEnd] = useState(post?.promo_end ?? '');
  const [autoArchiveAt, setAutoArchiveAt] = useState(post?.auto_archive_at ?? '');

  const draft = {
    title, body, summary, hero: hero?.id ?? null, showHero, category, authorRole, authorName, publishedOn, slug, isDated,
    entryDate, endDate, startTime, endTime, dayNote, location, onCalendar, home, promoStart, promoEnd, autoArchiveAt
  };
  const { dirty, markSaved, saved } = useDraftSnapshot(draft);

  const [tried, setTried] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [heroPicking, setHeroPicking] = useState(false);
  const [pending, start] = useTransition();
  const bodyRef = useRef<MarkdownEditorHandle>(null);
  const blockTools = useMarkdownBlockTools(bodyRef);
  const deleteRef = useRef<HTMLDialogElement>(null);
  const [del, setDel] = useState<{ phase: 'checking' | 'confirm' | 'blocked'; message: string } | null>(null);

  // The growth strip's "+ Add a date": open the date fields here and bring them into view.
  const dateRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const open = () => {
      if (post?.status === 'pending') return;
      setIsDated(true);
      setOnCalendar(true);
      requestAnimationFrame(() => dateRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' }));
    };
    window.addEventListener(ADD_DATE_EVENT, open);
    return () => window.removeEventListener(ADD_DATE_EVENT, open);
  }, [post?.status]);

  const meetingCategory = categories.find((c) => c.label === category)?.behavior === 'meeting';
  // Placement words: a story is a headline or in the feed by itself (decision 6).
  const homeOptions: { value: HomePlacement; label: string }[] = isDated
    ? [
        { value: 'headline', label: 'Headline' },
        { value: 'other', label: 'In Other News' },
        { value: 'none', label: 'Not on the home page' }
      ]
    : [
        { value: 'headline', label: 'Headline' },
        { value: 'other', label: 'In the news feed' }
      ];

  function formData(): FormData {
    const fd = new FormData();
    const set = (k: string, v: string) => fd.set(k, v);
    set('title', title);
    set('body', body);
    set('summary', summary);
    set('hero_media_id', hero ? String(hero.id) : '');
    set('show_hero', showHero ? '1' : '0');
    set('category', category);
    set('author_role', authorRole);
    set('author_name', authorName);
    set('published_on', publishedOn);
    set('slug', slugFixed ? '' : slug === post?.slug ? '' : slug);
    set('is_dated', isDated ? '1' : '');
    set('entry_date', entryDate);
    set('end_date', endDate);
    set('start_time', startTime);
    set('end_time', endTime);
    set('day_note', dayNote);
    set('location', location);
    set('on_calendar', onCalendar ? '1' : '0');
    set('home', isDated || home !== 'none' ? home : 'other');
    set('promo_start', promoStart);
    set('promo_end', promoEnd);
    set('auto_archive_at', autoArchiveAt);
    return fd;
  }

  const problems = postFormProblems(parsePostForm(formData()));
  const bad = (field: PostField) => (tried ? problems.find((p) => p.field === field) : undefined);

  function discard() {
    setTitle(saved.title); setBody(saved.body); setSummary(saved.summary);
    setHero(saved.hero == null ? null : hero?.id === saved.hero ? hero : (post?.hero_media ?? null));
    setShowHero(saved.showHero); setCategory(saved.category); setAuthorRole(saved.authorRole); setAuthorName(saved.authorName);
    setPublishedOn(saved.publishedOn); setSlug(saved.slug); setIsDated(saved.isDated); setEntryDate(saved.entryDate);
    setEndDate(saved.endDate); setStartTime(saved.startTime); setEndTime(saved.endTime); setDayNote(saved.dayNote);
    setLocation(saved.location); setOnCalendar(saved.onCalendar); setHome(saved.home); setPromoStart(saved.promoStart);
    setPromoEnd(saved.promoEnd); setAutoArchiveAt(saved.autoArchiveAt);
    setTried(false); setError(null);
  }

  function save() {
    setError(null);
    start(async () => {
      const res = await savePost(post?.id ?? null, formData());
      if (!res.ok || !res.id) return setError(res.error ?? 'Could not save.');
      setTried(false);
      if (isNew) {
        markSaved();
        return router.push(adminPostHref(res.id));
      }
      markSaved();
      router.refresh();
    });
  }

  function run(action: () => Promise<{ ok: boolean; error?: string }>, then?: () => void) {
    setError(null);
    start(async () => {
      const res = await action();
      if (!res.ok) return setError(res.error ?? 'That didn’t work.');
      if (then) then();
      else router.refresh();
    });
  }

  function askDelete() {
    if (!post) return;
    setDel({ phase: 'checking', message: '' });
    deleteRef.current?.showModal();
    start(async () => {
      const res = await deletePost(post.id, false);
      if (res.archiveInstead) return setDel({ phase: 'blocked', message: res.error ?? '' });
      if (res.needsConfirm) return setDel({ phase: 'confirm', message: res.consequence ?? '' });
      deleteRef.current?.close();
      setDel(null);
      setError(res.error ?? 'Delete failed.');
    });
  }

  const more: ActionsMenuOption[] = post
    ? [
        ...(published ? [{ value: 'unpublish', label: 'Back to a draft' }] : []),
        post.archived_at ? { value: 'unarchive', label: 'Unarchive' } : { value: 'archive', label: 'Archive' },
        { value: 'delete', label: 'Delete…' }
      ]
    : [];
  function onMore(v: string) {
    if (!post) return;
    if (v === 'unpublish') run(() => unpublishPost(post.id));
    else if (v === 'archive') run(() => archivePost(post.id));
    else if (v === 'unarchive') run(() => unarchivePost(post.id));
    else if (v === 'delete') askDelete();
  }

  // One primary: Save while dirty (the EditBar's), Publish once saved (D-332).
  const publishLabel = post?.status === 'pending' ? 'Approve & publish' : 'Publish';
  const right = (
    <>
      {post && !published && !dirty && (
        <Button variant="primary" disabled={pending} onClick={() => run(() => publishPost(post.id))}>
          {publishLabel}
        </Button>
      )}
      {more.length > 0 && <ActionsMenu options={more} onAction={onMore} placeholder="More actions…" ariaLabel="More actions" disabled={pending} />}
    </>
  );

  const removeRefusal = dependents
    ? `This post still has ${dependents}, so it keeps its date.`
    : meetingCategory
      ? 'The meeting category needs a date. Change the category first.'
      : null;

  return (
    <>
      <EditBar
        dirty={dirty}
        pending={pending}
        onSave={save}
        onDiscard={discard}
        saveLabel={isNew ? 'Save draft' : undefined}
        savedLabel={isNew ? 'Save draft' : undefined}
        blocked={problems.length > 0}
        onBlocked={() => {
          setTried(true);
          // Move focus to the first field that needs fixing (D-331).
          const id = FIELD_ID[problems[0].field];
          requestAnimationFrame(() => {
            const el = document.getElementById(id);
            el?.scrollIntoView({ block: 'center' });
            el?.focus();
          });
        }}
        status={
          tried && problems.length > 0 ? (
            <SaveProblem reason={problems[0].message} more={problems.length - 1} />
          ) : error ? (
            <span className={styles.error} role="alert">{error}</span>
          ) : undefined
        }
        cleanStatus={isNew ? 'Nothing written yet' : published ? 'Published · all changes saved' : 'Draft · all changes saved'}
        right={right}
        ariaLabel="Save the post"
      />

      <div className={articleStyles.editorShell}>
        <div className={articleStyles.editorPane}>
          <FormSection num={1} title="Story">
            <div className={articleStyles.field}>
              <label className="adminLabel" htmlFor="post-title">Title</label>
              <input
                id="post-title"
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                aria-invalid={bad('title') ? true : undefined}
                className={bad('title') ? marks.bad : undefined}
              />
              {bad('title') && <p className={marks.badNote}>The post needs a title.</p>}
            </div>
            <div className={articleStyles.field}>
              <label className="adminLabel" htmlFor="post-body">Story</label>
              <MarkdownSource
                id="post-body"
                ref={bodyRef}
                value={body}
                onChange={setBody}
                textareaClassName={articleStyles.mdTextarea}
                placeholder="Write the post in markdown…"
                ariaLabel="Story markdown source"
                cheatSheet
                toolbar={blockTools.toolbar}
              >
                {blockTools.prompts}
              </MarkdownSource>
            </div>
            <div className={articleStyles.field}>
              <label className="adminLabel" htmlFor="post-summary">Summary</label>
              <textarea id="post-summary" rows={2} value={summary} onChange={(e) => setSummary(e.target.value)} />
              <div className={articleStyles.hint}>One or two sentences for cards, the home page and search results. Markdown links work.</div>
            </div>
            <div className={articleStyles.field}>
              <span className="adminLabel">Picture</span>
              {hero && (
                <div className={articleStyles.heroPreview}>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={hero.cdn_url} alt="" className={articleStyles.heroImg} />
                </div>
              )}
              <div className={articleStyles.heroActions}>
                <Button onClick={() => setHeroPicking(true)}>{hero ? 'Change picture' : 'Choose a picture'}</Button>
                {hero && (
                  <Button size="sm" onClick={() => setHero(null)}>
                    Remove
                  </Button>
                )}
              </div>
              {hero && (
                <label className={styles.check}>
                  <input type="checkbox" checked={showHero} onChange={(e) => setShowHero(e.target.checked)} /> Show at the top of the post
                  <span className={articleStyles.hint}> Cards and link previews use it either way.</span>
                </label>
              )}
            </div>
            <div className={articleStyles.fieldRow}>
              <div className={articleStyles.field}>
                <label className="adminLabel" htmlFor="post-category">Category</label>
                <select
                  id="post-category"
                  value={category}
                  onChange={(e) => setCategory(e.target.value)}
                  className={bad('category') ? marks.bad : undefined}
                  aria-invalid={bad('category') ? true : undefined}
                >
                  <option value="">Scout News (no category)</option>
                  {categories.map((c) => (
                    <option key={c.label} value={c.label}>
                      {c.label}
                    </option>
                  ))}
                </select>
                {bad('category') && <p className={marks.badNote}>Pick a category: it sets the calendar color and which tabs open.</p>}
              </div>
              <div className={articleStyles.field}>
                <span className="adminLabel">Written by a</span>
                <SegmentedControl
                  name="post-author-role"
                  label="Written by a"
                  value={authorRole}
                  options={[
                    { value: 'leader', label: 'Leader' },
                    { value: 'scout', label: 'Scout' }
                  ]}
                  onChange={setAuthorRole}
                />
              </div>
            </div>
            <div className={articleStyles.fieldRow}>
              <div className={articleStyles.field}>
                <label className="adminLabel" htmlFor="post-byline">Byline</label>
                <input id="post-byline" type="text" value={authorName} onChange={(e) => setAuthorName(e.target.value)} />
                <div className={articleStyles.hint}>{isNew ? 'Blank credits you.' : 'Blank keeps the current byline.'}</div>
              </div>
              <div className={articleStyles.field}>
                <label className="adminLabel" htmlFor="post-published-on">Published on</label>
                <DatePickerField id="post-published-on" value={publishedOn} onChange={setPublishedOn} />
                <div className={articleStyles.hint}>{published ? 'Change it to backdate.' : 'Blank stamps the day it’s published.'}</div>
              </div>
            </div>
            <div className={articleStyles.field}>
              <label className="adminLabel" htmlFor="post-slug">Web address</label>
              <div className={articleStyles.slugRow}>
                <span className={articleStyles.slugPrefix}>/posts/</span>
                <input
                  id="post-slug"
                  type="text"
                  value={slug}
                  onChange={(e) => setSlug(e.target.value)}
                  readOnly={slugFixed}
                  placeholder="made-from-the-title"
                />
              </div>
              <div className={articleStyles.hint}>
                {slugFixed
                  ? 'Fixed: the post has been published, and shared links use it.'
                  : 'Made from the title until the post is published, then it stays put.'}
              </div>
            </div>
          </FormSection>

          <div ref={dateRef} />
          <FormSection num={2} title="Date & place">
            {!isDated ? (
              <div className={styles.addDate}>
                <Button
                  variant="quiet"
                  disabled={post?.status === 'pending'}
                  onClick={() => {
                    setIsDated(true);
                    if (!saved.isDated) setOnCalendar(true);
                  }}
                >
                  + Add a date
                </Button>
                <p className={articleStyles.hint}>
                  {post?.status === 'pending'
                    ? 'Approve the proposal first: a proposal is a story until a leader publishes it.'
                    : 'A date puts the post on the calendar and opens Signup, Agenda and Roll Call. It saves with Save.'}
                </p>
              </div>
            ) : (
              <>
                <div className={articleStyles.fieldRow}>
                  <div className={articleStyles.field}>
                    <label className="adminLabel" htmlFor="post-date">Date</label>
                    <div className={bad('entryDate') ? marks.bad : undefined}>
                      <DatePickerField id="post-date" value={entryDate} onChange={setEntryDate} />
                    </div>
                    {bad('entryDate') && <p className={marks.badNote}>Pick the date.</p>}
                  </div>
                  <div className={articleStyles.field}>
                    <label className="adminLabel" htmlFor="post-end-date">Last day (optional)</label>
                    <div className={bad('endDate') ? marks.bad : undefined}>
                      <DatePickerField id="post-end-date" value={endDate} onChange={setEndDate} />
                    </div>
                    {bad('endDate') && <p className={marks.badNote}>The last day is before the first day.</p>}
                  </div>
                </div>
                <div className={articleStyles.fieldRow}>
                  <div className={articleStyles.field}>
                    <label className="adminLabel" htmlFor="post-start">Starts (optional)</label>
                    <input
                      id="post-start"
                      type="time"
                      value={startTime}
                      onChange={(e) => setStartTime(e.target.value)}
                      className={bad('startTime') ? marks.bad : undefined}
                      aria-invalid={bad('startTime') ? true : undefined}
                    />
                    {bad('startTime') && <p className={marks.badNote}>The start time looks wrong.</p>}
                  </div>
                  <div className={articleStyles.field}>
                    <label className="adminLabel" htmlFor="post-end">Ends (optional)</label>
                    <input
                      id="post-end"
                      type="time"
                      value={endTime}
                      onChange={(e) => setEndTime(e.target.value)}
                      className={bad('endTime') ? marks.bad : undefined}
                      aria-invalid={bad('endTime') ? true : undefined}
                    />
                    {bad('endTime') && <p className={marks.badNote}>The end time looks wrong.</p>}
                  </div>
                </div>
                <div className={articleStyles.field}>
                  <label className="adminLabel" htmlFor="post-day-note">Day note (optional)</label>
                  <input id="post-day-note" type="text" value={dayNote} onChange={(e) => setDayNote(e.target.value)} />
                </div>
                <div className={articleStyles.field}>
                  <label className="adminLabel" htmlFor="post-location">Place</label>
                  <input id="post-location" type="text" value={location} onChange={(e) => setLocation(e.target.value)} />
                </div>
                <label className={styles.check}>
                  <input type="checkbox" checked={onCalendar} onChange={(e) => setOnCalendar(e.target.checked)} /> On the troop calendar
                  <span className={articleStyles.hint}> Off keeps it to its page and the feed: never the calendar grid or the .ics feed.</span>
                </label>
                <div className={styles.addDate}>
                  <Button
                    variant="quiet"
                    disabled={saved.isDated && removeRefusal != null}
                    onClick={() => {
                      setIsDated(false);
                      if (home === 'none') setHome('other');
                    }}
                  >
                    Remove the date
                  </Button>
                  {saved.isDated && removeRefusal && <p className={articleStyles.hint}>{removeRefusal}</p>}
                  {saved.isDated && !removeRefusal && post?.bucket_id != null && (
                    <p className={articleStyles.hint}>Removing the date also lets go of its money bucket.</p>
                  )}
                </div>
              </>
            )}
          </FormSection>

          <FormSection num={3} title="Placement">
            <div className={articleStyles.field}>
              <span className="adminLabel">Home page</span>
              <SegmentedControl name="post-home" label="Home page" value={home === 'none' && !isDated ? 'other' : home} options={homeOptions} onChange={setHome} />
              {/* Read-only (B30): the order itself is arranged in one place, the Posts list's panel. Said only while
                  the placement shown is the saved one, so it never describes a change not yet saved. */}
              {homePlace && post && home === placementOf(post) && (
                <p className={articleStyles.hint}>
                  {homePlace}{' '}
                  <Link href="/admin/posts#front-page-order">Arrange the whole front page ›</Link>
                </p>
              )}
            </div>
            {(!isDated || home !== 'none') && (
              <div className={articleStyles.fieldRow}>
                <div className={articleStyles.field}>
                  <label className="adminLabel" htmlFor="post-promo-start">Show from (optional)</label>
                  <DatePickerField id="post-promo-start" value={promoStart} onChange={setPromoStart} />
                </div>
                <div className={articleStyles.field}>
                  <label className="adminLabel" htmlFor="post-promo-end">Show until (optional)</label>
                  <div className={bad('promoEnd') ? marks.bad : undefined}>
                    <DatePickerField id="post-promo-end" value={promoEnd} onChange={setPromoEnd} />
                  </div>
                  {bad('promoEnd') && <p className={marks.badNote}>Show until is before Show from.</p>}
                </div>
              </div>
            )}
            <div className={articleStyles.field}>
              <label className="adminLabel" htmlFor="post-archive-on">Archive on (optional)</label>
              <DatePickerField id="post-archive-on" value={autoArchiveAt} onChange={setAutoArchiveAt} />
              <div className={articleStyles.hint}>Hidden from the lists and the home page from this day; its page still works.</div>
            </div>
          </FormSection>
        </div>

        <MarkdownPreview
          className={articleStyles.previewPane}
          value={body}
          title={title || 'Untitled post'}
          onEditBlock={blockTools.onEditBlock}
          emptyNote="Nothing written yet. The preview fills in as you type."
        />
      </div>

      {heroPicking && (
        <MediaPicker
          mode="single"
          onClose={() => setHeroPicking(false)}
          onInsert={(media) => {
            setHero(media[0] ?? null);
            setHeroPicking(false);
          }}
        />
      )}
      {blockTools.pickers}

      <Dialog ref={deleteRef} danger={del?.phase !== 'blocked'} onClose={() => setDel(null)}>
        <DialogHeader title={`Delete “${post?.title ?? ''}”?`} />
        <DialogBody>
          <p>{del?.phase === 'checking' ? 'Checking what this post holds…' : del?.message}</p>
        </DialogBody>
        <DialogActions>
          <Button variant="secondary" onClick={() => deleteRef.current?.close()}>
            Cancel
          </Button>
          {del?.phase === 'blocked' && post ? (
            <Button variant="primary" onClick={() => run(() => archivePost(post.id), () => (deleteRef.current?.close(), router.refresh()))}>
              Archive it instead
            </Button>
          ) : (
            <Button
              variant="dangerSolid"
              disabled={del?.phase !== 'confirm' || pending}
              onClick={() => post && run(() => deletePost(post.id, true), () => router.push('/admin/posts'))}
            >
              Delete post
            </Button>
          )}
        </DialogActions>
      </Dialog>
    </>
  );
}

