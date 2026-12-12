/**
 * Optional env bootstrap for SHSMS.
 *
 * Product model: each tenant registers in SHSMS and enters **their own** API key once
 * under Settings → پیامک (shared for SMS, call SMS buttons, and AI/STT when provider=SHSMS).
 * Do **not** push one platform key onto every tenant.
 *
 * Env (optional, never logged / never commit):
 *   SHSMS_BASE_URL       — default AI chat base for platform prefs only (no key), e.g. office LAN
 *   SHSMS_SINA_API_KEY   — seed tenant سینا's shared sms.token for Sajjad testing
 *   SHSMS_SINA_BASE_URL  — optional AI base URL for سینا STT
 */
import { Logger } from '@nestjs/common';
import { PrismaService } from './prisma.service';
import { SHSMS_DEFAULT_MODEL, SHSMS_DEFAULT_PROMPT, shsmsDefaultBaseUrl, shsmsSttDefaults } from './shsms';
import { writeShsmsAccountKey } from './shsms-account';

const log = new Logger('SHSMS');

function env(name: string): string {
  return String(process.env[name] || '').trim();
}

export function buildShsmsAiPatch(opts: { baseUrl?: string; enabled?: boolean }) {
  const base = shsmsSttDefaults({
    sttUrl: (opts.baseUrl || '').replace(/\/+$/, ''),
    sttModel: SHSMS_DEFAULT_MODEL,
    sttPrompt: SHSMS_DEFAULT_PROMPT,
  });
  return {
    ...base,
    sttKey: '', // key is tenant sms.token — never stored on AI
    enabled: opts.enabled !== false,
    analyzeVoicemail: true,
    analyzeCalls: false,
    minSeconds: 3,
    llmProvider: 'keywords' as const,
    llmUrl: '',
    llmKey: '',
    llmModel: '',
  };
}

/** Merge SHSMS STT *provider prefs* (not account key) into AI settings. */
export function mergeShsmsStt(cur: any, opts: { baseUrl?: string; forceProvider?: boolean }) {
  const next = { ...(cur || {}) };
  if (opts.forceProvider !== false) next.sttProvider = 'shsms';
  if (opts.baseUrl) next.sttUrl = opts.baseUrl.replace(/\/+$/, '');
  next.sttKey = '';
  if (!next.sttModel || next.sttProvider === 'shsms') next.sttModel = next.sttModel || SHSMS_DEFAULT_MODEL;
  if (!next.sttPrompt) next.sttPrompt = SHSMS_DEFAULT_PROMPT;
  next.sttLanguage = next.sttLanguage || 'fa';
  return next;
}

async function upsertPlatformAi(db: PrismaService, data: any) {
  await db.configEntry.upsert({
    where: { key: 'ai' },
    create: { key: 'ai', data, updatedBy: 'system-shsms' },
    update: { data, updatedBy: 'system-shsms' },
  });
}

async function upsertTenantAi(db: PrismaService, tenantId: string, data: any) {
  await db.tenantConfig.upsert({
    where: { tenantId_key: { tenantId, key: 'ai' } },
    create: { tenantId, key: 'ai', data, updatedBy: 'system-shsms' },
    update: { data, updatedBy: 'system-shsms' },
  });
}

/** Resolve tenant «سینا» by id or slug. */
export async function findSinaTenant(db: PrismaService): Promise<{ id: string; name: string; slug: string } | null> {
  const byId = await db.tenant.findUnique({ where: { id: 'sina' } }).catch(() => null);
  if (byId) return { id: byId.id, name: byId.name, slug: byId.slug };
  const bySlug = await db.tenant.findFirst({ where: { OR: [{ slug: 'sina' }, { name: 'سینا' }] } });
  return bySlug ? { id: bySlug.id, name: bySlug.name, slug: bySlug.slug } : null;
}

/**
 * On API boot:
 * - Optionally set platform AI *provider default* to SHSMS + base URL (no shared key).
 * - Optionally seed سینا's tenant-owned sms.token from SHSMS_SINA_API_KEY for testing.
 */
export async function bootstrapShsmsFromEnv(db: PrismaService): Promise<{ platformPrefs: boolean; sina: boolean }> {
  const explicitBase = env('SHSMS_BASE_URL');
  const base = explicitBase || shsmsDefaultBaseUrl();
  const sinaKey = env('SHSMS_SINA_API_KEY');
  const sinaBase = env('SHSMS_SINA_BASE_URL') || base;
  let platformPrefs = false;
  let sina = false;

  {
    const cur = (await db.configEntry.findUnique({ where: { key: 'ai' } }))?.data as any;
    const next = mergeShsmsStt(cur || buildShsmsAiPatch({ baseUrl: base }), {
      // Only force-write base when env is set; otherwise fill blanks below.
      baseUrl: explicitBase || undefined,
      forceProvider: !cur?.sttProvider || cur.sttProvider === 'openai',
    });
    if (!cur) Object.assign(next, buildShsmsAiPatch({ baseUrl: base }));
    if (!next.sttProvider || next.sttProvider === 'openai') next.sttProvider = 'shsms';
    // Fresh / unset analysis provider → SHSMS (do not clobber an explicit openai/claude/keywords choice).
    if (!cur?.llmProvider) {
      next.llmProvider = 'shsms';
      next.llmUrl = next.llmUrl || base;
      next.llmModel = next.llmModel || SHSMS_DEFAULT_MODEL;
      next.llmKey = '';
    }
    if (next.sttProvider === 'shsms' && (!next.sttUrl || explicitBase)) next.sttUrl = explicitBase || next.sttUrl || base;
    if (next.llmProvider === 'shsms' && (!next.llmUrl || explicitBase)) next.llmUrl = explicitBase || next.llmUrl || base;
    next.sttKey = '';
    if (next.llmProvider === 'shsms') next.llmKey = '';
    await upsertPlatformAi(db, next);
    platformPrefs = true;
    log.log(`platform AI prefs → SHSMS (base ${next.sttUrl || base}; no shared key; tenants enter their own in پیامک)`);
  }

  if (sinaKey) {
    const t = await findSinaTenant(db);
    if (!t) log.warn('SHSMS_SINA_API_KEY set but tenant سینا not found');
    else {
      const me = { id: 'system-shsms', name: 'system-shsms', tenantId: t.id } as any;
      await writeShsmsAccountKey(db, sinaKey, me);
      const cur = (await db.tenantConfig.findUnique({ where: { tenantId_key: { tenantId: t.id, key: 'ai' } } }))?.data as any;
      const next = mergeShsmsStt(cur || buildShsmsAiPatch({ baseUrl: sinaBase }), { baseUrl: sinaBase || undefined });
      next.enabled = true;
      if (!cur?.llmProvider) {
        next.llmProvider = 'shsms';
        next.llmUrl = next.llmUrl || sinaBase;
        next.llmModel = next.llmModel || SHSMS_DEFAULT_MODEL;
        next.llmKey = '';
      }
      await upsertTenantAi(db, t.id, next);
      sina = true;
      log.log(`tenant ${t.name} (${t.id}): shared SHSMS key seeded into sms settings + AI provider SHSMS`);
    }
  }

  return { platformPrefs, sina };
}
