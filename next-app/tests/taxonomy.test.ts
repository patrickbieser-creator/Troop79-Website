import { describe, it, expect } from 'vitest';
import { adminClient } from './helpers/admin-client';

/**
 * ONE taxonomy (Patrick, 2026-08-21: "One taxonomy for both, please"):
 * calendar_categories is the vocabulary for events, photo albums, news
 * articles (article_categories) and — optionally — library resources. The
 * old tags/article_tags are gone. Requires local Supabase.
 */
describe('one taxonomy — schema (db)', () => {
  it('CalendarCategories_CarryAGeneratedSlug_ThatTracksTheLabel', async () => {
    const admin = adminClient();
    const label = 'ZZVITEST Taxonomy Probe / One';
    try {
      const ins = await admin.from('calendar_categories').insert({ label, color: '#6d7580', sort_order: 9990 });
      expect(ins.error).toBeNull();
      const { data } = await admin.from('calendar_categories').select('slug').eq('label', label).single();
      expect(data?.slug).toBe('zzvitest-taxonomy-probe-one');
      const up = await admin.from('calendar_categories').update({ label: label + ' Two' }).eq('label', label);
      expect(up.error).toBeNull();
      const { data: after } = await admin.from('calendar_categories').select('slug').eq('label', label + ' Two').single();
      expect(after?.slug).toBe('zzvitest-taxonomy-probe-one-two');
    } finally {
      await admin.from('calendar_categories').delete().like('label', 'ZZVITEST Taxonomy Probe%');
    }
  });

  // Posts Phase 3: a story is an undated post with ONE category (decision 3) — calendar_entries.category, the same FK
  // events use. article_categories is read-only until Phase 6 drops it.
  it('AStorysCategory_RenamesCascade_AndDeleteIsBlockedWhileInUse', async () => {
    const admin = adminClient();
    const label = 'ZZVITEST Taxonomy Cat';
    let postId: number | null = null;
    try {
      await admin.from('calendar_categories').insert({ label, color: '#6d7580', sort_order: 9991 });
      const { data: post, error: postErr } = await admin
        .from('calendar_entries')
        .insert({ entry_date: '2001-02-03', is_dated: false, on_calendar: false, category: label, title: 'ZZVITEST taxonomy story' })
        .select('id')
        .single();
      expect(postErr).toBeNull();
      postId = post!.id;

      // delete of an in-use category is refused (restrict)
      const del = await admin.from('calendar_categories').delete().eq('label', label);
      expect(del.error).not.toBeNull();

      // rename cascades to the story
      await admin.from('calendar_categories').update({ label: label + ' Renamed' }).eq('label', label);
      const { data: row } = await admin.from('calendar_entries').select('category').eq('id', postId).single();
      expect(row?.category).toBe(label + ' Renamed');
    } finally {
      if (postId) await admin.from('calendar_entries').delete().eq('id', postId);
      await admin.from('calendar_categories').delete().like('label', 'ZZVITEST Taxonomy Cat%');
    }
  });

  it('TagsTables_AreGone', async () => {
    const admin = adminClient();
    const { error } = await admin.from('tags').select('id').limit(1);
    expect(error).not.toBeNull();
  });

  it('LibraryResources_CanCarryACategory', async () => {
    const admin = adminClient();
    const { error } = await admin.from('library_resources').select('id, category_label').limit(1);
    expect(error).toBeNull();
  });
});
