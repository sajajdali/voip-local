// Multi-tenant admin: tenants + DID pool 31985000…31985999 + feature flags + access matrix.
import { BadRequestException, Body, Controller, Delete, ForbiddenException, Get, Injectable, Param, Post, Put, Query } from '@nestjs/common';
import * as bcrypt from 'bcryptjs';
import { AllowPaywall, CurrentUser, Me, Roles, forgetUser, isSuperAdmin } from './auth';
import { ConfigStore } from './config';
import { Action, Perms, cleanPerms, rolePerms } from './perms';
import { PrismaService } from './prisma.service';
import {
  DEFAULT_TENANT_FEATURES, DID_POOL_MAX, DID_POOL_MIN, DID_POOL_PREFIX, FEATURE_SECTIONS, PLAN_PERIODS, TENANT_FEATURE_LABELS,
  cleanFeatures, cleanPlanPeriod, didFromSuffix, extendExpiry, isPoolDid, normalizePoolDid, planLabel, tenantAccess, type TenantFeatures,
} from './tenant-scope';
import {
  DEFAULT_STORAGE_MB, DEFAULT_STORAGE_PACKAGES, STORAGE_PACKAGES_KEY,
  cleanStoragePackages, storageSnapshot, tenantUsedBytes,
  type StoragePackage,
} from './tenant-storage';
import { resyncTenantOutbound, syncDidOutbound } from './tenant-outbound';
import {
  countMapFromGroup, laterDate, maxDateMapFromGroup,
} from './tenant-admin-table';
import { seedTenantBookingDefaults } from './booking';
import { seedTenantDefaults } from './tenant-defaults';

export {
  filterTenantAdminRows, expiryTone, msUntilExpiry,
  type TenantAdminFilter, type TenantAdminSort,
} from './tenant-admin-table';

export { DID_POOL_MIN, DID_POOL_MAX, DID_POOL_PREFIX, isPoolDid, normalizePoolDid };

/** Digits → Persian numerals for admin-facing messages. */
export function faDid(s: any) {
  return String(s ?? '').replace(/\d/g, d => '۰۱۲۳۴۵۶۷۸۹'[Number(d)]);
}

/**
 * Clear Persian error when a DID is already bound to another tenant/user.
 * Include the number (Persian digits). Used by create / assign / shsms activate / did-check.
 */
export function didAlreadyAssignedMessage(did: string) {
  return `این شماره ${faDid(did)} به کاربری دیگر تخصیص داده شده`;
}

/** Manual DID suffix/assign is disabled; SHSMS activation codes only. */
export const MANUAL_DID_DISABLED_MESSAGE =
  'تخصیص دستی DID غیرفعال است؛ شماره را فقط با کد فعال‌سازی shsms اضافه کنید';

export const MANUAL_DID_DISABLED_ON_CREATE_MESSAGE =
  'تخصیص دستی DID غیرفعال است؛ بعد از ساخت، شماره را فقط با کد فعال‌سازی shsms اضافه کنید';

export function isPrismaUniqueViolation(e: unknown): boolean {
  return !!(e && typeof e === 'object' && (e as any).code === 'P2002');
}

/** Throw BadRequest when `other` is a DidAssignment owned by a different tenant (or same tenant if `allowSame` is false). */
export function throwIfDidTaken(
  other: { tenantId: string } | null | undefined,
  did: string,
  opts?: { selfTenantId?: string; sameTenantMessage?: string },
) {
  if (!other) return;
  if (opts?.selfTenantId && other.tenantId === opts.selfTenantId) {
    throw new BadRequestException(opts.sameTenantMessage || `شماره ${faDid(did)} قبلاً به همین مستأجر تخصیص داده شده`);
  }
  throw new BadRequestException(didAlreadyAssignedMessage(did));
}

/** Insert DidAssignment; map unique-constraint races to the clear Persian error. */
export async function createDidAssignmentSafe(
  db: { didAssignment: { create: (args: any) => Promise<any> } },
  data: { did: string; tenantId: string; userId?: string | null; note?: string | null },
) {
  try {
    return await db.didAssignment.create({ data });
  } catch (e) {
    if (isPrismaUniqueViolation(e)) throw new BadRequestException(didAlreadyAssignedMessage(data.did));
    throw e;
  }
}

export function slugify(name: string) {
  const base = String(name || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9\u0600-\u06FF]+/gi, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40) || 'tenant';
  return base.replace(/[^\w-]/g, 't') || 'tenant';
}

export { isSuperAdmin };

/** Default perms for a tenant-admin account (no platform-only sections). Feature flags strip disabled sections. */
export function tenantAdminPerms(features?: TenantFeatures | null): Perms {
  const f = cleanFeatures(features);
  const base: Perms = cleanPerms({
    ...rolePerms('supervisor'),
    vext: ['view', 'add', 'edit', 'delete'] as Action[],
    vtrunk: ['view', 'add', 'edit', 'delete'] as Action[],
    vqueue: ['view', 'add', 'edit', 'delete'] as Action[],
    vivr: ['view', 'add', 'edit', 'delete'] as Action[],
    vsound: ['view', 'add', 'edit', 'delete'] as Action[],
    vroute: ['view', 'add', 'edit', 'delete'] as Action[],
    vtime: ['view', 'add', 'edit', 'delete'] as Action[],
    vring: ['view', 'add', 'edit', 'delete'] as Action[],
    vfollow: ['view', 'add', 'edit', 'delete'] as Action[],
    vblack: ['view', 'add', 'edit', 'delete'] as Action[],
    vsurvey: ['view', 'edit'] as Action[],
    vvm: ['view', 'edit'] as Action[],
    vbook: ['view', 'edit'] as Action[],
    bookings: ['view', 'edit'] as Action[],
    vout: ['view'] as Action[],
    users: ['view', 'add', 'edit', 'delete'] as Action[],
    // Integrations / AI (tenant-scoped settings; gated by feature flags below)
    vai: ['view', 'edit'] as Action[],
    ai: ['view', 'edit'] as Action[],
    coach: ['view'] as Action[],
    vagent: ['view', 'edit'] as Action[],
    aiconv: ['view'] as Action[],
    vcrm: ['view', 'edit'] as Action[],
    vapi: ['view', 'edit'] as Action[],
    vsms: ['view', 'edit'] as Action[],
  });
  for (const [feat, sections] of Object.entries(FEATURE_SECTIONS) as [keyof TenantFeatures, string[]][]) {
    if (f[feat]) continue;
    for (const s of sections) delete base[s];
  }
  return base;
}

@Injectable()
export class TenantsService {
  constructor(private db: PrismaService, private store: ConfigStore) {}

  async didsOf(tenantId: string): Promise<string[]> {
    const rows = await this.db.didAssignment.findMany({ where: { tenantId }, select: { did: true } });
    return rows.map(r => r.did);
  }

