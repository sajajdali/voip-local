/**
 * Tenant-owned SHSMS account credential (one key for SMS, call SMS buttons, and AI/STT).
 * Stored in TenantConfig/ConfigEntry key `sms` as `token` — never commit plaintext keys.
 */
import { PrismaService } from './prisma.service';
import { readSetting, writeSetting } from './tenant-settings';
import type { Me } from './auth';

export type ShsmsAccountView = {
  hasKey: boolean;
  keyHint: string;
};

export async function readShsmsAccountKey(db: PrismaService, tenantId?: string | null): Promise<string> {
  // No platform fallback: each tenant registers in SHSMS and enters their own key.
  const sms = await readSetting(db, 'sms', tenantId);
  return String((sms as any)?.token || '').trim();
}

export function shsmsKeyHint(key: string): string {
  return key ? '…' + key.slice(-4) : '';
}

export async function shsmsAccountView(db: PrismaService, tenantId?: string | null): Promise<ShsmsAccountView> {
  const key = await readShsmsAccountKey(db, tenantId);
  return { hasKey: !!key, keyHint: shsmsKeyHint(key) };
}

/** Upsert only the shared API key into sms settings (preserve templates / flags). */
export async function writeShsmsAccountKey(db: PrismaService, apiKey: string, me: Me): Promise<void> {
  const key = String(apiKey || '').trim();
  if (!key) return;
  const cur = ((await readSetting(db, 'sms', me.tenantId)) as any) || {};
  await writeSetting(db, 'sms', {
    enabled: !!cur.enabled,
    dryRun: cur.dryRun !== false,
    timeoutSec: Math.min(30, Math.max(5, +(cur.timeoutSec || 15) || 15)),
    token: key,
    templates: Array.isArray(cur.templates) ? cur.templates : [],
  } as any, me);
}
