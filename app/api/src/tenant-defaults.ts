// Seed fixed welcome + IVR + post-call survey voices when a tenant is created.
// Assets live in api/assets/tenant-defaults (mp3 sources + preconverted 8 kHz wav).
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { DEFAULT_SURVEY } from './config';
import { env } from './env';
import { todayJ } from './jalali';
import { PrismaService } from './prisma.service';
import { tenantPrefix } from './tenant-scope';

export const TENANT_DEFAULT_IVR_ID = 'i1';

/** Logical keys → on-disk stem under assets/tenant-defaults (and sound id suffix). */
export const TENANT_DEFAULT_KEYS = {
  welcome: 'welcome',
  nazarStart: 'nazar-start',
  nazarEnd: 'nazar-end',
} as const;

export type TenantDefaultKey = (typeof TENANT_DEFAULT_KEYS)[keyof typeof TENANT_DEFAULT_KEYS];

const LABELS: Record<TenantDefaultKey, { name: string; cat: string }> = {
  welcome: { name: 'خوشامدگویی پیش‌فرض', cat: 'greet' },
  'nazar-start': { name: 'شروع نظرسنجی (اپراتور)', cat: 'ivr' },
  'nazar-end': { name: 'پایان نظرسنجی (اپراتور)', cat: 'ivr' },
};

/** Resolve packaged defaults dir (src → ../assets, dist → ../assets). */
export function tenantDefaultsDir() {
  const candidates = [
    path.join(__dirname, '..', 'assets', 'tenant-defaults'),
    path.join(__dirname, '..', '..', 'assets', 'tenant-defaults'),
    path.join(process.cwd(), 'assets', 'tenant-defaults'),
  ];
  for (const d of candidates) {
    if (fs.existsSync(path.join(d, 'welcome.wav')) || fs.existsSync(path.join(d, 'welcome.mp3'))) return d;
  }
  return candidates[0];
}

/** Per-tenant sound id — unique on disk (snd ids are not prefixed in dialplan merge). */
export function defaultSoundId(tenantId: string, key: TenantDefaultKey) {
  const stem = String(key).replace(/[^a-z0-9]+/gi, '_').replace(/^_|_$/g, '').toLowerCase();
  return `s${tenantPrefix(tenantId)}_${stem}`;
}

function wavDurationSec(file: string): number {
  try {
    const out = execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file], { encoding: 'utf8' });
    return Math.max(1, Math.round(Number(out) || 0));
  } catch {
    return 1;
  }
}

/** Ensure `destWav` exists: copy packaged wav, or ffmpeg-convert from mp3. */
export function materializeDefaultWav(key: TenantDefaultKey, destWav: string, assetsDir = tenantDefaultsDir()) {
  fs.mkdirSync(path.dirname(destWav), { recursive: true });
  const packagedWav = path.join(assetsDir, key + '.wav');
  const packagedMp3 = path.join(assetsDir, key + '.mp3');
  if (fs.existsSync(packagedWav)) {
    fs.copyFileSync(packagedWav, destWav);
    return;
  }
  if (!fs.existsSync(packagedMp3)) throw new Error(`فایل پیش‌فرض پیدا نشد: ${key}`);
  execFileSync('ffmpeg', ['-y', '-v', 'error', '-i', packagedMp3, '-ac', '1', '-ar', '8000', '-sample_fmt', 's16', destWav], { stdio: 'pipe' });
}

export function buildDefaultSnds(tenantId: string, durs: Partial<Record<TenantDefaultKey, number>> = {}) {
  const date = todayJ();
  return (Object.values(TENANT_DEFAULT_KEYS) as TenantDefaultKey[]).map(key => {
    const id = defaultSoundId(tenantId, key);
    const meta = LABELS[key];
    return {
      id,
      name: meta.name,
      cat: meta.cat,
      dur: durs[key] || 1,
      date,
      file: key + '.wav',
      systemDefault: true,
    };
  });
}

export function buildDefaultIvr(welcomeSoundId: string) {
  return [{
    id: TENANT_DEFAULT_IVR_ID,
    name: 'منوی اصلی',
    did: '—',
    greet: welcomeSoundId,
    after: '',
    hours: 'همه ساعات',
    timeout: 8,
    rep: 1,
    tdest: 'hang',
    idest: 'hang',
    opts: [] as { k: string; label: string; dest: string }[],
  }];
}