  async didRoutes() {
    const rows = await this.db.didAssignment.findMany({
      include: { tenant: { select: { id: true, name: true, active: true, defaultDest: true } } },
      orderBy: { did: 'asc' },
    });
    return rows
      .filter(r => r.tenant.active && r.tenant.defaultDest)
      .map(r => ({ did: r.did, tenantId: r.tenant.id, dest: r.tenant.defaultDest, name: r.tenant.name }));
  }

  async reapply() {
    return this.store.applyAll();
  }

  /** Invalidate cached tenant VoIP collections after DID/outbound sync. */
  resetTenantCache(tenantId: string) {
    this.store.resetTenant(tenantId);
  }

  /** True when trunk is only an empty logical shsms placeholder (no activated DID). */
  isEmptyShsmsPlaceholder(t: any): boolean {
    if (!t) return false;
    const isShsms = t.id === 'tshsms' || String(t.name || '').toLowerCase() === 'shsms' || t.type === 'SHSMS' || String(t.prov || '').toLowerCase() === 'shsms';
    if (!isShsms) return false;
    const didDigits = String(t.did || '').replace(/\D/g, '');
    if (didDigits) return false;
    const activated = Array.isArray(t.activated) ? t.activated : [];
    return !activated.some((x: any) => x && String(x.did || '').replace(/\D/g, ''));
  }

  /** Drop a DID from shsms trunk card history (tenant and/or platform). Non-fatal. */
  async stripDidFromShsmsTrunks(did: string, me: Me, tenantId?: string | null) {
    const scopes: Array<{ tenantId: string | null }> = [];
    if (tenantId) scopes.push({ tenantId });
    // Legacy bug wrote activation meta on platform trunks when admin activated for a tenant.
    if (isSuperAdmin(me)) scopes.push({ tenantId: null });
    for (const scope of scopes) {
      try {
        const cfg = scope.tenantId ? await this.store.tenantAll(scope.tenantId) : await this.store.all();
        let trunks: any[] = Array.isArray(cfg.trunks) ? cfg.trunks.map((t: any) => ({ ...t })) : [];
        let changed = false;
        for (const t of trunks) {
          if (!t) continue;
          const isShsms = t.id === 'tshsms' || String(t.name || '').toLowerCase() === 'shsms' || t.type === 'SHSMS';
          if (!isShsms) continue;
          if (Array.isArray(t.activated)) {
            const next = t.activated.filter((x: any) => x && String(x.did || '').replace(/\D/g, '') !== did);
            if (next.length !== t.activated.length) { t.activated = next; changed = true; }
          }
          if (String(t.did || '').replace(/\D/g, '') === did) {
            const first = Array.isArray(t.activated) && t.activated[0] && t.activated[0].did
              ? String(t.activated[0].did)
              : '—';
            t.did = first;
            changed = true;
          }
        }
        // Drop empty shsms placeholders so tenants without numbers don't keep a fake trunk card.
        const pruned = trunks.filter((t) => !this.isEmptyShsmsPlaceholder(t));
        if (pruned.length !== trunks.length) { trunks = pruned; changed = true; }
        if (!changed) continue;
        const saveMe = (scope.tenantId
          ? { ...me, tenantId: scope.tenantId }
          : { ...me, tenantId: null }) as Me;
        await this.store.save('trunks', trunks, saveMe, false);
        if (scope.tenantId) this.resetTenantCache(scope.tenantId);
      } catch { /* non-fatal */ }
    }
  }

  /** Remove leftover empty shsms placeholders when the tenant has no DID assignments. */
  async pruneEmptyShsmsIfNoDids(tenantId: string, me: Me) {
    if (!tenantId) return;
    try {
      const n = await this.db.didAssignment.count({ where: { tenantId } });
      if (n > 0) return;
      const cfg = await this.store.tenantAll(tenantId);
      const trunks: any[] = Array.isArray(cfg.trunks) ? cfg.trunks : [];
      const next = trunks.filter((t) => !this.isEmptyShsmsPlaceholder(t));
      if (next.length === trunks.length) return;
      await this.store.save('trunks', next, { ...me, tenantId } as Me, false);
      this.resetTenantCache(tenantId);
    } catch { /* non-fatal */ }
  }

  async syncOutboundAdd(tenantId: string, did: string, by?: string | null) {
    const list = await syncDidOutbound(this.db, tenantId, did, 'add', by);
    this.store.resetTenant(tenantId);
    return list;
  }

  async syncOutboundRemove(tenantId: string, did: string, by?: string | null) {
    const list = await syncDidOutbound(this.db, tenantId, did, 'remove', by);
    this.store.resetTenant(tenantId);
    return list;
  }

  async resyncOutbound(tenantId: string, by?: string | null) {
    const list = await resyncTenantOutbound(this.db, tenantId, by);
    this.store.resetTenant(tenantId);
    return list;
  }

