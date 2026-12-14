// «اتصال زیبایار» + «ارتباط با اپراتورها»: preferred-agent (Zibayar) connect analytics from
// CallEvent markers (call.ringing target=preferred, preferred.missed, call.answered) + Call CDR fields.
import { BadRequestException, Controller, Get, Query } from '@nestjs/common';
import { CurrentUser, Me, Perm } from './auth';
import { jalaliDate, jalaliToDate } from './jalali';
import { PrismaService } from './prisma.service';
import { apptCard, isApptCrm } from './patients';

const J = /^\d{4}\/\d{2}\/\d{2}$/;
const pct = (a: number, b: number) => (b ? Math.round((a / b) * 1000) / 10 : 0);

type Ev = { callId: string; event: string; seq: number; occurredAt: Date; payload: any };
type CallRow = {
  id: string; phone: string; date: string; time: string; st: string; opExt: string | null;
  queue: string; wait: number; dur: number; startedAt: Date; tenantId: string | null; did: string | null;
};

/** Classify a cached CRM dossier for answered-call analytics. */
export function dossierClass(crm: any): 'priorVip' | 'noAppt' | 'unknown' {
  if (!crm || typeof crm !== 'object') return 'unknown';
  if (crm.found === false) return 'noAppt';
  if (isApptCrm(crm)) {
    const card = apptCard(crm);
    const tot = Number(crm.appointments_total ?? card?.total ?? 0) || 0;
    const appts = Array.isArray(card?.appointments) ? card!.appointments.length
      : Array.isArray(crm.appointments) ? crm.appointments.length : 0;
    if (tot > 0 || appts > 0) return 'priorVip';
    return 'noAppt';
  }
  // Dastgheib-style: services history counts as prior
  if (crm.found === true && Array.isArray(crm.services) && crm.services.length > 0) return 'priorVip';
  if (crm.found === true) return 'noAppt';
  return 'unknown';
}

export function dataOf(ev: Ev): any {
  const p = ev.payload;
  if (p && typeof p === 'object' && p.data && typeof p.data === 'object') return p.data;
  return p && typeof p === 'object' ? p : {};
}

export function isPreferredRing(ev: Ev) {
  if (ev.event !== 'call.ringing') return false;
  const d = dataOf(ev);
  return d.target === 'preferred' || d.preferred === true;
}

export type ZibayarOutcome = 'zibayar' | 'other' | 'missed' | 'none';

export type ZibayarClass = {
  attempted: boolean;
  zibayarExt: string;
  zibayarAnswered: boolean;
  zibayarMissed: boolean;
  answerExt: string;
  callAnswered: boolean;
  /** zibayar = زیبایار جواب داد · other = کس دیگری جواب داد · missed = هیچ‌کس · none = اصلاً زنگ زیبایار نبود */
  outcome: ZibayarOutcome;
};

/**
 * Per-inbound-call Zibayar (preferred-agent) classification from dialplan/AMI CallEvents.
 * attempted = dialplan tried to ring the caller's Zibayar agent (preferred ring or preferred.missed).
 */
