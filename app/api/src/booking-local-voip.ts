/**
 * On-box Mata/Selak-shaped VoIP API for Neuron (voip-local only).
 * Booking panel «تست» and FastAGI call `baseUrl` → this host (`http://127.0.0.1:3000/api/v1/voip`).
 * No outbound calls to SelakTeb, Mata, Amiri, or other LAN appointment hosts.
 */
import { Body, Controller, Get, Headers, Post, Query, UnauthorizedException } from '@nestjs/common';
import { Public } from './auth';
import { PrismaService } from './prisma.service';

export const LOCAL_VOIP_BASE = 'http://127.0.0.1:3000/api/v1/voip';

/** Demo بخش list for bulk-import UI (kind / api_code). */
export function localCatalogSectionsPayload() {
  return {
    sections: [
      { id: 1, name: 'جراحی', api_code: '1' },
      { id: 2, name: 'جوانسازی', api_code: '12' },
      { id: 3, name: 'مزوتراپی', api_code: '3' },
      { id: 4, name: 'لیزر', api_code: '4' },
      { id: 5, name: 'مشاوره', api_code: '5' },
      { id: 6, name: 'پوست و مو', api_code: '6' },
      { id: 7, name: 'ارتوگناتیک', api_code: '7' },
      { id: 8, name: 'بافت‌برداری', api_code: '8' },
    ],
  };
}

/** Demo مطب list for bulk-import UI (place_id). */
export function localCatalogPlacesPayload() {
  return {
    places: [
      { id: 1, name: 'مطب اصلی' },
      { id: 2, name: 'مطب سعادت‌آباد' },
      { id: 3, name: 'مطب ونک' },
      { id: 4, name: 'کلینیک مرکزی' },
      { id: 5, name: 'شعبه شرق' },
    ],
  };
}

/** Stub row is a doctor when role/access is پزشک/doctor (appointment_v4 Spatie role «پزشک»). */
export function stubUserIsDoctor(r: { role?: string; access_level?: string; accessLevel?: string } | null | undefined): boolean {
  const role = String(r?.role || '').trim().toLowerCase();
  const access = String(r?.access_level ?? r?.accessLevel ?? '').trim().toLowerCase();
  return role === 'پزشک' || role === 'doctor' || role === 'physician' || access === 'doctor' || access === 'پزشک';
}

/**
 * Demo پزشک list for bulk import — ONLY doctor-role users (never admin/operator/patient).
 * ~100 doctor rows so the confirm modal stays usable at scale.
 */
export function localCatalogDoctorsPayload() {
  const named = new Map<number, string>([
    [2, 'دکتر علیرضا کاویانی'],
    [3, 'دکتر الناز میری'],
    [4, 'دکتر نمونه (پیش‌فرض)'],
    [6, 'دکتر زمانی'],
  ]);
  const doctors: { id: number; name: string; role: string; access_level: string }[] = [];
  for (const [id, name] of named) {
    doctors.push({ id, name, role: 'پزشک', access_level: 'doctor' });
  }
  // Fill remaining slots with high ids so we never look like «all users» (admin=1, …).
  for (let id = 101; doctors.length < 100; id++) {
    doctors.push({ id, name: `پزشک شماره ${id}`, role: 'پزشک', access_level: 'doctor' });
  }
  return {
    doctors: doctors.filter(stubUserIsDoctor).slice(0, 100),
    // Non-doctors live only under users[] — list_doctors must not surface them.
    users: [
      { id: 1, name: 'مدیر سیستم', role: 'admin', access_level: 'admin' },
      { id: 5, name: 'اپراتور پذیرش', role: 'اپراتور', access_level: 'operator' },
      { id: 7, name: 'بیمار آزمایشی', role: 'بیمار', access_level: 'patient' },
      { id: 8, name: 'منشی', role: 'منشی', access_level: 'secretary' },
    ],
  };
}

/** Slot timestamps (unix sec) for the next few local afternoons — enough for parseDays + UI smoke. */
export function localListDaysPayload(doctorId: string, kind: string) {
  const doc = String(doctorId || '4').replace(/[^\d]/g, '') || '4';
  const setting = String(kind || '1').replace(/[^\d]/g, '') || '1';
  const empty_times: Record<string, { times: { timestamp: number; from: string }[] }> = {};
  const start = new Date();
  start.setMinutes(0, 0, 0);
  for (let d = 1; d <= 3; d++) {
    const day = new Date(start.getTime() + d * 864e5);
    day.setHours(10, 0, 0, 0);
    const times = [0, 1, 2, 3].map((i) => {
      const t = new Date(day.getTime() + i * 30 * 60e3);
      const hh = String(t.getHours()).padStart(2, '0');
      const mm = String(t.getMinutes()).padStart(2, '0');
      return { timestamp: Math.floor(t.getTime() / 1000), from: `${hh}:${mm}` };
    });
    empty_times[`day${d}`] = { times };
  }
  return {
    doctor_selected: +doc || 4,
    appointment_setting_id: +setting || 1,
    empty_times,
  };
}