  async list() {
    // Call = panel CDR rows (tenantId set on inbound/outbound). BookingLog result «booked» = نوبت ثبت‌شده.
    // Storage used bytes are expensive (filesystem walk) — list only exposes quotaMb here.
    const [tenants, dids, users, callGroups, bookedGroups, bookingGroups] = await Promise.all([
      this.db.tenant.findMany({ orderBy: { createdAt: 'asc' } }),
      this.db.didAssignment.findMany({
        orderBy: { did: 'asc' },
        include: { user: { select: { id: true, username: true, name: true } } },
      }),
      this.db.user.findMany({ where: { tenantId: { not: null } }, select: { id: true, username: true, name: true, role: true, active: true, tenantId: true } }),
      this.db.call.groupBy({
        by: ['tenantId'],
        where: { tenantId: { not: null } },
        _count: { _all: true },
        _max: { startedAt: true },
      }),
      this.db.bookingLog.groupBy({
        by: ['tenantId'],
        where: { tenantId: { not: null }, result: 'booked' },
        _count: { _all: true },
      }),
      this.db.bookingLog.groupBy({
        by: ['tenantId'],
        where: { tenantId: { not: null } },
        _count: { _all: true },
        _max: { at: true },
      }),
    ]);
    const callCountBy = countMapFromGroup(callGroups as any);
    const appointmentCountBy = countMapFromGroup(bookedGroups as any);
    const bookingLineCountBy = countMapFromGroup(bookingGroups as any);
    const lastCallBy = maxDateMapFromGroup(callGroups as any, 'startedAt');
    const lastBookingBy = maxDateMapFromGroup(bookingGroups as any, 'at');
    const byTenant = new Map<string, typeof dids>();
    for (const d of dids) {
      const list = byTenant.get(d.tenantId) || [];
      list.push(d);
      byTenant.set(d.tenantId, list);
    }
    const usersBy = new Map<string, typeof users>();
    for (const u of users) {
      if (!u.tenantId) continue;
      const list = usersBy.get(u.tenantId) || [];
      list.push(u);
      usersBy.set(u.tenantId, list);
    }
    const didsByUser = new Map<string, string[]>();
    for (const d of dids) {
      if (!d.userId) continue;
      const list = didsByUser.get(d.userId) || [];
      list.push(d.did);
      didsByUser.set(d.userId, list);
    }
    const assigned = new Set(dids.map(d => d.did));
    const free: string[] = [];
    for (let n = DID_POOL_MIN; n <= DID_POOL_MAX; n++) {
      const s = String(n);
      if (!assigned.has(s)) free.push(s);
    }
    const mapped = tenants.map(t => {
      const access = tenantAccess(t);
      const quotaMb = (t as any).storageQuotaMb ?? DEFAULT_STORAGE_MB;
      const tDids = (byTenant.get(t.id) || []).map(d => ({
        id: d.id,
        did: d.did,
        note: d.note || '',
        userId: d.userId || null,
        username: d.user?.username || null,
        userName: d.user?.name || null,
      }));
      const lastActivityAt = laterDate(lastCallBy.get(t.id) || null, lastBookingBy.get(t.id) || null);
      return {
        ...t,
        features: cleanFeatures(t.features),
        planPeriod: t.planPeriod || '1m',
        planLabel: planLabel(t.planPeriod || '1m'),
        priceToman: t.priceToman || 0,
        expiresAt: t.expiresAt,
        locked: access.locked,
        expired: access.expired,
        accessReason: access.reason,
        accessOk: access.active,
        storageQuotaMb: quotaMb,
        callCount: callCountBy.get(t.id) || 0,
        appointmentCount: appointmentCountBy.get(t.id) || 0,
        bookingLineCount: bookingLineCountBy.get(t.id) || 0,
        lastActivityAt,
        dids: tDids,
        users: (usersBy.get(t.id) || []).map(u => ({
          id: u.id, username: u.username, name: u.name, role: u.role, active: u.active,
          dids: didsByUser.get(u.id) || [],
        })),
      };
    });
    return {
      pool: { prefix: DID_POOL_PREFIX, min: String(DID_POOL_MIN), max: String(DID_POOL_MAX), total: DID_POOL_MAX - DID_POOL_MIN + 1, free: free.length, assigned: assigned.size },
      // freeSample intentionally omitted — tenants must not see the free DID pool list in UI.
      featureDefaults: DEFAULT_TENANT_FEATURES,
      featureLabels: TENANT_FEATURE_LABELS,
      planPeriods: PLAN_PERIODS,
      loginUrl: 'https://voip.s8n.ir',
      statsNote: {
        callCount: 'Call.tenantId groupBy — تماس‌های ثبت‌شده در پنل',
        appointmentCount: 'BookingLog where result=booked — نوبت‌های موفق',
        bookingLineCount: 'همه ردیف‌های BookingLog (خط نوبت‌دهی)',
        storage: 'فقط سهمیه (quotaMb)؛ حجم مصرف‌شده در این لیست محاسبه نمی‌شود',
      },
      tenants: mapped,
    };
  }

  /** Ordered inventory of the whole 31985000…31985999 pool (paginated + filterable). */
  async inventory(opts: { q?: string; status?: string; page?: number; pageSize?: number } = {}) {
    const q = String(opts.q || '').replace(/\D/g, '');
    const status = String(opts.status || 'all'); // all | free | assigned | unassigned-user
    const pageSize = Math.min(200, Math.max(20, Number(opts.pageSize) || 100));
    const page = Math.max(1, Number(opts.page) || 1);
    const rows = await this.db.didAssignment.findMany({
      include: {
        tenant: { select: { id: true, name: true, slug: true } },
        user: { select: { id: true, username: true, name: true } },
      },
    });
    const byDid = new Map(rows.map(r => [r.did, r]));
    const items: any[] = [];
    for (let n = DID_POOL_MIN; n <= DID_POOL_MAX; n++) {
      const did = String(n);
      if (q && !did.includes(q)) continue;
      const row = byDid.get(did);
      const free = !row;
      if (status === 'free' && !free) continue;
      if (status === 'assigned' && free) continue;
      if (status === 'unassigned-user' && (free || row?.userId)) continue;
      items.push(free
        ? { did, free: true, tenantId: null, tenantName: null, tenantSlug: null, userId: null, username: null, userName: null }
        : {
          did, free: false,
          tenantId: row!.tenantId, tenantName: row!.tenant.name, tenantSlug: row!.tenant.slug,
          userId: row!.userId || null, username: row!.user?.username || null, userName: row!.user?.name || null,
        });
    }
    const total = items.length;
    const start = (page - 1) * pageSize;
    const slice = items.slice(start, start + pageSize);
    return {
      pool: { prefix: DID_POOL_PREFIX, min: String(DID_POOL_MIN), max: String(DID_POOL_MAX), total: DID_POOL_MAX - DID_POOL_MIN + 1, assigned: rows.length, free: DID_POOL_MAX - DID_POOL_MIN + 1 - rows.length },
      filter: { q, status, page, pageSize },
      total, pages: Math.max(1, Math.ceil(total / pageSize)),
      items: slice,
    };
  }

  async storageOf(tenantId: string) {
    const t = await this.db.tenant.findUnique({ where: { id: tenantId } });
    if (!t) throw new BadRequestException('مستأجر پیدا نشد');
    const used = await tenantUsedBytes(this.db, tenantId);
    return storageSnapshot((t as any).storageQuotaMb ?? DEFAULT_STORAGE_MB, used);
  }

  /** Dealer (platform admin) catalog of sellable storage packages. */
  async storagePackages(opts: { activeOnly?: boolean } = {}): Promise<StoragePackage[]> {
    const row = await this.db.configEntry.findUnique({ where: { key: STORAGE_PACKAGES_KEY } });
    const list = cleanStoragePackages(row?.data ?? DEFAULT_STORAGE_PACKAGES);
    const pkgs = list.length ? list : DEFAULT_STORAGE_PACKAGES;
    return opts.activeOnly ? pkgs.filter(p => p.active) : pkgs;
  }

  async saveStoragePackages(raw: any, me: Me): Promise<StoragePackage[]> {
    const incoming = Array.isArray(raw) ? raw : Array.isArray(raw?.packages) ? raw.packages : null;
    if (!incoming) throw new BadRequestException('فهرست بسته‌های فضا را ارسال کنید');
    if (incoming.length > 40) throw new BadRequestException('حداکثر ۴۰ بسته می‌توانید تعریف کنید');
    const packages = cleanStoragePackages(incoming);
    if (!packages.length) throw new BadRequestException('حداقل یک بسته فضای معتبر لازم است');
    await this.db.configEntry.upsert({
      where: { key: STORAGE_PACKAGES_KEY },
      create: { key: STORAGE_PACKAGES_KEY, data: { packages } as any, updatedBy: me.id },
      update: { data: { packages } as any, updatedBy: me.id },
    });
    await this.db.auditLog.create({
      data: { userId: me.id, userName: me.name, action: 'storagePackages.save', target: STORAGE_PACKAGES_KEY, detail: { count: packages.length } as any },
    });
    return packages;
  }