export function classifyZibayar(c: Pick<CallRow, 'st' | 'opExt'>, evs: Ev[]): ZibayarClass {
  const prefRings = evs.filter(isPreferredRing);
  const prefMissEv = evs.filter(e => e.event === 'preferred.missed');
  const answeredEv = evs.find(e => e.event === 'call.answered');

  const zibayarExt = prefRings.length
    ? String(dataOf(prefRings[0]).extension || '').replace(/\D/g, '')
    : (prefMissEv[0] ? String(dataOf(prefMissEv[0]).extension || '').replace(/\D/g, '') : '');

  const attempted = prefRings.length > 0 || prefMissEv.length > 0;
  let zibayarAnswered = false;
  let zibayarMissed = false;
  if (attempted) {
    if (prefMissEv.length > 0) {
      // Explicit miss marker → any later answer is not Zibayar.
      zibayarMissed = true;
    } else {
      const ansExt = answeredEv
        ? String(dataOf(answeredEv).extension || c.opExt || '').replace(/\D/g, '')
        : String(c.opExt || '').replace(/\D/g, '');
      const answeredOk = (c.st === 'answered' || c.st === 'transferred') && !!zibayarExt && ansExt === zibayarExt;
      if (answeredOk) zibayarAnswered = true;
      else zibayarMissed = true;
    }
  }

  const answerExt = (c.opExt || (answeredEv ? String(dataOf(answeredEv).extension || '').replace(/\D/g, '') : '') || '').replace(/\D/g, '');
  const callAnswered = c.st === 'answered' || c.st === 'transferred';

  let outcome: ZibayarOutcome = 'none';
  if (attempted) {
    if (zibayarAnswered) outcome = 'zibayar';
    else if (callAnswered && answerExt && answerExt !== zibayarExt) outcome = 'other';
    else if (callAnswered && answerExt && answerExt === zibayarExt && prefMissEv.length > 0) {
      // Miss marker then somehow same ext answered later (queue re-ring) — treat as other path that landed on same agent
      outcome = 'other';
    } else outcome = 'missed';
  }

  return { attempted, zibayarExt, zibayarAnswered, zibayarMissed, answerExt, callAnswered, outcome };
}

@Controller('reports')
export class OpConnController {
  constructor(private db: PrismaService) {}

  private async tenantScope(me: Me) {
    if (!me.tenantId) return null;
    const dids = (await this.db.didAssignment.findMany({ where: { tenantId: me.tenantId }, select: { did: true } })).map(d => d.did);
    return { tenantId: me.tenantId, dids };
  }

