/**
 * Wreath sale — the loaders behind Admin › Finance › Wreath Sale. Service-role client passed in; every caller has
 * already passed requireCapability('finance.manage'). Unlike lib/wreaths/public.ts these DO carry customer details
 * and unit costs: this is the treasurer's view.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { roseOrder, type RoseRow } from './rules';
import { noteAuthorName } from './order-note';
import { fetchAllRows } from '@/lib/supabase/paginate';

export interface AdminSale {
  id: number;
  year: number;
  status: 'draft' | 'open' | 'closed';
  round1Cutoff: string;
  round2Cutoff: string;
  distributionDate: string | null;
  distributionWindow: string;
  distributionPlace: string;
  deliveryZipPrefix: string;
  deliveryFee: number;
  deliveryFreeAt: number;
  feePercent: number;
  feeFixed: number;
  scoutShare: number;
  /** The credited scout's share of an order's cash donation, after its part of the card fee (W-3). */
  donationShare: number;
  /** Up to five addresses copied on every new order's confirmation (Settings › Order copies). */
  orderCc: string[];
}

export interface AdminItem {
  id: number;
  catalogNumber: number;
  name: string;
  size: string;
  description: string;
  price: number;
  unitCost: number;
  imageUrl: string | null;
  donatable: boolean;
  active: boolean;
}

export interface AdminSeller {
  id: number;
  personId: number;
  name: string;
  slug: string | null;
  active: boolean;
  orders: number;
  /** The scout's wreath goal (items); null = none. */
  goal: number | null;
  deliveryMessage: string | null;
}

export interface AdminOrderLine {
  itemId: number;
  label: string;
  catalogNumber: number;
  quantity: number;
  donated: boolean;
  amount: number;
  /** Snapshots at order time; with quantity they give the order's profit (lib/wreaths/my-orders). */
  unitPrice: number;
  unitCost: number;
}

export interface AdminOrder {
  id: number;
  orderNumber: string;
  placedAt: string;
  round: 1 | 2;
  source: 'scout_link' | 'store' | 'paper';
  fulfillment: 'scout' | 'pickup' | 'delivery' | 'none';
  creditedPersonId: number | null;
  creditedName: string;
  deliveringPersonId: number | null;
  customerName: string;
  customerEmail: string;
  customerPhone: string;
  customerAddress: string;
  customerCity: string;
  customerZip: string;
  outsideAreaRelative: boolean;
  itemsSubtotal: number;
  deliveryFee: number;
  feeCovered: number;
  gift: number;
  total: number;
  paymentStatus: 'unpaid' | 'paid' | 'refunded';
  paidMethod: string | null;
  paidAt: string | null;
  /** What the order totalled when it was marked paid (a later reassign can change the total). */
  paidAmount: number | null;
  status: 'placed' | 'cancelled';
  /** Card payments (Release B): Stripe's fee once settled, when a full refund landed, and why a card payment needs
   *  returning (it hit a cancelled order, an order paid another way, or the wrong amount) — null when nothing to do. */
  stripeFee: number | null;
  refundedAt: string | null;
  needsRefund: string | null;
  /** A card payment was started on this order (Stripe Checkout opened at least once). With an unpaid order it reads
   *  "Card not finished": the customer left Stripe without paying (2026-10-16). */
  cardStarted: boolean;
  lines: AdminOrderLine[];
  /** Scout-entered orders: who typed it in (the scout or a parent), whether the scout says they hold the money, and the notes. */
  enteredByPersonId: number | null;
  enteredByName: string | null;
  collectedByScout: boolean;
  paymentNote: string;
  customerNote: string;
  /** The troop-only order note (W-1): never on a customer page or email. '' = none; by/at describe the last edit. */
  orderNote: string;
  orderNoteBy: string | null;
  orderNoteAt: string | null;
}

export interface AuditEntry {
  id: number;
  occurredAt: string;
  actor: string;
  action: string;
  summary: string;
  changes: { field: string; from: string; to: string }[];
}