/** Rewrite known external / off-box booking hosts to the on-Neuron stub. */
export function localizeBookingBaseUrl(url: string): string {
  const u = String(url || '').trim();
  if (!u) return LOCAL_VOIP_BASE;
  try {
    const host = new URL(u).hostname;
    const offBox = (
      host === 'v2.selakteb.com' ||
      host.endsWith('selakteb.com') ||
      host === 'app.mata-app.com' ||
      host.endsWith('mata-app.com') ||
      host === '192.168.88.254' || // Mac appointment — not Neuron
      host === 'nobat1.test'
    );
    if (offBox) return LOCAL_VOIP_BASE;
  } catch { /* keep */ }
  return u;
}

@Public()
@Controller('v1/voip')
export class LocalVoipController {
  constructor(private db: PrismaService) {}

  private async credsOk(authorization?: string): Promise<boolean> {
    const h = String(authorization || '');
    if (!h.startsWith('Basic ')) return false;
    let decoded = '';
    try { decoded = Buffer.from(h.slice(6), 'base64').toString('utf8'); } catch { return false; }
    const i = decoded.indexOf(':');
    if (i < 0) return false;
    const user = decoded.slice(0, i);
    const pass = decoded.slice(i + 1);

    const plat = await this.db.configEntry.findUnique({ where: { key: 'booking' } });
    const pd = (plat?.data || {}) as { user?: string; pass?: string };
    if (pd.user && user === String(pd.user) && pass === String(pd.pass || '')) return true;

    const rows = await this.db.tenantConfig.findMany({ where: { key: 'booking' }, take: 50 });
    for (const row of rows) {
      const d = row.data as { user?: string; pass?: string };
      if (d?.user && user === String(d.user) && pass === String(d.pass || '')) return true;
    }
    // No credentials configured yet: allow any Basic for local smoke.
    if (!pd.user && !pd.pass) return true;
    return false;
  }

  private async gate(authorization?: string) {
    if (!(await this.credsOk(authorization))) throw new UnauthorizedException('Unauthorized');
  }

  @Get('list_days')
  async listDays(
    @Headers('authorization') authorization: string | undefined,
    @Query('doctor_id') doctorId: string,
    @Query('kind') kind: string,
  ) {
    await this.gate(authorization);
    return localListDaysPayload(doctorId, kind);
  }

  /** Catalog for voip-local bulk import (بخش → kind). */
  @Get('list_sections')
  async listSections(@Headers('authorization') authorization: string | undefined) {
    await this.gate(authorization);
    return localCatalogSectionsPayload();
  }

  /** Catalog for voip-local bulk import (مطب → place_id). */
  @Get('list_places')
  async listPlaces(@Headers('authorization') authorization: string | undefined) {
    await this.gate(authorization);
    return localCatalogPlacesPayload();
  }

  /** Catalog for voip-local bulk import (پزشک → doctor_id). Doctor role only. */
  @Get('list_doctors')
  async listDoctors(
    @Headers('authorization') authorization: string | undefined,
    @Query('role') role?: string,
  ) {
    await this.gate(authorization);
    const payload = localCatalogDoctorsPayload();
    // Honor ?role=پزشک|doctor when present; always drop non-doctor rows.
    const want = String(role || '').trim().toLowerCase();
    const doctors = payload.doctors.filter((d) => {
      if (!stubUserIsDoctor(d)) return false;
      if (!want) return true;
      return want === 'پزشک' || want === 'doctor' || want === 'physician'
        || String(d.role).toLowerCase() === want
        || String(d.access_level).toLowerCase() === want;
    });
    return { doctors };
  }

  @Post('appointment/store')
  async store(@Headers('authorization') authorization: string | undefined) {
    await this.gate(authorization);
    const code = String(10000000 + Math.floor(Math.random() * 89999999));
    return { status: true, appointmentCode: code, message: 'local-stub' };
  }

  @Post('appointment/tracking')
  async tracking(@Headers('authorization') authorization: string | undefined) {
    await this.gate(authorization);
    return { status: false, message: 'local-stub: not found' };
  }

  @Post('appointment/cancel')
  async cancel(@Headers('authorization') authorization: string | undefined) {
    await this.gate(authorization);
    return { status: true, message: 'local-stub' };
  }

  @Post('appointment/approve')
  async approve(@Headers('authorization') authorization: string | undefined) {
    await this.gate(authorization);
    return { status: true, message: 'local-stub' };
  }

  @Post('send_mata_link')
  async mata(@Headers('authorization') authorization: string | undefined, @Body() _b: any) {
    await this.gate(authorization);
    return { status: true, message: 'local-stub' };
  }
}
