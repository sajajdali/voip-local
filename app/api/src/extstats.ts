// «آمار داخلی‌ها»: per-extension totals — calls, booking, appointments, operator answered/unanswered.
import { BadRequestException, Controller, Get, Query } from '@nestjs/common';
import { CurrentUser, Me, Perm } from './auth';
import { jalaliToDate } from './jalali';
import { PrismaService } from './prisma.service';
import { ConfigStore } from './config';

const J = /^\d{4}\/\d{2}\/\d{2}$/;
const pct = (a: number, b: number) => (b ? Math.round((a / b) * 1000) / 10 : 0);

@Controller('reports')
export class ExtStatsController {
  constructor(private db: PrismaService, private cfg: ConfigStore) {}

  private async tenantScope(me: Me) {
    if (!me.tenantId) return null;
    const dids = (await this.db.didAssignment.findMany({ where: { tenantId: me.tenantId }, select: { did: true } })).map(d => d.did);
    return { tenantId: me.tenantId, dids };
  }

  @Get('ext-analytics')
  @Perm('reports')
  async extAnalytics(
    @CurrentUser() me: Me,
    @Query('from') from: string,
    @Query('to') to: string,
  ) {
    if (!J.test(from || '') || !J.test(to || '') || from > to) throw new BadRequestException('بازه تاریخ نامعتبر است');
    const scope = await this.tenantScope(me);
    const callWhere: any = { date: { gte: from, lte: to }, dir: 'in' };
    if (scope) {
      callWhere.OR = [{ tenantId: scope.tenantId }, ...(scope.dids.length ? [{ did: { in: scope.dids } }] : [])];
    }

    const [calls, extsCfg, users] = await Promise.all([
      this.db.call.findMany({
        where: callWhere,
        select: {
          id: true, phone: true, date: true, time: true, st: true, opExt: true,
          queue: true, wait: true, dur: true, recPath: true, tenantId: true, did: true,
        },
        orderBy: { startedAt: 'asc' },
      }),
      scope ? this.cfg.tenantAll(scope.tenantId) : this.cfg.all(),
      this.db.user.findMany({
        where: { ext: { not: null }, ...(me.tenantId ? { tenantId: me.tenantId } : {}) },
        select: { name: true, ext: true },
      }),
    ]);

    const ids = calls.map(c => c.id);
    const [events, bookings] = await Promise.all([
      ids.length
        ? this.db.callEvent.findMany({
            where: { callId: { in: ids }, event: { in: ['call.queued', 'call.ringing', 'call.answered', 'preferred.missed', 'call.ivr'] } },
            orderBy: [{ callId: 'asc' }, { seq: 'asc' }],
          })
        : Promise.resolve([] as any[]),
      this.db.bookingLog.findMany({
        where: {
          at: { gte: new Date(jalaliToDate(from).getTime() - 3.5 * 3600e3), lte: new Date(jalaliToDate(to).getTime() + (24 - 3.5) * 3600e3) },
          ...(scope ? { tenantId: scope.tenantId } : {}),
        },
        select: { callId: true, kind: true, result: true, caller: true, mobile: true },
      }),
    ]);

    const byCall = new Map<string, any[]>();
    for (const e of events) {
      if (!byCall.has(e.callId)) byCall.set(e.callId, []);
      byCall.get(e.callId)!.push(e);
    }
    const bookByCall = new Map<string, any[]>();
    for (const b of bookings) {
      if (!b.callId) continue;
      if (!bookByCall.has(b.callId)) bookByCall.set(b.callId, []);
      bookByCall.get(b.callId)!.push(b);
    }

    const extName = new Map<string, string>();
    for (const e of (extsCfg.exts || []) as any[]) {
      const n = String(e?.n || '').replace(/\D/g, '');
      if (n) extName.set(n, e.name || `داخلی ${n}`);
    }
    for (const u of users) if (u.ext) extName.set(String(u.ext).replace(/\D/g, ''), u.name);

    type Agg = {
      ext: string; name: string;
      total: number; booking: number; booked: number;
      operator: number; answered: number; unanswered: number;
      recorded: number;
    };
    const ops = new Map<string, Agg>();
    const ensure = (ext: string) => {
      const n = String(ext || '').replace(/\D/g, '');
      if (!n) return null;
      if (!ops.has(n)) ops.set(n, {
        ext: n, name: extName.get(n) || `داخلی ${n}`,
        total: 0, booking: 0, booked: 0, operator: 0, answered: 0, unanswered: 0, recorded: 0,
      });
      return ops.get(n)!;
    };

    // Seed every known extension so empty rows still appear
    for (const n of extName.keys()) ensure(n);

    let tenantBooking = 0, tenantBooked = 0, tenantRecorded = 0;

    for (const c of calls) {
      const evs = byCall.get(c.id) || [];
      const books = bookByCall.get(c.id) || [];
      const hitBooking = books.length > 0
        || /نوبت|book/i.test(c.queue || '')
        || evs.some(e => e.event === 'call.ivr' && /نوبت|book/i.test(String((e.payload as any)?.data?.Label || (e.payload as any)?.Label || '')));
      const gotAppt = books.some(b => b.result === 'booked');
      if (hitBooking) tenantBooking++;
      if (gotAppt) tenantBooked++;
      if (c.recPath) tenantRecorded++;

      const ringExts = new Set<string>();
      for (const e of evs) {
        if (e.event !== 'call.ringing' && e.event !== 'preferred.missed' && e.event !== 'call.answered') continue;
        const p = (e.payload && (e.payload as any).data) || e.payload || {};
        const ext = String(p.extension || p.ext || '').replace(/\D/g, '');
        if (ext) ringExts.add(ext);
      }
      if (c.opExt) ringExts.add(String(c.opExt).replace(/\D/g, ''));

      const queued = evs.some(e => e.event === 'call.queued') || /صف|پذیرش|اپراتور|انحراف|IVR/i.test(c.queue || '');
      const isAns = c.st === 'answered' || c.st === 'transferred';
      const isMiss = c.st === 'missed' || c.st === 'voicemail';

      for (const ext of ringExts) {
        const a = ensure(ext);
        if (!a) continue;
        a.total++;
        if (hitBooking) a.booking++;
        if (gotAppt) a.booked++;
        if (queued || /انحراف|اپراتور|صف/i.test(c.queue || '')) {
          a.operator++;
          if (isAns && c.opExt && String(c.opExt).replace(/\D/g, '') === ext) a.answered++;
          else if (isMiss || (isAns && String(c.opExt || '').replace(/\D/g, '') !== ext)) a.unanswered++;
          else if (isAns) a.answered++;
          else a.unanswered++;
        }
        if (c.recPath) a.recorded++;
      }
    }

    // Booking-only legs with no extension: still count in tenant totals (already done)

    const rows = [...ops.values()]
      .sort((a, b) => b.total - a.total || a.ext.localeCompare(b.ext))
      .map(a => ({
        ...a,
        answerRate: pct(a.answered, a.operator),
        bookRate: pct(a.booked, a.booking),
        recRate: pct(a.recorded, a.total),
      }));

    return {
      from, to,
      recording: {
        mode: 'always',
        label: 'ضبط کامل همه تماس‌ها (مستأجر)',
        note: 'مسیرهای ورودی این مستأجر با حالت always و همه داخلی‌ها با ضبط فعال تولید می‌شوند؛ انحراف اپراتور هم CC_RECMODE=always می‌گذارد.',
        recorded: tenantRecorded,
        total: calls.length,
        rate: pct(tenantRecorded, calls.length),
      },
      summary: {
        total: calls.length,
        booking: tenantBooking,
        booked: tenantBooked,
        operator: rows.reduce((n, r) => n + r.operator, 0),
        answered: rows.reduce((n, r) => n + r.answered, 0),
        unanswered: rows.reduce((n, r) => n + r.unanswered, 0),
      },
      exts: rows,
    };
  }
}