const one = <T>(v: T | T[] | null | undefined): T | null => (Array.isArray(v) ? (v[0] ?? null) : (v ?? null));

/** The sale the admin works on: the most recent year (`saleId` pins one, for the tests). */
export async function loadAdminSale(sb: SupabaseClient, saleId?: number): Promise<AdminSale | null> {
  const base = sb.from('wreath_sales').select('*');
  const { data } = await (saleId == null ? base.order('year', { ascending: false }).limit(1) : base.eq('id', saleId));
  const r = ((data ?? []) as Record<string, unknown>[])[0];
  if (!r) return null;
  return {
    id: r.id as number,
    year: r.year as number,
    status: r.status as AdminSale['status'],
    round1Cutoff: r.round1_cutoff as string,
    round2Cutoff: r.round2_cutoff as string,
    distributionDate: (r.distribution_date as string | null) ?? null,
    distributionWindow: r.distribution_window as string,
    distributionPlace: r.distribution_place as string,
    deliveryZipPrefix: r.delivery_zip_prefix as string,
    deliveryFee: Number(r.delivery_fee),
    deliveryFreeAt: Number(r.delivery_free_at),
    feePercent: Number(r.fee_percent),
    feeFixed: Number(r.fee_fixed),
    scoutShare: Number(r.scout_share),
    donationShare: r.donation_scout_share == null ? 0.15 : Number(r.donation_scout_share),
    orderCc: Array.isArray(r.order_cc) ? (r.order_cc as string[]) : []
  };
}

/**
 * Is the current sale open? One narrow select (status only) for Home's card grid, which orders the Wreath Sale card
 * by season. Same "current sale" rule as loadAdminSale (latest year); no sale at all reads as not open.
 */
export async function loadWreathSaleOpen(sb: SupabaseClient): Promise<boolean> {
  const { data } = await sb.from('wreath_sales').select('status').order('year', { ascending: false }).limit(1);
  return ((data ?? []) as { status: string }[])[0]?.status === 'open';
}

export async function loadAdminItems(sb: SupabaseClient, saleId: number): Promise<AdminItem[]> {
  const { data } = await sb.from('wreath_items').select('*').eq('sale_id', saleId).order('sort_order').order('catalog_number');
  return ((data ?? []) as Record<string, unknown>[]).map((r) => ({
    id: r.id as number,
    catalogNumber: r.catalog_number as number,
    name: r.name as string,
    size: r.size as string,
    description: r.description as string,
    price: Number(r.price),
    unitCost: Number(r.unit_cost),
    imageUrl: (r.image_url as string | null) ?? null,
    donatable: r.donatable as boolean,
    active: r.active as boolean
  }));
}

