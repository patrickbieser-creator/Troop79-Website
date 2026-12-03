'use client';

/**
 * Client-side specimen wrappers for /admin/styleguide/admin. The styleguide page
 * is a server component, so it can't pass handler props (onAction/onSelect)
 * to client components — these thin wrappers supply inert handlers instead.
 * Display-only: nothing here appears outside the styleguide.
 */
import { ActionsMenu } from '../../_components/actions-menu';
import { SortHeader, useSortable } from '../../_components/use-sortable';
import { SearchField, useTableSearch } from '../../_components/search-field';
import { AdminCombobox, type ComboOption } from '../../_components/admin-combobox';
import { BucketPicker } from '../../_components/bucket-picker';
import { SchoolCombobox } from '../../_components/school-combobox';
import type { School } from '@/lib/schools';
import type { Bucket } from '@/lib/buckets';
import { GearPicker } from '../../library/menu-monster/gear-picker';
import { AdminNumberBox } from '../../../_components/admin-number-box';
import { AdminAddRow } from '../../library/menu-monster/admin-add-row';
import type { GearItem } from '@/lib/menu-monster/gear';
import { useState } from 'react';
import { Button } from '../../../_components/button';
import { DangerConfirm } from '../../library/menu-monster/danger-confirm';

const SORT_ROWS = [
  { name: 'Violet Babby', nights: 12 },
  { name: 'Jack Porter', nights: 21 },
  { name: 'Oscar Belle', nights: 7 }
];