  /** Full Zibayar inbound report (also powers «ارتباط با اپراتورها» aggregates). */
  @Get('opconn')
  @Perm('reports')
  async opconn(
    @CurrentUser() me: Me,
    @Query('from') from: string,
    @Query('to') to: string,
    @Query('op') op = 'all',
    @Query('outcome') outcomeFilter = 'all',
  ) {
    if (!J.test(from || '') || !J.test(to || '') || from > to) throw new BadRequestException('بازه تاریخ نامعتبر است');
    const scope = await this.tenantScope(me);
    const where: any = { date: { gte: from, lte: to }, dir: 'in' };
    if (scope) {
      where.OR = [{ tenantId: scope.tenantId }, ...(scope.dids.length ? [{ did: { in: scope.dids } }] : [])];
    }
    const calls = await this.db.call.findMany({
      where,
      select: {
        id: true, phone: true, date: true, time: true, st: true, opExt: true,
        queue: true, wait: true, dur: true, startedAt: true, tenantId: true, did: true,
      },
      orderBy: { startedAt: 'desc' },
    }) as CallRow[];

    const ids = calls.map(c => c.id);
    const events = ids.length
      ? await this.db.callEvent.findMany({
          where: { callId: { in: ids }, event: { in: ['call.queued', 'call.ringing', 'call.answered', 'preferred.missed'] } },
          orderBy: [{ callId: 'asc' }, { seq: 'asc' }],
        }) as Ev[]
      : [];

    const byCall = new Map<string, Ev[]>();
    for (const e of events) {
      if (!byCall.has(e.callId)) byCall.set(e.callId, []);
      byCall.get(e.callId)!.push(e);
    }

    const phones = [...new Set(calls.map(c => c.phone).filter(p => /^09\d{9}$/.test(p)))];
    const patients = phones.length
      ? await this.db.patient.findMany({ where: { phone: { in: phones } }, select: { phone: true, name: true, crm: true } })
      : [];
    const crmByPhone = new Map(patients.map(p => [p.phone, p.crm]));
    const nameByPhone = new Map(patients.map(p => [p.phone, p.name || '']));

    // Prior calls before range start (Asia/Tehran calendar day). jalaliToDate is UTC midnight of
    // that Gregorian day; subtract Tehran offset so "دیروز" matches clinic wall-clock.
    const TEHRAN = 3.5 * 3600e3;
    const rangeStart = new Date(jalaliToDate(from).getTime() - TEHRAN);
    const priorCounts = phones.length
      ? await this.db.call.groupBy({
          by: ['phone'],
          where: { phone: { in: phones }, startedAt: { lt: rangeStart } },
          _count: { _all: true },
        })
      : [];
    const priorBeforeRange = new Map(priorCounts.map(r => [r.phone, r._count._all]));
    // Also count calls earlier in-range when iterating chronologically
    const seenInRange = new Map<string, number>();

    const users = await this.db.user.findMany({
      where: {
        ext: { not: null },
        ...(me.tenantId ? { tenantId: me.tenantId } : {}),
      },
      select: { name: true, ext: true, apiId: true },
    });
    const extName = new Map<string, string>();
    for (const u of users) if (u.ext) extName.set(u.ext, u.name);

    type OpAgg = {
      ext: string; name: string;
      prefAttempts: number; prefAnswered: number; prefMissed: number;
      queueConnect: number; queueAbandon: number;
      answered: number; newNumbers: number; noAppt: number; priorVip: number; unknownDossier: number;
      talkSec: number;
      /** When this ext answered a call after Zibayar missed */
      tookAfterMiss: number;
    };
    const ops = new Map<string, OpAgg>();
    const ensure = (ext: string) => {
      if (!ops.has(ext)) ops.set(ext, {
        ext, name: extName.get(ext) || `داخلی ${ext}`,
        prefAttempts: 0, prefAnswered: 0, prefMissed: 0,
        queueConnect: 0, queueAbandon: 0,
        answered: 0, newNumbers: 0, noAppt: 0, priorVip: 0, unknownDossier: 0, talkSec: 0,
        tookAfterMiss: 0,
      });
      return ops.get(ext)!;
    };

    let prefAttempts = 0, prefAnswered = 0, prefMissed = 0;
    let queueConnect = 0, queueAbandon = 0;
    let answeredTotal = 0, newNumbers = 0, noAppt = 0, priorVip = 0, unknownDossier = 0;
    let failAnsweredOther = 0, failUnanswered = 0;
    const failByExt = new Map<string, { ext: string; name: string; n: number }>();

    const opFilter = op && op !== 'all' ? String(op).replace(/\D/g, '') : '';
    const outFilter = ['zibayar', 'other', 'missed', 'attempted', 'all'].includes(outcomeFilter) ? outcomeFilter : 'all';

    const zibayarCalls: any[] = [];
    // Chronological for prior-number counting, then reverse for display
    const chrono = [...calls].sort((a, b) => a.startedAt.getTime() - b.startedAt.getTime());

    for (const c of chrono) {
      const evs = byCall.get(c.id) || [];
      const z = classifyZibayar(c, evs);
      const prefRings = evs.filter(isPreferredRing);
      const prefMissEv = evs.filter(e => e.event === 'preferred.missed');
      const queued = evs.some(e => e.event === 'call.queued') || /صف|پذیرش|IVR|زیبایار/i.test(c.queue || '');

      const prefExt = z.zibayarExt;
      const thisPrefAttempt = z.attempted;
      const thisPrefAnswered = z.zibayarAnswered;
      const thisPrefMissed = z.zibayarMissed;
      const spokeExt = z.answerExt || null;
      const isAns = z.callAnswered;
      const isAbandon = queued && (c.st === 'missed' || c.st === 'voicemail');
      const isConnect = queued && isAns && !!spokeExt;

      if (opFilter) {
        const touches = (prefExt === opFilter) || (spokeExt === opFilter)
          || prefRings.some(e => String(dataOf(e).extension || '') === opFilter)
          || prefMissEv.some(e => String(dataOf(e).extension || '') === opFilter);
        if (!touches) {
          seenInRange.set(c.phone, (seenInRange.get(c.phone) || 0) + 1);
          continue;
        }
      }

      if (thisPrefAttempt) {
        prefAttempts++;
        if (prefExt) ensure(prefExt).prefAttempts++;
      }
      if (thisPrefAnswered) {
        prefAnswered++;
        if (prefExt) ensure(prefExt).prefAnswered++;
      }
      if (thisPrefMissed) {
        prefMissed++;
        if (prefExt) ensure(prefExt).prefMissed++;
        if (isAns && spokeExt) {
          // Someone took the call after Zibayar missed (queue / IVR / later re-ring — even same ext).
          failAnsweredOther++;
          ensure(spokeExt).tookAfterMiss++;
          const row = failByExt.get(spokeExt) || { ext: spokeExt, name: extName.get(spokeExt) || `داخلی ${spokeExt}`, n: 0 };
          row.n++;
          failByExt.set(spokeExt, row);
        } else if (!isAns) {
          failUnanswered++;
        }
      }
      if (isConnect && spokeExt) {
        queueConnect++;
        ensure(spokeExt).queueConnect++;
      }
      if (isAbandon) {
        queueAbandon++;
        if (prefExt) ensure(prefExt).queueAbandon++;
      }

      if (isAns && spokeExt) {
        answeredTotal++;
        const row = ensure(spokeExt);
        row.answered++;
        row.talkSec += c.dur || 0;

        const earlier = (priorBeforeRange.get(c.phone) || 0) + (seenInRange.get(c.phone) || 0);
        const isNew = earlier === 0;
        if (isNew) { newNumbers++; row.newNumbers++; }

        const klass = dossierClass(crmByPhone.get(c.phone));
        if (klass === 'priorVip') { priorVip++; row.priorVip++; }
        else if (klass === 'noAppt') { noAppt++; row.noAppt++; }
        else { unknownDossier++; row.unknownDossier++; }
      }

      if (thisPrefAttempt) {
        const include =
          outFilter === 'all' || outFilter === 'attempted'
          || (outFilter === 'zibayar' && z.outcome === 'zibayar')
          || (outFilter === 'other' && z.outcome === 'other')
          || (outFilter === 'missed' && z.outcome === 'missed');
        if (include) {
          const zName = prefExt ? (extName.get(prefExt) || (prefRings[0] ? dataOf(prefRings[0]).operator : null) || (prefMissEv[0] ? dataOf(prefMissEv[0]).operator : null) || `داخلی ${prefExt}`) : '';
          const aName = spokeExt ? (extName.get(spokeExt) || `داخلی ${spokeExt}`) : '';
          zibayarCalls.push({
            id: c.id,
            date: c.date,
            time: c.time,
            phone: c.phone,
            name: nameByPhone.get(c.phone) || '',
            did: c.did || '',
            queue: c.queue || '',
            st: c.st,
            wait: c.wait || 0,
            dur: c.dur || 0,
            attempted: true,
            zibayarExt: prefExt || null,
            zibayarName: zName || null,
            zibayarAnswered: thisPrefAnswered,
            answerExt: isAns && spokeExt ? spokeExt : null,
            answerName: isAns && spokeExt ? aName : null,
            outcome: z.outcome,
            outcomeLabel: z.outcome === 'zibayar' ? 'زیبایار پاسخ داد'
              : z.outcome === 'other' ? 'دیگری پاسخ داد'
              : z.outcome === 'missed' ? 'بی‌پاسخ'
              : '—',
          });
        }
      }

      seenInRange.set(c.phone, (seenInRange.get(c.phone) || 0) + 1);
    }

    // Newest first for the UI table
    zibayarCalls.sort((a, b) => `${b.date} ${b.time}`.localeCompare(`${a.date} ${a.time}`) || b.id.localeCompare(a.id));

    const operators = [...ops.values()]
      .filter(o => !opFilter || o.ext === opFilter)
      .sort((a, b) => b.answered - a.answered || b.prefAttempts - a.prefAttempts || a.ext.localeCompare(b.ext))
      .map(o => ({
        ...o,
        prefAnswerRate: pct(o.prefAnswered, o.prefAttempts),
        queueAnswerRate: pct(o.queueConnect, o.queueConnect + o.queueAbandon),
        newPct: pct(o.newNumbers, o.answered),
        noApptPct: pct(o.noAppt, o.answered),
        priorVipPct: pct(o.priorVip, o.answered),
      }));

    const dossierAnswered = newNumbers + noAppt + priorVip + unknownDossier;
    const failAnsweredBy = [...failByExt.values()].sort((a, b) => b.n - a.n || a.ext.localeCompare(b.ext));

    return {
      from, to,
      inboundTotal: calls.length,
      summary: {
        prefAttempts, prefAnswered, prefMissed,
        prefAnswerRate: pct(prefAnswered, prefAttempts),
        /** Aliases for the Zibayar report UI */
        wanted: prefAttempts,
        succeeded: prefAnswered,
        failed: prefMissed,
        failAnsweredOther,
        failUnanswered,
        successRate: pct(prefAnswered, prefAttempts),
        queueConnect, queueAbandon,
        queueAnswerRate: pct(queueConnect, queueConnect + queueAbandon),
        answeredTotal, newNumbers, noAppt, priorVip, unknownDossier,
        newPct: pct(newNumbers, answeredTotal),
        noApptPct: pct(noAppt, answeredTotal),
        priorVipPct: pct(priorVip, answeredTotal),
      },
      charts: {
        preferred: [
          { key: 'answered', label: 'زیبایار پاسخ داد', n: prefAnswered, pct: pct(prefAnswered, prefAttempts) },
          { key: 'missed', label: 'زیبایار پاسخ نداد', n: prefMissed, pct: pct(prefMissed, prefAttempts) },
        ],
        failFate: [
          { key: 'other', label: 'دیگری پاسخ داد', n: failAnsweredOther, pct: pct(failAnsweredOther, prefMissed) },
          { key: 'none', label: 'بی‌پاسخ ماند', n: failUnanswered, pct: pct(failUnanswered, prefMissed) },
        ],
        queue: [
          { key: 'connect', label: 'وصل به اپراتور از صف', n: queueConnect, pct: pct(queueConnect, queueConnect + queueAbandon) },
          { key: 'abandon', label: 'رها کردن صف', n: queueAbandon, pct: pct(queueAbandon, queueConnect + queueAbandon) },
        ],
        dossier: [
          { key: 'new', label: 'شمارهٔ جدید', n: newNumbers, pct: pct(newNumbers, answeredTotal) },
          { key: 'noAppt', label: 'بدون نوبت', n: noAppt, pct: pct(noAppt, answeredTotal) },
          { key: 'priorVip', label: 'نوبت قبلی / ویژه', n: priorVip, pct: pct(priorVip, answeredTotal) },
          ...(unknownDossier ? [{ key: 'unknown', label: 'پرونده نامشخص', n: unknownDossier, pct: pct(unknownDossier, answeredTotal) }] : []),
        ],
        dossierBase: dossierAnswered,
      },
      /** Who answered after Zibayar did not */
      failAnsweredBy,
      /** Per inbound call that attempted Zibayar connection */
      calls: zibayarCalls,
      operators,
      ops: [...extName.entries()].map(([ext, name]) => ({ ext, name })).sort((a, b) => a.ext.localeCompare(b.ext)),
      generatedAt: new Date().toISOString(),
      today: jalaliDate(new Date()),
    };
  }

  /** Alias: same payload, Zibayar-focused name for bookmarks / docs. */
  @Get('zibayar')
  @Perm('reports')
  zibayar(
    @CurrentUser() me: Me,
    @Query('from') from: string,
    @Query('to') to: string,
    @Query('op') op = 'all',
    @Query('outcome') outcome = 'all',
  ) {
    return this.opconn(me, from, to, op, outcome);
  }
}
