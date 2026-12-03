import { permanentRedirect } from 'next/navigation';
import { withQuery } from '@/lib/post-paths';

/** The old news index. News & Events lives at /posts now (Plans/Completed/Posts.md, Phase 3); ?page and ?archive come along. */
export default async function OldNewsIndex({
  searchParams
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  permanentRedirect(withQuery('/posts', await searchParams));
}