  async buyStorage(tenantId: string, opts: {
    gb?: number; packageId?: string; success?: boolean; byUserId?: string; byName?: string; priceToman?: number;
  }) {
    const t = await this.db.tenant.findUnique({ where: { id: tenantId } });
    if (!t) throw new BadRequestException('مستأجر پیدا نشد');

    let gb = Math.max(1, Math.min(100, Math.floor(Number(opts.gb) || 0)));
    let amount = Math.max(0, Math.floor(Number(opts.priceToman) || 0));
    let packageId: string | null = null;
    let packageTitle: string | null = null;

    if (opts.packageId) {
      const pkgs = await this.storagePackages({ activeOnly: true });
      const hit = pkgs.find(p => p.id === String(opts.packageId));
      if (!hit) throw new BadRequestException('بسته فضای انتخاب‌شده پیدا نشد یا غیرفعال است');
      gb = hit.gb;
      amount = hit.priceToman;
      packageId = hit.id;
      packageTitle = hit.title;
    } else {
      gb = Math.max(1, Math.min(100, Math.floor(Number(opts.gb) || 1)));
      // Tenant self-buy without packageId must use catalog price for that size when available.
      if (amount <= 0) {
        const match = (await this.storagePackages({ activeOnly: true })).find(p => p.gb === gb);
        amount = match ? match.priceToman : gb * 100000;
      }
    }

    const period = packageId ? `storage:${packageId}` : `storage+${gb}g`;
    const label = packageTitle || `${gb} گیگابایت`;
    if (opts.success === false) {
      await this.db.tenantPayment.create({
        data: {
          tenantId, amount, period, success: false, simulated: true,
          note: `خرید بسته «${label}» ناموفق (شبیه‌ساز)`, byUserId: opts.byUserId || null, byName: opts.byName || null,
        },
      });
      return { ok: false, message: 'پرداخت ناموفق بود؛ فضا افزایش نیافت', storage: await this.storageOf(tenantId), packages: await this.storagePackages({ activeOnly: true }) };
    }
    const cur = (t as any).storageQuotaMb ?? DEFAULT_STORAGE_MB;
    const next = cur + gb * 1024;
    await this.db.tenant.update({ where: { id: tenantId }, data: { storageQuotaMb: next } as any });
    await this.db.tenantPayment.create({
      data: {
        tenantId, amount, period, success: true, simulated: true,
        note: `خرید بسته «${label}» (شبیه‌ساز) → +${gb}GB · سهمیه ${next} مگابایت`, byUserId: opts.byUserId || null, byName: opts.byName || null,
      },
    });
    forgetUser();
    const storage = await this.storageOf(tenantId);
    return {
      ok: true, addedGb: gb, storageQuotaMb: next, storage, packageId, packageTitle: label,
      message: `بسته «${label}» خریداری شد؛ ${gb} گیگابایت به فضای شما اضافه شد`,
      packages: await this.storagePackages({ activeOnly: true }),
    };
  }

  async applyPayment(tenantId: string, opts: { success: boolean; byUserId?: string; byName?: string; simulated?: boolean; note?: string }) {
    const t = await this.db.tenant.findUnique({ where: { id: tenantId } });
    if (!t) throw new BadRequestException('مستأجر پیدا نشد');
    const period = cleanPlanPeriod(t.planPeriod || '1m');
    const amount = Math.max(0, t.priceToman || 0);
    if (!opts.success) {
      await this.db.tenantPayment.create({
        data: {
          tenantId, amount, period, success: false, simulated: opts.simulated !== false,
          note: opts.note || 'پرداخت ناموفق (شبیه‌ساز)', byUserId: opts.byUserId || null, byName: opts.byName || null,
        },
      });
      return { ok: false, message: 'پرداخت ناموفق بود؛ دسترسی باز نشد' };
    }
    const expiresAt = extendExpiry(t.expiresAt, period);
    await this.db.tenant.update({ where: { id: tenantId }, data: { expiresAt, locked: false, active: true } });
    await this.db.tenantPayment.create({
      data: {
        tenantId, amount, period, success: true, simulated: opts.simulated !== false,
        note: opts.note || 'پرداخت موفق (شبیه‌ساز) — تمدید اشتراک', byUserId: opts.byUserId || null, byName: opts.byName || null,
      },
    });
    forgetUser();
    return { ok: true, expiresAt, period, amount, message: `دسترسی تا ${expiresAt.toISOString()} تمدید شد` };
  }

  /** Admin access matrix: one row per tenant with DIDs, users, features. */
  async matrix() {
    const data = await this.list();
    return {
      pool: data.pool,
      featureDefaults: data.featureDefaults,
      rows: data.tenants.map(t => ({
        id: t.id,
        name: t.name,
        slug: t.slug,
        active: t.active,
        defaultDest: t.defaultDest,
        features: t.features,
        didCount: t.dids.length,
        dids: t.dids.map((d: any) => d.did),
        userCount: t.users.length,
        users: t.users,
      })),
    };
  }
}

@Controller('tenants')
export class TenantsController {
  constructor(private db: PrismaService, private tenants: TenantsService, private store: ConfigStore) {}

  private assertSuper(me: Me) {
    if (!isSuperAdmin(me)) throw new ForbiddenException('فقط مدیر سامانه می‌تواند مستأجر و DID را مدیریت کند');
  }

  @Roles('admin')
  @Get()
  async list(@CurrentUser() me: Me) {
    this.assertSuper(me);
    return this.tenants.list();
  }

  @Roles('admin')
  @Get('matrix')
  async matrix(@CurrentUser() me: Me) {
    this.assertSuper(me);
    return this.tenants.matrix();
  }

  /** Live DID uniqueness check for the create form (suffix = 3 digits). */
  @Roles('admin')
  @Get('did-check')
  async didCheck(@Query('suffix') suffix: string, @CurrentUser() me: Me) {
    this.assertSuper(me);
    try {
      const did = didFromSuffix(suffix);
      const other = await this.db.didAssignment.findUnique({
        where: { did },
        include: { tenant: { select: { name: true, slug: true } }, user: { select: { username: true, name: true } } },
      });
      if (other) {
        return { ok: false, did, free: false, message: didAlreadyAssignedMessage(did) };
      }
      return { ok: true, did, free: true, message: `شماره ${faDid(did)} آزاد است` };
    } catch (e) {
      return { ok: false, did: null, free: false, message: (e as Error).message };
    }
  }