export function SortHeaderSpecimen() {
  const { sorted, sortKey, sortDir, toggle } = useSortable<
    (typeof SORT_ROWS)[number],
    'name' | 'nights'
  >(SORT_ROWS, (row, key) => row[key], null);
  return (
    <table style={{ borderCollapse: 'collapse', minWidth: 280 }}>
      <thead>
        <tr>
          <SortHeader label="Scout" colKey="name" sortKey={sortKey} sortDir={sortDir} toggle={toggle} />
          <SortHeader label="Nights" colKey="nights" sortKey={sortKey} sortDir={sortDir} toggle={toggle} align="right" />
        </tr>
      </thead>
      <tbody>
        {sorted.map((r) => (
          <tr key={r.name}>
            <td style={{ padding: '4px 10px 4px 0' }}>{r.name}</td>
            <td style={{ padding: '4px 0', textAlign: 'right' }}>{r.nights}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function ActionsMenuSpecimen() {
  return (
    <>
      <ActionsMenu
        ariaLabel="Sample actions"
        options={[
          { value: 'record', label: 'Record a transaction' },
          { value: 'export', label: 'Export CSV (backup)' }
        ]}
        onAction={() => {}}
      />{' '}
      {/* compact: a row's ⋯ menu stays narrow however long its options (Posts list, 2026-12-02). */}
      <ActionsMenu
        ariaLabel="Sample row actions"
        placeholder="⋯"
        compact
        options={[
          { value: 'home', label: 'Put on the home page' },
          { value: 'delete', label: 'Delete…' }
        ]}
        onAction={() => {}}
      />
    </>
  );
}

/** The list search, live: three names, filter them. */
const SEARCH_ROWS = [{ name: 'Avery Scout' }, { name: 'Blake Bieser' }, { name: 'Casey Okafor' }];
const searchFields = (r: { name: string }) => [r.name];
export function SearchFieldSpecimen() {
  const { q, setQ, visible } = useTableSearch(SEARCH_ROWS, searchFields);
  return (
    <div>
      <SearchField value={q} onChange={setQ} label="Search scouts" />
      <ul>
        {visible.map((r) => (
          <li key={r.name}>{r.name}</li>
        ))}
      </ul>
    </div>
  );
}

const GEAR_SAMPLE: GearItem[] = ['Camp stove', 'Cutting board', 'Dutch oven (12 in)', 'Griddle', 'Ladle', 'Long tongs', 'Skillet', 'Spatula'].map((name, id) => ({
  id: id + 1,
  name,
  home: 'trailer',
  perPerson: false,
  retiredAt: null
}));

/** Gear Picker: starts with two items so the chips, the count dial and the remove are all on show. */
export function GearPickerSpecimen() {
  const [gear, setGear] = useState<string[]>(['Skillet × 2', 'Spatula']);
  return <GearPicker gear={gear} list={GEAR_SAMPLE} onChange={setGear} />;
}

/** Gear Picker, no-match state: typed text that is not on the list is marked in place and says what to do. */
export function GearPickerNoMatchSpecimen() {
  const [gear, setGear] = useState<string[]>([]);
  return <GearPicker gear={gear} list={GEAR_SAMPLE} onChange={setGear} initialQuery="heavy aluminum foil" />;
}

/** DangerConfirm: a destructive control's confirm, naming the consequence. Opens from a demo button. */
export function DangerConfirmSpecimen() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="danger" size="sm" onClick={() => setOpen(true)}>
        Remove brand…
      </Button>
      {open && (
        <DangerConfirm
          title="Remove Rice Chex?"
          sub="Menus that chose it go back to any brand; its prices are kept in the price history."
          confirmLabel="Remove brand"
          onCancel={() => setOpen(false)}
          onConfirm={() => setOpen(false)}
        />
      )}
    </>
  );
}

const COMBO_SAMPLE: ComboOption[] = [
  { value: 'bread', label: 'Bread', detail: 'Bakery', keywords: ['slice', 'slices'] },
  { value: 'flour', label: 'All purpose flour', detail: 'Dry goods', keywords: ['cup', 'cups'] },
  { value: 'almond-flour', label: 'Almond flour', detail: 'Dry goods', keywords: ['cup', 'cups'] },
  { value: 'eggs', label: 'Eggs', detail: 'Dairy', keywords: ['egg', 'eggs'] }
];

/** Combobox: starts on a pick so the clear × shows; type "flou" to filter. */
export function ComboboxSpecimen() {
  const [value, setValue] = useState('flour');
  return <AdminCombobox id="sg-combobox" label="Ingredient" options={COMBO_SAMPLE} value={value} onChange={setValue} />;
}

/** Combobox, marked: the red outline + aria-invalid a blocked Save leaves on an empty pick. */
export function ComboboxInvalidSpecimen() {
  const [value, setValue] = useState('');
  return <AdminCombobox id="sg-combobox-bad" label="Ingredient (marked)" options={COMBO_SAMPLE} value={value} invalid onChange={setValue} />;
}

/** Add row: a quiet link at rest; tap opens the combobox search with a Cancel at the right end; picking closes it. */
export function AdminAddRowSpecimen() {
  const [open, setOpen] = useState<string | null>(null);
  const [picked, setPicked] = useState<string[]>([]);
  return (
    <div>
      {picked.length > 0 && <p>Added (specimen): {picked.join(', ')}</p>}
      <AdminAddRow
        open={open}
        onOpenChange={(id) => setOpen(id)}
        actions={[
          {
            id: 'ingredient',
            label: 'Ingredient',
            content: (
              <AdminCombobox
                id="sg-add-row"
                label="Add an ingredient (specimen)"
                options={COMBO_SAMPLE}
                value=""
                onChange={(v) => {
                  if (!v) return;
                  setPicked((p) => [...p, COMBO_SAMPLE.find((o) => o.value === v)?.label ?? v]);
                  setOpen(null);
                }}
              />
            )
          }
        ]}
      />
    </div>
  );
}

/** Number box: a plain input that commits on blur/Enter and clamps (here 1 to 9). */
export function AdminNumberBoxSpecimen() {
  const [n, setN] = useState(2);
  return (
    <AdminNumberBox id="sg-number-box" value={n} min={1} max={9} ariaLabel="Count (specimen)" onCommit={setN} />
  );
}

const BUCKET_SAMPLE: Bucket[] = [
  { id: 1, name: "Summer Camp '26", isEvent: true, lastUsed: '2026-09-15' },
  { id: 2, name: "Summer Camp '27", isEvent: true, lastUsed: '2026-08-11' },
  { id: 3, name: 'Dividends', isEvent: false, lastUsed: '2026-07-31' },
  { id: 4, name: "Wreaths '26", isEvent: false, lastUsed: '2026-10-16' }
];

/** Bucket picker: pick, or walk the two-step "+ New bucket…" (its create only pretends here). */
const SCHOOL_SAMPLE: School[] = [
  { id: 1, name: 'Shorewood High School', short_name: null, active: true },
  { id: 2, name: 'Shorewood Intermediate School', short_name: 'SIS', active: true },
  { id: 3, name: 'Rufus King High School', short_name: null, active: true },
  { id: 4, name: 'Reagan High School', short_name: null, active: true },
  { id: 5, name: 'Old Closed Academy', short_name: null, active: false }
];

/** School picker: the Combobox with highlight, ▾ and "+ Add “…” as a new school" (this specimen's Add only pretends). */
export function SchoolComboboxSpecimen() {
  const [value, setValue] = useState<number | null>(2);
  return (
    <SchoolCombobox
      id="sg-school"
      schools={SCHOOL_SAMPLE}
      value={value}
      onChange={(id) => setValue(id)}
      onAddSchool={async (name) => ({ ok: true, school: { id: 100 + name.length, name, short_name: null, active: true } })}
    />
  );
}

/** A scout whose school was hidden: it still shows as the value, but is not offered. */
export function SchoolComboboxHiddenSpecimen() {
  const [value, setValue] = useState<number | null>(5);
  return <SchoolCombobox id="sg-school-hidden" label="School (hidden)" schools={SCHOOL_SAMPLE} value={value} onChange={(id) => setValue(id)} onAddSchool={async () => ({ ok: false, error: 'specimen' })} />;
}

export function BucketPickerSpecimen() {
  const [value, setValue] = useState<number | null>(4);
  return (
    <BucketPicker
      id="sg-bucket"
      label="Bucket"
      buckets={BUCKET_SAMPLE}
      value={value}
      onChange={setValue}
      canCreate
      createBucket={async (name) => ({ ok: true, bucket: { id: 100 + name.length, name, isEvent: false, lastUsed: null } })}
    />
  );
}
