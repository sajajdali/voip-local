// SHSMS call-number activation: verify a long panel code, ensure trunk «shsms», assign DID to a tenant.
import {
  BadRequestException, Body, Controller, ForbiddenException, Get, Injectable, Logger, Post, ServiceUnavailableException,
} from '@nestjs/common';
import { CurrentUser, Me, Perm } from './auth';
import { ConfigStore } from './config';
import { env } from './env';
import { PrismaService } from './prisma.service';
import {
  createDidAssignmentSafe, didAlreadyAssignedMessage, faDid, normalizePoolDid, TenantsService,
} from './tenants';

export const SHSMS_TRUNK_ID = 'tshsms';
export const SHSMS_TRUNK_NAME = 'shsms';

const CODE_RE = /^[a-f0-9]{64}$/i;

export type ShsmsVerifyOk = {
  ok: true;
  number: string;
  suffix?: string;
  tier?: string;
  user_id?: number;
  active?: boolean;
  valid?: boolean;
  starts_at?: string | null;
  expires_at?: string | null;
  voip_redeemed_at?: string | null;
  first_redeem?: boolean;
};

export type ShsmsVerifyErr = {
  ok?: false;
  error?: string;
  message?: string;
  number?: string;
  expires_at?: string | null;
  active?: boolean;
};

export function normalizeActivationCode(raw: unknown): string {
  return String(raw || '').trim().replace(/\s+/g, '');
}

export function assertActivationCode(code: string): string {
  const c = normalizeActivationCode(code);
  if (!CODE_RE.test(c)) {
    throw new BadRequestException('کد فعال‌سازی باید ۶۴ کاراکتر هگزادسیمال باشد (کد کپی‌شده از پنل shsms)');
  }
  return c.toLowerCase();
}

/** Build verify URL; trailing slashes on the base are ignored. */
export function shsmsVerifyUrl(base = env.shsmsVoipBaseUrl): string {
  return String(base || '').replace(/\/+$/, '') + '/api/v1/voip/activation/verify';
}

export function shsmsTrunkDefaults(partial: Record<string, any> = {}) {
  return {
    id: SHSMS_TRUNK_ID,
    name: SHSMS_TRUNK_NAME,
    prov: 'shsms',
    type: 'SHSMS',
    host: '—',
    did: '—',
    used: 0,
    ch: 30,
    codec: 'ulaw,alaw',
    user: '',
    pass: '',
    dtmf: 'rfc4733',
    on: true,
    reg: true,
    activated: [] as any[],
    ...partial,
  };
}

@Injectable()
export class ShsmsActivationService {
  private log = new Logger('ShsmsActivation');
  constructor(
    private db: PrismaService,
    private store: ConfigStore,
    private tenants: TenantsService,
  ) {}

  ready() {
    return {
      configured: !!env.voipActivationSecret,
      baseUrl: env.shsmsVoipBaseUrl,
      trunkId: SHSMS_TRUNK_ID,
      trunkName: SHSMS_TRUNK_NAME,
    };
  }

  /**
   * Ensure logical shsms trunk exists.
   * Tenant users → their TenantConfig. Platform admin activating for a tenant → that tenant's config.
   * Platform admin with no target → platform ConfigEntry.
   */
  async ensureTrunk(me: Me | null, forTenantId?: string | null) {
    if (!me) throw new ForbiddenException('ورود لازم است');
    const tenantId = me.tenantId || (forTenantId ? String(forTenantId).trim() : '') || null;
    const saveMe = tenantId ? { ...me, tenantId } as Me : me;
    const cfg = tenantId ? await this.store.tenantAll(tenantId) : await this.store.all();
    const trunks: any[] = Array.isArray(cfg.trunks) ? [...cfg.trunks] : [];
    const byId = trunks.findIndex(t => t && t.id === SHSMS_TRUNK_ID);
    const byName = trunks.findIndex(t => t && String(t.name || '').trim().toLowerCase() === SHSMS_TRUNK_NAME);
    let idx = byId >= 0 ? byId : byName;
    let trunk: any;
    if (idx >= 0) {
      trunk = { ...shsmsTrunkDefaults(trunks[idx]), id: SHSMS_TRUNK_ID, name: SHSMS_TRUNK_NAME, prov: trunks[idx].prov || 'shsms', type: trunks[idx].type || 'SHSMS' };
      if (!Array.isArray(trunk.activated)) trunk.activated = [];
      trunks[idx] = trunk;
    } else {
      trunk = shsmsTrunkDefaults();
      trunks.push(trunk);
    }
    const r = await this.store.save('trunks', trunks, saveMe, true);
    return { trunk, trunks: r.data, applied: r.applied !== false };
  }

