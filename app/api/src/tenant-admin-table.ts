// Pure helpers for the platform-admin tenant table: expiry windows, filters, sorts.
// Counts come from Call (calls) and BookingLog (appointments = result «booked»).

export type TenantAdminSort =
  | 'expiresAsc'
  | 'expiresDesc'
  | 'callsDesc'
  | 'callsAsc'
  | 'appointmentsDesc'
  | 'appointmentsAsc'
  | 'nameAsc'
  | 'createdAsc';

export type TenantAdminFilter = {
  q?: string;
  /** Only tenants whose expiresAt is in the past (or access marked expired). */
  expiredOnly?: boolean;
  /** Only tenants that expire within N days from now (and are not already expired). */
  expiringDays?: number | null;
  minCalls?: number | null;
  maxCalls?: number | null;
  minAppointments?: number | null;
  maxAppointments?: number | null;
  sort?: TenantAdminSort;
};

export type TenantAdminStatsRow = {
  id: string;
  name: string;
  slug: string;
  expiresAt?: Date | string | null;
  expired?: boolean;
  callCount?: number;
  appointmentCount?: number;
  createdAt?: Date | string | null;
};

const DAY_MS = 86400e3;

export function msUntilExpiry(expiresAt: Date | string | null | undefined, now = Date.now()): number | null {
  if (!expiresAt) return null;
  const t = new Date(expiresAt).getTime();
  if (Number.isNaN(t)) return null;
  return t - now;
}

/** soon (<7d), warn (<30d), expired, ok, none */
export function expiryTone(expiresAt: Date | string | null | undefined, expiredFlag?: boolean, now = Date.now()):
  'expired' | 'soon' | 'warn' | 'ok' | 'none' {
  if (expiredFlag) return 'expired';
  const ms = msUntilExpiry(expiresAt, now);
  if (ms == null) return 'none';
  if (ms < 0) return 'expired';
  if (ms <= 7 * DAY_MS) return 'soon';
  if (ms <= 30 * DAY_MS) return 'warn';
  return 'ok';
}

function normQ(s: string) {
  return String(s || '').trim().toLowerCase();
}

export function filterTenantAdminRows<T extends TenantAdminStatsRow>(
  rows: T[],
  opts: TenantAdminFilter = {},
  now = Date.now(),
): T[] {
  const q = normQ(opts.q || '');
  const expiredOnly = !!opts.expiredOnly;
  const expiringDays = opts.expiringDays != null && opts.expiringDays > 0 ? Math.floor(opts.expiringDays) : null;
  const minCalls = opts.minCalls != null && opts.minCalls >= 0 ? Number(opts.minCalls) : null;
  const maxCalls = opts.maxCalls != null && opts.maxCalls >= 0 ? Number(opts.maxCalls) : null;
  const minAppt = opts.minAppointments != null && opts.minAppointments >= 0 ? Number(opts.minAppointments) : null;
  const maxAppt = opts.maxAppointments != null && opts.maxAppointments >= 0 ? Number(opts.maxAppointments) : null;

  let out = rows.filter(t => {
    if (q) {
      const hay = `${t.name || ''} ${t.slug || ''}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    const ms = msUntilExpiry(t.expiresAt, now);
    const isExpired = !!t.expired || (ms != null && ms < 0);
    if (expiredOnly && !isExpired) return false;
    if (expiringDays != null) {
      if (isExpired || ms == null) return false;
      if (ms > expiringDays * DAY_MS) return false;
    }
    const calls = Number(t.callCount) || 0;
    const appts = Number(t.appointmentCount) || 0;
    if (minCalls != null && calls < minCalls) return false;
    if (maxCalls != null && calls > maxCalls) return false;
    if (minAppt != null && appts < minAppt) return false;
    if (maxAppt != null && appts > maxAppt) return false;
    return true;
  });

  const sort = opts.sort || 'expiresAsc';
  const expKey = (t: T) => {
    const ms = msUntilExpiry(t.expiresAt, now);
    // null expiry sorts last for ascending «nearest first»
    return ms == null ? Number.POSITIVE_INFINITY : ms;
  };
  out = [...out].sort((a, b) => {
    switch (sort) {
      case 'expiresDesc':
        return expKey(b) - expKey(a);
      case 'callsDesc':
        return (Number(b.callCount) || 0) - (Number(a.callCount) || 0);
      case 'callsAsc':
        return (Number(a.callCount) || 0) - (Number(b.callCount) || 0);
      case 'appointmentsDesc':
        return (Number(b.appointmentCount) || 0) - (Number(a.appointmentCount) || 0);
      case 'appointmentsAsc':
        return (Number(a.appointmentCount) || 0) - (Number(b.appointmentCount) || 0);
      case 'nameAsc':
        return String(a.name || '').localeCompare(String(b.name || ''), 'fa');
      case 'createdAsc': {
        const ca = a.createdAt ? new Date(a.createdAt).getTime() : 0;
        const cb = b.createdAt ? new Date(b.createdAt).getTime() : 0;
        return ca - cb;
      }
      case 'expiresAsc':
      default:
        return expKey(a) - expKey(b);
    }
  });
  return out;
}

/** Merge Prisma groupBy count maps into a number lookup. */
export function countMapFromGroup(
  rows: { tenantId: string | null; _count: { _all: number } }[],
): Map<string, number> {
  const m = new Map<string, number>();
  for (const r of rows) {
    if (!r.tenantId) continue;
    m.set(r.tenantId, r._count._all);
  }
  return m;
}

export function maxDateMapFromGroup(
  rows: { tenantId: string | null; _max: { startedAt?: Date | null; at?: Date | null } }[],
  field: 'startedAt' | 'at',
): Map<string, Date> {
  const m = new Map<string, Date>();
  for (const r of rows) {
    if (!r.tenantId) continue;
    const v = field === 'startedAt' ? r._max.startedAt : r._max.at;
    if (v) m.set(r.tenantId, v);
  }
  return m;
}

export function laterDate(a?: Date | null, b?: Date | null): Date | null {
  if (!a) return b || null;
  if (!b) return a;
  return a.getTime() >= b.getTime() ? a : b;
}