  /** Full pool inventory (ordered 31985000…31985999) with search/filter/pagination. */
  @Roles('admin')
  @Get('dids/inventory')
  async inventory(
    @Query('q') q: string,
    @Query('status') status: string,
    @Query('page') page: string,
    @Query('pageSize') pageSize: string,
    @CurrentUser() me: Me,
  ) {
    this.assertSuper(me);
    return this.tenants.inventory({ q, status, page: Number(page) || 1, pageSize: Number(pageSize) || 100 });
  }

  /** Dealer catalog: storage packages + prices (platform admin / دیلر). */
  @Roles('admin')
  @Get('storage-packages')
  async listStoragePackages(@CurrentUser() me: Me) {
    this.assertSuper(me);
    return { packages: await this.tenants.storagePackages() };
  }

  @Roles('admin')
  @Put('storage-packages')
  async saveStoragePackages(@Body() b: any, @CurrentUser() me: Me) {
    this.assertSuper(me);
    const packages = await this.tenants.saveStoragePackages(b, me);
    return { ok: true, packages, message: `${packages.length} بسته فضا ذخیره شد` };
  }

  /** What the signed-in tenant user may see about their own access. */
  @AllowPaywall()
  @Get('me')
  async mine(@CurrentUser() me: Me) {
    if (!me.tenantId) {
      if (!isSuperAdmin(me)) return { tenant: null, dids: [], superAdmin: false, features: null };
      return { tenant: null, dids: [], superAdmin: true, features: null, loginUrl: 'https://voip.s8n.ir', ...(await this.tenants.list()) };
    }
    const t = await this.db.tenant.findUnique({ where: { id: me.tenantId } });
    if (!t) return { tenant: null, dids: [], superAdmin: false, features: null };
    const dids = await this.db.didAssignment.findMany({ where: { tenantId: t.id }, orderBy: { did: 'asc' } });
    const features = cleanFeatures(t.features);
    const access = tenantAccess(t);
    const payments = await this.db.tenantPayment.findMany({ where: { tenantId: t.id }, orderBy: { createdAt: 'desc' }, take: 10 });
    const storage = await this.tenants.storageOf(t.id);
    const packages = await this.tenants.storagePackages({ activeOnly: true });
    return {
      superAdmin: false,
      loginUrl: 'https://voip.s8n.ir',
      paywall: access.locked,
      access,
      meUser: { id: me.id, username: me.username, name: me.name, role: me.role, ext: me.ext },
      tenant: {
        id: t.id, name: t.name, slug: t.slug, active: t.active, defaultDest: t.defaultDest, note: t.note,
        planPeriod: t.planPeriod || '1m', planLabel: planLabel(t.planPeriod || '1m'),
        priceToman: t.priceToman || 0, expiresAt: t.expiresAt, locked: access.locked, expired: access.expired,
        storageQuotaMb: (t as any).storageQuotaMb ?? DEFAULT_STORAGE_MB,
      },
      features,
      featureLabels: TENANT_FEATURE_LABELS,
      storage,
      packages,
      dids: dids.map(d => ({ did: d.did, note: d.note || '' })),
      payments: payments.map(p => ({ id: p.id, at: p.createdAt, amount: p.amount, period: p.period, success: p.success, note: p.note })),
    };
  }

  /** Tenant self-service payment simulator (unlock / extend). */
  @AllowPaywall()
  @Post('me/pay/simulate')
  async myPaySimulate(@Body() b: { success?: boolean }, @CurrentUser() me: Me) {
    if (!me.tenantId) throw new ForbiddenException('فقط کاربران مستأجر');
    return this.tenants.applyPayment(me.tenantId, { success: b.success !== false, byUserId: me.id, byName: me.name, simulated: true });
  }

  /** Buy a dealer storage package (or legacy +N GB) via payment simulator. */
  @Post('me/storage/buy')
  async myBuyStorage(@Body() b: { gb?: number; packageId?: string; success?: boolean }, @CurrentUser() me: Me) {
    if (!me.tenantId) throw new ForbiddenException('فقط کاربران مستأجر');
    // Price always comes from dealer catalog when packageId is set; never trust client priceToman.
    return this.tenants.buyStorage(me.tenantId, {
      gb: b.gb, packageId: b.packageId, success: b.success !== false,
      byUserId: me.id, byName: me.name,
    });
  }

  @Get('me/storage')
  async myStorage(@CurrentUser() me: Me) {
    if (!me.tenantId) throw new ForbiddenException('فقط کاربران مستأجر');
    return this.tenants.storageOf(me.tenantId);
  }

  /** Active storage packages tenants may buy (dealer catalog). */
  @Get('me/storage/packages')
  async myStoragePackages(@CurrentUser() me: Me) {
    if (!me.tenantId) throw new ForbiddenException('فقط کاربران مستأجر');
    return { packages: await this.tenants.storagePackages({ activeOnly: true }) };
  }

  /** Tenant admin updates own inbound default destination. */
  @Put('me/inbound')
  async myInbound(@Body() b: { defaultDest?: string }, @CurrentUser() me: Me) {
    if (!me.tenantId) throw new ForbiddenException('فقط کاربران مستأجر');
    const dest = String(b.defaultDest || '').trim().slice(0, 80);
    await this.db.tenant.update({ where: { id: me.tenantId }, data: { defaultDest: dest } });
    await this.db.auditLog.create({ data: { userId: me.id, userName: me.name, action: 'tenant.inbound', target: me.tenantId, detail: { defaultDest: dest } as any } });
    await this.tenants.reapply().catch(() => null);
    return { ok: true, defaultDest: dest };
  }

  /** Tenant releases one of their own DIDs (shsms / pool). */
  @Delete('me/dids/:did')
  async myUnassignDid(@Param('did') didRaw: string, @CurrentUser() me: Me) {
    if (!me.tenantId) throw new ForbiddenException('فقط کاربران مستأجر');
    const did = normalizePoolDid(didRaw);
    const row = await this.db.didAssignment.findUnique({ where: { did } });
    if (!row || row.tenantId !== me.tenantId) throw new BadRequestException('این شماره برای حساب شما ثبت نشده');
    await this.db.didAssignment.delete({ where: { did } });
    await this.tenants.syncOutboundRemove(me.tenantId, did, me.id).catch(() => null);
    await this.db.auditLog.create({
      data: { userId: me.id, userName: me.name, action: 'did.unassign.self', target: did, detail: { tenantId: me.tenantId } as any },
    });
    await this.tenants.stripDidFromShsmsTrunks(did, me, me.tenantId);
    await this.tenants.pruneEmptyShsmsIfNoDids(me.tenantId, me);
    await this.tenants.reapply().catch(() => null);
    this.tenants.resetTenantCache(me.tenantId);
    return { ok: true, did, message: `شماره ${faDid(did)} آزاد شد` };
  }