  async verifyRemote(code: string): Promise<ShsmsVerifyOk> {
    if (!env.voipActivationSecret) {
      throw new ServiceUnavailableException('رمز مشترک VOIP_ACTIVATION_SECRET روی voip-local تنظیم نشده است');
    }
    const url = shsmsVerifyUrl();
    let status = 0;
    let body: ShsmsVerifyOk | ShsmsVerifyErr | null = null;
    try {
      const r = await fetch(url, {
        method: 'POST',
        headers: {
          Authorization: 'Bearer ' + env.voipActivationSecret,
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({ code }),
        signal: AbortSignal.timeout(15000),
      });
      status = r.status;
      body = await r.json().catch(() => null) as any;
      if (r.ok && body && (body as ShsmsVerifyOk).ok === true && (body as ShsmsVerifyOk).number) {
        return body as ShsmsVerifyOk;
      }
    } catch (e) {
      const name = (e as Error).name;
      this.log.warn(`SHSMS verify unreachable (${url}): ${(e as Error).message}`);
      if (name === 'TimeoutError') throw new BadRequestException('پنل shsms در زمان تعیین‌شده جواب نداد');
      throw new BadRequestException('اتصال به API فعال‌سازی shsms برقرار نشد (' + env.shsmsVoipBaseUrl + ')');
    }

    const err = (body && (body as ShsmsVerifyErr).error) || '';
    const msg = (body && (body as ShsmsVerifyErr).message) || '';
    if (status === 401) throw new ForbiddenException('رمز مشترک فعال‌سازی shsms پذیرفته نشد');
    if (status === 503) throw new ServiceUnavailableException('سرویس فعال‌سازی shsms پیکربندی نشده است');
    if (status === 422) throw new BadRequestException(msg || 'کد فعال‌سازی نامعتبر است');
    if (status === 404 || err === 'invalid_code') throw new BadRequestException(msg || 'کد فعال‌سازی ناشناخته یا تخصیص‌نیافته است');
    if (status === 410 || err === 'expired') {
      const n = body && (body as ShsmsVerifyErr).number ? faDid(normalizePoolDidSafe((body as ShsmsVerifyErr).number!)) : '';
      throw new BadRequestException(msg || (n ? `شماره ${n} منقضی یا غیرفعال است` : 'شماره منقضی یا غیرفعال است'));
    }
    throw new BadRequestException(msg || ('پاسخ نامعتبر از shsms (' + status + ')'));
  }

  async activate(opts: { code: string; tenantId: string; userId?: string | null }, me: Me) {
    const code = assertActivationCode(opts.code);
    // Tenant users always activate into their own tenant; platform users pick a destination.
    const tenantId = me.tenantId ? me.tenantId : String(opts.tenantId || '').trim();
    if (!tenantId) throw new BadRequestException('مستأجر مقصد را انتخاب کنید');
    if (me.tenantId && opts.tenantId && String(opts.tenantId).trim() !== me.tenantId) {
      throw new ForbiddenException('فقط می‌توانید شماره را به مستأجر خودتان تخصیص دهید');
    }

    const tenant = await this.db.tenant.findUnique({ where: { id: tenantId } });
    if (!tenant) throw new BadRequestException('مستأجر پیدا نشد');
    if (!tenant.active) throw new BadRequestException('مستأجر غیرفعال است');

    let bindUser: { id: string; username: string } | null = null;
    if (opts.userId) {
      const u = await this.db.user.findUnique({ where: { id: String(opts.userId) } });
      if (!u || u.tenantId !== tenantId) throw new BadRequestException('کاربر انتخاب‌شده متعلق به این مستأجر نیست');
      bindUser = { id: u.id, username: u.username };
    }

    const verified = await this.verifyRemote(code);
    const did = normalizePoolDid(verified.number);

    const other = await this.db.didAssignment.findUnique({
      where: { did },
      include: { tenant: { select: { name: true, id: true } }, user: { select: { username: true } } },
    });
    if (other) {
      if (other.tenantId === tenantId) {
        // Already on this tenant — still ensure trunk + refresh activation meta (idempotent redeem).
        const remembered = await this.rememberActivation(did, verified, me, tenantId);
        if (bindUser && other.userId !== bindUser.id) {
          await this.db.didAssignment.update({ where: { did }, data: { userId: bindUser.id } });
        }
        await this.tenants.reapply().catch(() => null);
        return {
          ok: true,
          alreadyAssigned: true,
          number: did,
          did,
          suffix: verified.suffix || did.slice(-3),
          tier: verified.tier || null,
          tenantId,
          tenantName: tenant.name,
          userId: bindUser?.id || other.userId || null,
          username: bindUser?.username || other.user?.username || null,
          firstRedeem: !!verified.first_redeem,
          expiresAt: verified.expires_at || null,
          trunk: remembered.trunk,
          trunks: remembered.trunks,
          message: `شماره ${faDid(did)} قبلاً به مستأجر «${tenant.name}» تخصیص داده شده بود`,
        };
      }
      // Bound to a different tenant/user — clear Persian error with the number.
      throw new BadRequestException(didAlreadyAssignedMessage(did));
    }

    const note = [
      'shsms',
      verified.tier || '',
      verified.expires_at ? ('exp:' + String(verified.expires_at).slice(0, 10)) : '',
    ].filter(Boolean).join(' · ').slice(0, 120);

    await createDidAssignmentSafe(this.db, {
      did,
      tenantId,
      userId: bindUser?.id || null,
      note: note || 'shsms',
    });
    await this.tenants.syncOutboundAdd(tenantId, did, me.id).catch(() => null);
    await this.db.auditLog.create({
      data: {
        userId: me.id,
        userName: me.name,
        action: 'shsms.activate',
        target: did,
        detail: {
          tenantId,
          tenant: tenant.name,
          userId: bindUser?.id || null,
          firstRedeem: !!verified.first_redeem,
          expiresAt: verified.expires_at || null,
          tier: verified.tier || null,
          // never store the activation code
        } as any,
      },
    });

    const remembered = await this.rememberActivation(did, verified, me, tenantId);
    await this.tenants.reapply().catch(() => null);

    return {
      ok: true,
      alreadyAssigned: false,
      number: did,
      did,
      suffix: verified.suffix || did.slice(-3),
      tier: verified.tier || null,
      tenantId,
      tenantName: tenant.name,
      userId: bindUser?.id || null,
      username: bindUser?.username || null,
      firstRedeem: !!verified.first_redeem,
      expiresAt: verified.expires_at || null,
      trunk: remembered.trunk,
      trunks: remembered.trunks,
      message: `شماره ${faDid(did)} از shsms تأیید و به مستأجر «${tenant.name}» افزوده شد`,
    };
  }

  /** Keep a short activation history on the shsms trunk (no secrets). Scoped to the destination tenant. */
  private async rememberActivation(did: string, verified: ShsmsVerifyOk, me: Me | null, forTenantId?: string | null) {
    const ensured = await this.ensureTrunk(me, forTenantId);
    const trunks: any[] = Array.isArray(ensured.trunks) ? [...ensured.trunks] : [];
    const idx = trunks.findIndex(t => t && t.id === SHSMS_TRUNK_ID);
    if (idx < 0) return { trunk: ensured.trunk, trunks: ensured.trunks };
    const trunk = { ...trunks[idx] };
    const activated: any[] = Array.isArray(trunk.activated) ? trunk.activated.filter((x: any) => x && x.did !== did) : [];
    activated.unshift({
      did,
      tier: verified.tier || null,
      expiresAt: verified.expires_at || null,
      redeemedAt: verified.voip_redeemed_at || new Date().toISOString(),
      firstRedeem: !!verified.first_redeem,
    });
    trunk.activated = activated.slice(0, 50);
    // Prefer showing the latest DID on the card
    trunk.did = did;
    trunks[idx] = trunk;
    if (!me) return { trunk, trunks };
    const tenantId = me.tenantId || (forTenantId ? String(forTenantId).trim() : '') || null;
    const saveMe = tenantId ? { ...me, tenantId } as Me : me;
    const r = await this.store.save('trunks', trunks, saveMe, false);
    const next = Array.isArray(r.data) ? r.data : trunks;
    return { trunk: next.find((t: any) => t.id === SHSMS_TRUNK_ID) || trunk, trunks: next };
  }
}

function normalizePoolDidSafe(raw: string) {
  try { return normalizePoolDid(raw); } catch { return String(raw || '').replace(/\D/g, ''); }
}

@Controller('trunks/shsms')
export class ShsmsActivationController {
  constructor(private svc: ShsmsActivationService) {}

  @Perm('vtrunk', 'view')
  @Get('status')
  status(@CurrentUser() _me: Me) {
    return this.svc.ready();
  }

  @Perm('vtrunk', 'add')
  @Post('ensure')
  async ensure(@CurrentUser() me: Me) {
    const r = await this.svc.ensureTrunk(me);
    return { ok: true, trunk: r.trunk, trunks: r.trunks };
  }

  @Perm('vtrunk', 'add')
  @Post('activate')
  async activate(
    @Body() b: { code?: string; tenantId?: string; userId?: string | null },
    @CurrentUser() me: Me,
  ) {
    return this.svc.activate({ code: b.code || '', tenantId: b.tenantId || '', userId: b.userId }, me);
  }
}
