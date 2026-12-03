import { requireCapability } from '@/lib/require-capability';
import { loadCalendarCategories } from '@/lib/calendar';
import { PageTitle } from '../../_components/page-title';
import { PostForm } from '../post-form';

export const metadata = { title: 'New post — Troop 79' };

/**
 * A new post (Plans/Completed/Posts-Admin-UX.md step 5): title and story first, in the one post editor. "+ Add a date" in the
 * form makes it a dated post; ?do=dated (old Add Event links and the registry's shortcut) starts with the date open.
 * The first Save creates a draft and opens it in its editor, where Signup, Agenda and Roll Call are.
 */
export default async function NewPostPage({ searchParams }: { searchParams: Promise<{ do?: string }> }) {
  await requireCapability('posts.write');
  const [sp, categories] = await Promise.all([searchParams, loadCalendarCategories()]);
  return (
    <>
      <PageTitle back={{ label: 'Posts', href: '/admin/posts' }} title="New post" sub="Write the story first. A date, a signup and an agenda can come later." />
      <PostForm post={null} categories={categories} dependents={null} startDated={sp.do === 'dated'} />
    </>
  );
}