  @Roles('admin')
  @Post()
  async create(@Body() b: any, @CurrentUser() me: Me) {
    this.assertSuper(me);
    const name = String(b.name || '').trim().slice(0, 80);
    if (!name) throw new BadRequestException('نام مستأجر را وارد کنید');
    const username = String(b.username || '').trim().toLowerCase();
    if (!username) throw new BadRequestException('نام کاربری ورود مستأجر را وارد کنید');
    if (!/^[a-z0-9._-]{3,30}$/.test(username)) throw new BadRequestException('نام کاربری فقط حروف انگلیسی، عدد، نقطه و خط تیره و ۳ تا ۳۰ کاراکتر باشد');
    if (await this.db.user.findUnique({ where: { username } })) throw new BadRequestException('این نام کاربری قبلاً استفاده شده است');
    const password = String(b.password || '');
    if (!password) throw new BadRequestException('کلمه عبور را وارد کنید');
    if (password.length < 6) throw new BadRequestException('کلمه عبور حداقل ۶ کاراکتر باشد');

    // Manual DID suffix assign is disabled — numbers are added only via SHSMS activation codes.
    if (b.didSuffix || b.suffix || (Array.isArray(b.didSuffixes) && b.didSuffixes.length) || (Array.isArray(b.extraSuffixes) && b.extraSuffixes.length) || b.did) {
      throw new BadRequestException(MANUAL_DID_DISABLED_ON_CREATE_MESSAGE);
    }
    const dids: string[] = [];

    let slug = String(b.slug || '').trim().toLowerCase() || slugify(name);
    if (!/^[a-z0-9][a-z0-9_-]{1,39}$/.test(slug)) throw new BadRequestException('شناسه انگلیسی مستأجر نامعتبر است');
    if (await this.db.tenant.findUnique({ where: { slug } })) {
      slug = slug.slice(0, 32) + '-' + Date.now().toString(36).slice(-6);
    }
    const defaultDest = String(b.defaultDest || '').trim().slice(0, 80);
    const features = cleanFeatures(b.features);
    const planPeriod = cleanPlanPeriod(b.planPeriod || b.period || '1m');
    const priceToman = Math.max(0, Math.floor(Number(b.priceToman ?? b.price ?? 0) || 0));
    const expiresAt = extendExpiry(null, planPeriod);
    const t = await this.db.tenant.create({
      data: {
        name, slug, defaultDest,
        note: String(b.note || '').trim().slice(0, 200) || null,
        active: b.active !== false,
        features: features as any,
        planPeriod, priceToman, expiresAt, locked: false,
        storageQuotaMb: Math.max(1, Math.floor(Number(b.storageQuotaMb) || DEFAULT_STORAGE_MB)),
      } as any,
    });
    const u = await this.db.user.create({
      data: {
        username,
        name: String(b.userName || name).trim().slice(0, 60),
        role: 'admin',
        tenantId: t.id,
        password: await bcrypt.hash(password, 10),
        perms: tenantAdminPerms(features) as any,
      },
    });
    for (const did of dids) {
      await createDidAssignmentSafe(this.db, { did, tenantId: t.id, userId: u.id });
    }
    // Auto outbound/CLI rows for every assigned DID (31985 pool trunk only).
    await this.tenants.resyncOutbound(t.id, me.id).catch(() => null);
    // Fixed welcome + IVR + operator survey voices (same assets for every new tenant).
    let defaults: Awaited<ReturnType<typeof seedTenantDefaults>> | null = null;
    let defaultsError: string | null = null;
    try {
      defaults = await seedTenantDefaults(this.db, t.id, {
        setDefaultDest: !defaultDest,
        byUserId: me.id,
      });
      this.tenants.resetTenantCache(t.id);
    } catch (e: any) {
      defaultsError = e?.message || String(e);
    }
    // Booking connection: default URL only; username/password stay blank (not copied from platform).
    let bookingDefaults: Awaited<ReturnType<typeof seedTenantBookingDefaults>> | null = null;
    let bookingDefaultsError: string | null = null;
    try {
      bookingDefaults = await seedTenantBookingDefaults(this.db, t.id, { byUserId: me.id });
      this.tenants.resetTenantCache(t.id);
    } catch (e: any) {
      bookingDefaultsError = e?.message || String(e);
    }
    await this.db.auditLog.create({
      data: {
        userId: me.id, userName: me.name, action: 'tenant.create', target: t.slug,
        detail: {
          id: t.id, name, features, dids, username, planPeriod, priceToman, expiresAt,
          defaults: defaults ? { soundIds: defaults.soundIds, ivrId: defaults.ivrId, defaultDest: defaults.defaultDest } : null,
          defaultsError,
          booking: bookingDefaults ? { baseUrl: bookingDefaults.baseUrl, user: bookingDefaults.user, hasPass: !!bookingDefaults.pass } : null,
          bookingDefaultsError,
        } as any,
      },
    });
    await this.tenants.reapply().catch(() => null);
    const didLabel = dids.map(faDid).join('، ');
    const destNote = defaults && !defaultDest ? ' · مقصد ورودی: منوی خوشامدگویی' : '';
    return {
      id: t.id, slug: t.slug, features, dids, planPeriod, planLabel: planLabel(planPeriod), priceToman, expiresAt,
      login: { url: 'https://voip.s8n.ir', username, password },
      message: dids.length
        ? `مستأجر «${name}» ساخته شد. شماره ${didLabel} به کاربر ${username} اختصاص یافت${destNote} · ورود در https://voip.s8n.ir`
        : `مستأجر «${name}» ساخته شد. شماره را با کد فعال‌سازی shsms (ترانک‌ها یا همین کارت) اضافه کنید · ورود در https://voip.s8n.ir`,
      userDids: dids,
      userDidsLabel: dids.length ? `شماره‌های ${username}: ${didLabel}` : null,
      defaults: defaults ? { soundIds: defaults.soundIds, ivrId: defaults.ivrId, defaultDest: defaults.defaultDest } : null,
      defaultsError,
      booking: bookingDefaults ? { baseUrl: bookingDefaults.baseUrl, user: bookingDefaults.user, hasPass: !!bookingDefaults.pass } : null,
      bookingDefaultsError,
    };
  }