/** Post-call operator survey: start → rating prompt, end → thanks. */
export function buildDefaultSurvey(startSoundId: string, endSoundId: string) {
  return {
    ...DEFAULT_SURVEY,
    on: true,
    intro: '',
    thanks: endSoundId,
    invalid: '',
    qs: [{ label: 'رضایت از مکالمه', snd: startSoundId }],
    comment: { on: false, max: 2, snd: '', maxSec: 60 },
  };
}

export type SeedTenantDefaultsResult = {
  soundIds: { welcome: string; nazarStart: string; nazarEnd: string };
  ivrId: string;
  defaultDest: string;
  snds: any[];
  ivrs: any[];
  survey: any;
};

/**
 * Write snds / ivrs / survey TenantConfig rows and copy wavs into ASTERISK_SOUNDS_DIR.
 * Idempotent for a brand-new tenant (overwrites empty defaults only when `force`).
 */
export async function seedTenantDefaults(
  db: PrismaService,
  tenantId: string,
  opts: { force?: boolean; setDefaultDest?: boolean; byUserId?: string | null } = {},
): Promise<SeedTenantDefaultsResult> {
  const force = !!opts.force;
  const existing = await db.tenantConfig.findMany({ where: { tenantId, key: { in: ['snds', 'ivrs', 'survey'] } } });
  const byKey = Object.fromEntries(existing.map(r => [r.key, r.data]));
  const hasSnds = Array.isArray(byKey.snds) && (byKey.snds as any[]).length > 0;
  const hasIvrs = Array.isArray(byKey.ivrs) && (byKey.ivrs as any[]).length > 0;
  const hasSurvey = byKey.survey && typeof byKey.survey === 'object' && (byKey.survey as any).on;

  const welcomeId = defaultSoundId(tenantId, TENANT_DEFAULT_KEYS.welcome);
  const startId = defaultSoundId(tenantId, TENANT_DEFAULT_KEYS.nazarStart);
  const endId = defaultSoundId(tenantId, TENANT_DEFAULT_KEYS.nazarEnd);

  fs.mkdirSync(env.soundsDir, { recursive: true });
  const durs: Partial<Record<TenantDefaultKey, number>> = {};
  for (const key of Object.values(TENANT_DEFAULT_KEYS) as TenantDefaultKey[]) {
    const id = defaultSoundId(tenantId, key);
    const dest = path.join(env.soundsDir, id + '.wav');
    if (force || !fs.existsSync(dest)) materializeDefaultWav(key, dest);
    durs[key] = wavDurationSec(dest);
  }

  const snds = buildDefaultSnds(tenantId, durs);
  const ivrs = buildDefaultIvr(welcomeId);
  const survey = buildDefaultSurvey(startId, endId);

  const upsert = async (key: string, data: any) => {
    await db.tenantConfig.upsert({
      where: { tenantId_key: { tenantId, key } },
      create: { tenantId, key, data, updatedBy: opts.byUserId || null },
      update: { data, updatedBy: opts.byUserId || null },
    });
  };

  if (force || !hasSnds) await upsert('snds', snds);
  if (force || !hasIvrs) await upsert('ivrs', ivrs);
  if (force || !hasSurvey) await upsert('survey', survey);

  const defaultDest = `ivr:${TENANT_DEFAULT_IVR_ID}`;
  if (opts.setDefaultDest) {
    const t = await db.tenant.findUnique({ where: { id: tenantId }, select: { defaultDest: true } });
    if (t && !String(t.defaultDest || '').trim()) {
      await db.tenant.update({ where: { id: tenantId }, data: { defaultDest } });
    }
  }

  return {
    soundIds: { welcome: welcomeId, nazarStart: startId, nazarEnd: endId },
    ivrId: TENANT_DEFAULT_IVR_ID,
    defaultDest,
    snds: force || !hasSnds ? snds : (byKey.snds as any[]),
    ivrs: force || !hasIvrs ? ivrs : (byKey.ivrs as any[]),
    survey: force || !hasSurvey ? survey : byKey.survey,
  };
}
