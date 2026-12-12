/**
 * Apply SHSMS STT defaults to platform and/or tenant «سینا» without committing secrets.
 * Keys come from `/etc/callcenter/api.env` on Neuron (or an operator pasting into the AI settings UI).
 * Never put plaintext keys in git.
 *
 * Env (optional, never logged):
 *   SHSMS_BASE_URL       — LAN-reachable from Neuron .50 (configurable).
 *                          Current Mac USB LAN example: http://192.168.1.2:18432 (not reachable from .50 yet).
 *                          Office LAN when Mac is on voip switch (historical): http://192.168.88.254:18432
 *   SHSMS_API_KEY        — platform default key (all tenants that inherit platform AI)
 *   SHSMS_SINA_API_KEY   — dedicated key for tenant سینا (minted as voip-sina-stt; see Project store shsms-sina-key.md)
 *   SHSMS_SINA_BASE_URL  — optional override base for سینا
 */
import { Logger } from '@nestjs/common';
import { PrismaService } from './prisma.service';
import { SHSMS_DEFAULT_MODEL, SHSMS_DEFAULT_PROMPT, shsmsSttDefaults } from './shsms';

const log = new Logger('SHSMS');

function env(name: string): string {
  return String(process.env[name] || '').trim();
}

export function buildShsmsAiPatch(opts: { baseUrl?: string; apiKey?: string; enabled?: boolean }) {
  const base = shsmsSttDefaults({
    sttUrl: (opts.baseUrl || '').replace(/\/+$/, ''),
    sttModel: SHSMS_DEFAULT_MODEL,
    sttPrompt: SHSMS_DEFAULT_PROMPT,
  });
  return {
    ...base,
    enabled: opts.enabled !== false,
    sttKey: opts.apiKey || '',
    analyzeVoicemail: true,
    analyzeCalls: false,
    minSeconds: 3,
    llmProvider: 'keywords' as const,
    llmUrl: '',
    llmKey: '',
    llmModel: '',
  };
}

/** Merge SHSMS STT fields into an existing AI settings object (preserve LLM keys etc.). */
export function mergeShsmsStt(cur: any, opts: { baseUrl?: string; apiKey?: string; forceProvider?: boolean }) {
  const next = { ...(cur || {}) };
  if (opts.forceProvider !== false) next.sttProvider = 'shsms';
  if (opts.baseUrl) next.sttUrl = opts.baseUrl.replace(/\/+$/, '');
  if (opts.apiKey) next.sttKey = opts.apiKey;
  if (!next.sttModel || next.sttProvider === 'shsms') next.sttModel = next.sttModel || SHSMS_DEFAULT_MODEL;
  if (!next.sttPrompt) next.sttPrompt = SHSMS_DEFAULT_PROMPT;
  next.sttLanguage = next.sttLanguage || 'fa';
  return next;
}

async function upsertPlatform(db: PrismaService, data: any) {
  await db.configEntry.upsert({
    where: { key: 'ai' },
    create: { key: 'ai', data, updatedBy: 'system-shsms' },
    update: { data, updatedBy: 'system-shsms' },
  });
}

async function upsertTenant(db: PrismaService, tenantId: string, data: any) {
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
 * On API boot: if SHSMS_* env vars are set, ensure platform (and optionally سینا) AI STT uses SHSMS.
 * Does not overwrite an existing non-empty sttKey unless SHSMS_*_API_KEY is provided.
 */
export async function bootstrapShsmsFromEnv(db: PrismaService): Promise<{ platform: boolean; sina: boolean }> {
  const base = env('SHSMS_BASE_URL');
  const platKey = env('SHSMS_API_KEY');
  const sinaKey = env('SHSMS_SINA_API_KEY');
  const sinaBase = env('SHSMS_SINA_BASE_URL') || base;
  let platform = false;
  let sina = false;

  if (base || platKey) {
    const cur = (await db.configEntry.findUnique({ where: { key: 'ai' } }))?.data as any;
    const next = mergeShsmsStt(cur || buildShsmsAiPatch({ baseUrl: base, apiKey: platKey }), {
      baseUrl: base || undefined,
      apiKey: platKey || undefined,
    });
    if (!next.enabled && (platKey || base)) next.enabled = true;
    await upsertPlatform(db, next);
    platform = true;
    log.log('platform AI STT → SHSMS' + (platKey ? ' (key from env)' : ' (url/provider only)'));
  }

  if (sinaKey) {
    const t = await findSinaTenant(db);
    if (!t) log.warn('SHSMS_SINA_API_KEY set but tenant سینا not found');
    else {
      const cur = (await db.tenantConfig.findUnique({ where: { tenantId_key: { tenantId: t.id, key: 'ai' } } }))?.data as any;
      const next = mergeShsmsStt(cur || buildShsmsAiPatch({ baseUrl: sinaBase, apiKey: sinaKey }), {
        baseUrl: sinaBase || undefined,
        apiKey: sinaKey,
      });
      next.enabled = true;
      await upsertTenant(db, t.id, next);
      sina = true;
      log.log(`tenant ${t.name} (${t.id}) AI STT → SHSMS (dedicated key from env)`);
    }
  }

  return { platform, sina };
}