export async function loadAdminSellers(sb: SupabaseClient, saleId: number): Promise<AdminSeller[]> {
  const [{ data: sellers }, { data: counts }] = await Promise.all([
    sb.from('wreath_sellers').select('id, person_id, slug, active, goal, delivery_message, people:person_id(display_name)').eq('sale_id', saleId),
    sb.from('wreath_orders').select('credited_person_id').eq('sale_id', saleId).eq('status', 'placed').not('credited_person_id', 'is', null)
  ]);
  const perPerson = new Map<number, number>();
  for (const c of (counts ?? []) as { credited_person_id: number }[]) perPerson.set(c.credited_person_id, (perPerson.get(c.credited_person_id) ?? 0) + 1);
  return ((sellers ?? []) as unknown as { id: number; person_id: number; slug: string | null; active: boolean; goal: number | null; delivery_message: string | null; people: { display_name: string } | { display_name: string }[] | null }[])
    .map((s) => ({
      id: s.id,
      personId: s.person_id,
      name: one(s.people)?.display_name ?? `Person ${s.person_id}`,
      slug: s.slug,
      active: s.active,
      orders: perPerson.get(s.person_id) ?? 0,
      goal: s.goal,
      deliveryMessage: s.delivery_message
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** Active scouts on the roster who are not yet sellers in this sale — the "Add a seller" picker. */
export async function loadSellerCandidates(sb: SupabaseClient, saleId: number): Promise<{ personId: number; name: string; firstName: string; lastName: string }[]> {
  const [{ data: scouts }, { data: taken }] = await Promise.all([
    sb.from('scouts').select('person_id, first_name, last_name, display_name').eq('active', true).not('person_id', 'is', null),
    sb.from('wreath_sellers').select('person_id').eq('sale_id', saleId)
  ]);
  const have = new Set(((taken ?? []) as { person_id: number }[]).map((t) => t.person_id));
  return ((scouts ?? []) as { person_id: number; first_name: string; last_name: string; display_name: string }[])
    .filter((s) => !have.has(s.person_id))
    .map((s) => ({ personId: s.person_id, name: s.display_name, firstName: s.first_name, lastName: s.last_name }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * Every order in a sale, or — with `involving` — only those credited to or delivered by one of those people (the
 * Members "My wreath orders" page, which then strips the customer details it may not show).
 */
export async function loadAdminOrders(sb: SupabaseClient, saleId: number, opts: { involving?: number[] } = {}): Promise<AdminOrder[]> {
  if (opts.involving && opts.involving.length === 0) return [];
  const ids = opts.involving?.join(',');
  // Paged past PostgREST's 1000-row cap (fetchAllRows): the Dashboard and the Reconciliation total every order.
  const page = (from: number, to: number) => {
    let q = sb
      .from('wreath_orders')
      .select('*, credited:credited_person_id(display_name), entered:entered_by_person_id(display_name), note_by:order_note_updated_by_person_id(first_name, last_name), wreath_order_lines(item_id, quantity, donated, unit_price, unit_cost, wreath_items(catalog_number, name, size))')
      .eq('sale_id', saleId);
    if (ids) q = q.or(`credited_person_id.in.(${ids}),delivering_person_id.in.(${ids})`);
    return q.order('placed_at', { ascending: false }).order('id', { ascending: false }).range(from, to);
  };
  const data = await fetchAllRows<Record<string, any>>(page); // eslint-disable-line @typescript-eslint/no-explicit-any
  return data.map((r) => ({
    id: r.id,
    orderNumber: r.order_number,
    placedAt: r.placed_at,
    round: r.round,
    source: r.source,
    fulfillment: r.fulfillment,
    creditedPersonId: r.credited_person_id,
    creditedName: one(r.credited)?.display_name ?? 'Troop store',
    deliveringPersonId: r.delivering_person_id,
    customerName: r.customer_name,
    customerEmail: r.customer_email ?? '',
    customerPhone: r.customer_phone ?? '',
    customerAddress: r.customer_address ?? '',
    customerCity: r.customer_city ?? '',
    customerZip: r.customer_zip ?? '',
    outsideAreaRelative: r.outside_area_relative,
    itemsSubtotal: Number(r.items_subtotal),
    deliveryFee: Number(r.delivery_fee),
    feeCovered: Number(r.fee_covered),
    gift: Number(r.gift),
    total: Number(r.total),
    paymentStatus: r.payment_status,
    paidMethod: r.paid_method,
    paidAt: r.paid_at,
    paidAmount: r.paid_amount == null ? null : Number(r.paid_amount),
    status: r.status,
    stripeFee: r.stripe_fee == null ? null : Number(r.stripe_fee),
    refundedAt: r.refunded_at ?? null,
    needsRefund: r.needs_refund ?? null,
    cardStarted: Number(r.stripe_checkout_count ?? 0) > 0,
    enteredByPersonId: r.entered_by_person_id ?? null,
    enteredByName: one(r.entered)?.display_name ?? null,
    collectedByScout: r.collected_by_scout === true,
    paymentNote: r.payment_note ?? '',
    customerNote: r.customer_note ?? '',
    orderNote: r.order_note ?? '',
    orderNoteBy: one(r.note_by) ? noteAuthorName(one(r.note_by).first_name, one(r.note_by).last_name) : null,
    orderNoteAt: r.order_note_updated_at ?? null,
    lines: (r.wreath_order_lines as Record<string, any>[]).map((l) => { // eslint-disable-line @typescript-eslint/no-explicit-any
      const it = one(l.wreath_items) as { catalog_number: number; name: string; size: string } | null;
      return {
        itemId: l.item_id,
        label: it ? `${it.size ? it.size + ' ' : ''}${it.name}` : 'Item',
        catalogNumber: it?.catalog_number ?? 0,
        quantity: l.quantity,
        donated: l.donated,
        amount: Math.round(Number(l.unit_price) * l.quantity * 100) / 100,
        unitPrice: Number(l.unit_price),
        unitCost: Number(l.unit_cost)
      };
    })
  }));
}

/** The audit trail of every order in a sale (Mark paid, Reassign, cancel), newest first, keyed by order id. */
export async function loadOrderHistory(sb: SupabaseClient, orderIds: number[]): Promise<Map<number, AuditEntry[]>> {
  const out = new Map<number, AuditEntry[]>();
  if (orderIds.length === 0) return out;
  const { data } = await sb
    .from('audit_log')
    .select('id, occurred_at, actor_label, action, summary, details, entity_id')
    .eq('area', 'wreaths')
    .eq('entity_type', 'wreath_order')
    .in('entity_id', orderIds.map(String))
    .order('id', { ascending: false });
  for (const r of (data ?? []) as { id: number; occurred_at: string; actor_label: string; action: string; summary: string; details: unknown; entity_id: string }[]) {
    const list = Array.isArray(r.details) ? (r.details as { field: string; from: string; to: string }[]) : [];
    const entry: AuditEntry = { id: r.id, occurredAt: r.occurred_at, actor: r.actor_label, action: r.action, summary: r.summary, changes: list };
    const key = Number(r.entity_id);
    out.set(key, [...(out.get(key) ?? []), entry]);
  }
  return out;
}

export interface AdminRoseRow extends RoseRow {
  name: string;
  size: string;
  /** The item's cost from Rose and its sell price in the catalog today. */
  unitCost: number;
  unitPrice: number;
}

/** Wreaths to order from Rose, per catalog number: round 1 is the initial order, round 2 the changes. Cancelled orders do not count. */
export async function loadRoseOrder(sb: SupabaseClient, saleId: number): Promise<AdminRoseRow[]> {
  const { data } = await sb
    .from('wreath_order_lines')
    .select('quantity, unit_price, unit_cost, wreath_items!inner(catalog_number, name, size, price, unit_cost), wreath_orders!inner(round, status, sale_id)')
    .eq('wreath_orders.sale_id', saleId)
    .eq('wreath_orders.status', 'placed');
  type Item = { catalog_number: number; name: string; size: string; price: number | string; unit_cost: number | string };
  const rows = (data ?? []) as unknown as {
    quantity: number;
    unit_price: number | string;
    unit_cost: number | string;
    wreath_items: Item | Item[];
    wreath_orders: { round: number } | { round: number }[];
  }[];
  const items = new Map<number, { name: string; size: string; unitCost: number; unitPrice: number }>();
  const flat = rows.map((r) => {
    const it = one(r.wreath_items)!;
    items.set(it.catalog_number, { name: it.name, size: it.size, unitCost: Number(it.unit_cost), unitPrice: Number(it.price) });
    return { catalogNumber: it.catalog_number, round: one(r.wreath_orders)!.round, quantity: r.quantity, unitPrice: Number(r.unit_price), unitCost: Number(r.unit_cost) };
  });
  return roseOrder(flat).map((r) => ({ ...r, ...items.get(r.catalogNumber)! }));
}