  @Roles('admin')
  @Put(':id')
  async update(@Param('id') id: string, @Body() b: any, @CurrentUser() me: Me) {
    this.assertSuper(me);
    const cur = await this.db.tenant.findUnique({ where: { id } });
    if (!cur) throw new BadRequestException('مستأجر پیدا نشد');
    const data: any = {};
    if (b.name !== undefined) {
      const name = String(b.name).trim().slice(0, 80);
      if (!name) throw new BadRequestException('نام مستأجر را وارد کنید');
      data.name = name;
    }
    if (b.defaultDest !== undefined) data.defaultDest = String(b.defaultDest || '').trim().slice(0, 80);
    if (b.note !== undefined) data.note = String(b.note || '').trim().slice(0, 200) || null;
    if (b.active !== undefined) data.active = !!b.active;
    if (b.locked !== undefined) data.locked = !!b.locked;
    if (b.features !== undefined) data.features = cleanFeatures(b.features) as any;
    if (b.planPeriod !== undefined || b.period !== undefined) data.planPeriod = cleanPlanPeriod(b.planPeriod || b.period);
    if (b.priceToman !== undefined || b.price !== undefined) data.priceToman = Math.max(0, Math.floor(Number(b.priceToman ?? b.price) || 0));
    if (b.storageQuotaMb !== undefined) data.storageQuotaMb = Math.max(1, Math.floor(Number(b.storageQuotaMb) || DEFAULT_STORAGE_MB));
    if (b.addStorageGb !== undefined) {
      const add = Math.max(0, Math.floor(Number(b.addStorageGb) || 0));
      data.storageQuotaMb = ((cur as any).storageQuotaMb ?? DEFAULT_STORAGE_MB) + add * 1024;
    }
    // renew: set expiry from now (or extend) without payment
    if (b.renew === true || b.resetExpiry === true) {
      const period = cleanPlanPeriod(data.planPeriod || cur.planPeriod || '1m');
      data.planPeriod = period;
      data.expiresAt = extendExpiry(b.extend === true ? cur.expiresAt : null, period);
      data.locked = false;
      if (b.active !== false) data.active = true;
    }
    if (b.expiresAt !== undefined) {
      const d = b.expiresAt ? new Date(b.expiresAt) : null;
      if (b.expiresAt && Number.isNaN(d!.getTime())) throw new BadRequestException('تاریخ انقضا نامعتبر است');
      data.expiresAt = d;
    }
    const t = await this.db.tenant.update({ where: { id }, data });
    if (data.features) {
      // refresh tenant-admin perms to match reduced/expanded features
      await this.db.user.updateMany({
        where: { tenantId: id, role: 'admin' },
        data: { perms: tenantAdminPerms(cleanFeatures(t.features)) as any },
      });
    }
    await this.db.auditLog.create({ data: { userId: me.id, userName: me.name, action: 'tenant.update', target: t.slug, detail: data } });
    forgetUser();
    await this.tenants.reapply().catch(() => null);
    return { ok: true, features: cleanFeatures(t.features), access: tenantAccess(t), expiresAt: t.expiresAt, planPeriod: t.planPeriod, priceToman: t.priceToman };
  }

  @Roles('admin')
  @Put(':id/features')
  async setFeatures(@Param('id') id: string, @Body() b: any, @CurrentUser() me: Me) {
    this.assertSuper(me);
    const cur = await this.db.tenant.findUnique({ where: { id } });
    if (!cur) throw new BadRequestException('مستأجر پیدا نشد');
    const features = cleanFeatures({ ...cleanFeatures(cur.features), ...(b.features || b) });
    await this.db.tenant.update({ where: { id }, data: { features: features as any } });
    await this.db.user.updateMany({ where: { tenantId: id, role: 'admin' }, data: { perms: tenantAdminPerms(features) as any } });
    await this.db.auditLog.create({ data: { userId: me.id, userName: me.name, action: 'tenant.features', target: cur.slug, detail: features as any } });
    forgetUser();
    await this.tenants.reapply().catch(() => null);
    return { ok: true, features };
  }

  /** Admin payment simulator: success extends access; fail records attempt. */
  @Roles('admin')
  @Post(':id/pay/simulate')
  async paySimulate(@Param('id') id: string, @Body() b: { success?: boolean; note?: string }, @CurrentUser() me: Me) {
    this.assertSuper(me);
    return this.tenants.applyPayment(id, { success: b.success !== false, byUserId: me.id, byName: me.name, simulated: true, note: b.note });
  }

  @Roles('admin')
  @Post(':id/storage/buy')
  async adminBuyStorage(@Param('id') id: string, @Body() b: { gb?: number; packageId?: string; success?: boolean; priceToman?: number }, @CurrentUser() me: Me) {
    this.assertSuper(me);
    return this.tenants.buyStorage(id, {
      gb: b.gb, packageId: b.packageId, success: b.success !== false, priceToman: b.priceToman,
      byUserId: me.id, byName: me.name,
    });
  }

  @Roles('admin')
  @Get(':id/storage')
  async adminStorage(@Param('id') id: string, @CurrentUser() me: Me) {
    this.assertSuper(me);
    return this.tenants.storageOf(id);
  }

  @Roles('admin')
  @Delete(':id')
  async remove(@Param('id') id: string, @CurrentUser() me: Me) {
    this.assertSuper(me);
    const cur = await this.db.tenant.findUnique({ where: { id } });
    if (!cur) throw new BadRequestException('مستأجر پیدا نشد');
    await this.db.user.updateMany({ where: { tenantId: id }, data: { tenantId: null, active: false } });
    await this.db.tenant.delete({ where: { id } });
    await this.db.auditLog.create({ data: { userId: me.id, userName: me.name, action: 'tenant.delete', target: cur.slug } });
    forgetUser();
    await this.tenants.reapply().catch(() => null);
    return { ok: true };
  }

  @Roles('admin')
  @Post(':id/dids')
  async assign(
    @Param('id') _id: string,
    @Body() _b: { did?: string; suffix?: string; didSuffix?: string; note?: string; userId?: string; username?: string },
    @CurrentUser() me: Me,
  ) {
    this.assertSuper(me);
    throw new BadRequestException(MANUAL_DID_DISABLED_MESSAGE);
  }

