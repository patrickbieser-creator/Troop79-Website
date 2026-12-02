import { revalidatePath } from 'next/cache';
import { POST_PAGE_ROUTES } from '@/lib/post-paths';

/** Flush every public post page and signup page (Posts, Phase 2). See POST_PAGE_ROUTES. */
export function revalidatePostPages(): void {
  for (const route of POST_PAGE_ROUTES) revalidatePath(route, 'page');
}