  /** Change login username and/or password for a tenant user (defaults to first admin). */
  @Roles('admin')
  @Put(':id/credentials')
  async updateCredentials(
    @Param('id') id: string,
    @Body() b: { userId?: string; username?: string; password?: string },
    @CurrentUser() me: Me,
  ) {
    this.assertSuper(me);
    const t = await this.db.tenant.findUnique({ where: { id } });
    if (!t) throw new BadRequestException('مستأجر پیدا نشد');

    const users = await this.db.user.findMany({
      where: { tenantId: id },
      orderBy: [{ role: 'asc' }, { createdAt: 'asc' }],
    });
    if (!users.length) throw new BadRequestException('این مستأجر هنوز کاربر ورودی ندارد');

    let target = b.userId ? users.find(u => u.id === String(b.userId)) : null;
    if (b.userId && !target) throw new BadRequestException('کاربر انتخاب‌شده متعلق به این مستأجر نیست');
    if (!target) {
      target = users.find(u => u.role === 'admin') || users[0];
    }

    const data: { username?: string; password?: string } = {};
    if (b.username !== undefined) {
      const username = String(b.username || '').trim().toLowerCase();
      if (!username) throw new BadRequestException('نام کاربری را وارد کنید');
      if (!/^[a-z0-9._-]{3,30}$/.test(username)) throw new BadRequestException('نام کاربری فقط حروف انگلیسی، عدد، نقطه و خط تیره و ۳ تا ۳۰ کاراکتر باشد');
      if (username !== target.username) {
        const other = await this.db.user.findUnique({ where: { username } });
        if (other && other.id !== target.id) throw new BadRequestException('این نام کاربری قبلاً استفاده شده است');
        data.username = username;
      }
    }
    if (b.password !== undefined && String(b.password) !== '') {
      const password = String(b.password);
      if (password.length < 6) throw new BadRequestException('کلمه عبور حداقل ۶ کاراکتر باشد');
      data.password = await bcrypt.hash(password, 10);
    }
    if (!data.username && !data.password) {
      throw new BadRequestException('نام کاربری یا کلمه عبور جدید را وارد کنید');
    }

    const updated = await this.db.user.update({ where: { id: target.id }, data });
    forgetUser(target.id);
    await this.db.auditLog.create({
      data: {
        userId: me.id, userName: me.name, action: 'tenant.credentials', target: updated.username,
        detail: {
          tenantId: id, tenant: t.slug, userId: updated.id,
          usernameChanged: !!data.username, passwordChanged: !!data.password,
          prevUsername: target.username,
        } as any,
      },
    });
    return {
      ok: true,
      userId: updated.id,
      username: updated.username,
      message: data.password && data.username
        ? `نام کاربری و رمز «${updated.username}» به‌روز شد`
        : data.password
          ? `رمز کاربر «${updated.username}» به‌روز شد`
          : `نام کاربری به «${updated.username}» تغییر کرد`,
    };
  }

  /** Bind (or clear) a user on an existing tenant DID. */
  @Roles('admin')
  @Put(':id/dids/:did/user')
  async setDidUser(
    @Param('id') id: string,
    @Param('did') didRaw: string,
    @Body() b: { userId?: string | null; username?: string | null },
    @CurrentUser() me: Me,
  ) {
    this.assertSuper(me);
    const did = normalizePoolDid(didRaw);
    const row = await this.db.didAssignment.findUnique({
      where: { did },
      include: { user: { select: { username: true } } },
    });
    if (!row || row.tenantId !== id) throw new BadRequestException('این شماره برای این مستأجر ثبت نشده');

    let bindUser: { id: string; username: string; name: string } | null = null;
    const clear = b.userId === null || b.username === null || (b.userId === '' && !b.username);
    if (!clear && (b.userId || b.username)) {
      const u = b.userId
        ? await this.db.user.findUnique({ where: { id: String(b.userId) } })
        : await this.db.user.findUnique({ where: { username: String(b.username).trim().toLowerCase() } });
      if (!u || u.tenantId !== id) throw new BadRequestException('کاربر انتخاب‌شده متعلق به این مستأجر نیست');
      bindUser = { id: u.id, username: u.username, name: u.name };
    }

    // Another DID already showing as "this user's"? Fine — users may have multiple DIDs.
    // Duplicate = this same DID already on another user (impossible since unique did) —
    // or re-binding when already bound to someone else is an overwrite; report clearly if same.
    if (bindUser && row.userId === bindUser.id) {
      throw new BadRequestException(`شماره ${faDid(did)} قبلاً به کاربر ${bindUser.username} اختصاص یافته`);
    }

    await this.db.didAssignment.update({ where: { did }, data: { userId: bindUser?.id || null } });
    await this.db.auditLog.create({
      data: {
        userId: me.id, userName: me.name, action: 'did.user', target: did,
        detail: { tenantId: id, userId: bindUser?.id || null, username: bindUser?.username || null, prevUserId: row.userId } as any,
      },
    });

    const userDids = bindUser
      ? (await this.db.didAssignment.findMany({ where: { userId: bindUser.id }, orderBy: { did: 'asc' }, select: { did: true } })).map(x => x.did)
      : [];
    const message = bindUser
      ? `شماره ${faDid(did)} به کاربر ${bindUser.username} اختصاص یافت`
      : `اختصاص کاربر از شماره ${faDid(did)} برداشته شد`;
    return {
      did, userId: bindUser?.id || null, username: bindUser?.username || null,
      message, userDids,
      userDidsLabel: userDids.length ? `شماره‌های ${bindUser!.username}: ${userDids.map(faDid).join('، ')}` : null,
    };
  }

  @Roles('admin')
  @Delete(':id/dids/:did')
  async unassign(@Param('id') id: string, @Param('did') didRaw: string, @CurrentUser() me: Me) {
    this.assertSuper(me);
    const did = normalizePoolDid(didRaw);
    const row = await this.db.didAssignment.findUnique({ where: { did } });
    if (!row || row.tenantId !== id) throw new BadRequestException('این شماره برای این مستأجر ثبت نشده');
    await this.db.didAssignment.delete({ where: { did } });
    await this.tenants.syncOutboundRemove(id, did, me.id).catch(() => null);
    await this.db.auditLog.create({ data: { userId: me.id, userName: me.name, action: 'did.unassign', target: did, detail: { tenantId: id } as any } });
    await this.tenants.stripDidFromShsmsTrunks(did, me, id);
    await this.tenants.pruneEmptyShsmsIfNoDids(id, me);
    await this.tenants.reapply().catch(() => null);
    this.tenants.resetTenantCache(id);
    return { ok: true, did, message: `شماره ${faDid(did)} آزاد شد` };
  }

  /** Create a user bound to a tenant (super-admin only). */
  @Roles('admin')
  @Post(':id/users')
  async createUser(@Param('id') id: string, @Body() b: any, @CurrentUser() me: Me) {
    this.assertSuper(me);
    const t = await this.db.tenant.findUnique({ where: { id } });
    if (!t) throw new BadRequestException('مستأجر پیدا نشد');
    const username = String(b.username || '').trim().toLowerCase();
    if (!/^[a-z0-9._-]{3,30}$/.test(username)) throw new BadRequestException('نام کاربری نامعتبر است');
    if (await this.db.user.findUnique({ where: { username } })) throw new BadRequestException('این نام کاربری قبلاً استفاده شده است');
    if (!b.password || String(b.password).length < 6) throw new BadRequestException('رمز عبور حداقل ۶ کاراکتر باشد');
    const name = String(b.name || username).trim().slice(0, 60);
    const role = ['admin', 'supervisor', 'operator'].includes(b.role) ? b.role : 'admin';
    const features = cleanFeatures(t.features);
    const u = await this.db.user.create({
      data: {
        username, name, role, tenantId: id,
        password: await bcrypt.hash(String(b.password), 10),
        perms: (role === 'admin' ? tenantAdminPerms(features) : cleanPerms(b.perms || rolePerms(role))) as any,
      },
    });
    await this.db.auditLog.create({ data: { userId: me.id, userName: me.name, action: 'tenant.user.create', target: username, detail: { tenantId: id, role } as any } });
    return { id: u.id, username };
  }

}
