// Calls: bootstrap payload, call list, click-to-call, dialplan hooks, follow-up workflow, recordings.
import { BadRequestException, Body, Controller, ForbiddenException, Get, Injectable, Logger, NotFoundException, Param, Post, Query, Req, Res } from '@nestjs/common';
import { execFile } from 'child_process';
import type { Request, Response } from 'express';
import * as fs from 'fs';
import * as path from 'path';
import { promisify } from 'util';
import * as bcrypt from 'bcryptjs';
import * as ExcelJS from 'exceljs';
import { AiService } from './ai';
import { SECTIONS, can } from './perms';
import { AiAgentService } from './aiagent';
import { AsteriskService } from './asterisk/asterisk.service';
import { AllowPaywall, CurrentUser, Me, Public, Roles, Perm } from './auth';
import { Bus } from './bus';
import { ConfigStore } from './config';
import { env } from './env';
import { hhmm, jalaliDate, jalaliToDate, jAddDays, todayJ } from './jalali';
import { PatientsService, daysSince } from './patients';
import { PrismaService } from './prisma.service';
import { WebhookService, publicSurvey } from './webhook';
import { referralsByCall } from './referrals';
import { cleanFeatures, normalizeInboundDid, planLabel, tenantAccess } from './tenant-scope';
import { assertTenantStorageRoom, callStorageBytes, DEFAULT_STORAGE_MB, storageSnapshot, tenantUsedBytes } from './tenant-storage';

const run = promisify(execFile);
const digits = (s: any) => String(s ?? '')
  .replace(/[۰-۹]/g, (x) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(x)))
  .replace(/[٠-٩]/g, (x) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(x)))
  .replace(/\D/g, '');
/** Operator delivers mobiles as 9…, 98… or 0098…; store them in the standard 0… form. */
/** The call list carries the analysis but not the chat turns, and only the start of a long transcript. */
function listAi(ai: any) {
  if (!ai) return ai;
  const { chat, coach, ...rest } = ai;
  return { ...rest, tx: typeof rest.tx === 'string' && rest.tx.length > 600 ? rest.tx.slice(0, 600) + '…' : rest.tx, hasChat: Array.isArray(chat) && chat.length > 0 };
}

/** List view of an AI conversation: what happened, without the full transcript. */
function convBrief(c: any) {
  if (!c) return null;
  const lines = Array.isArray(c.lines) ? c.lines : [];
  return { endReason: c.endReason || '', turns: lines.filter((l: any) => l.role !== 'event').length, events: lines.filter((l: any) => l.role === 'event').map((l: any) => ({ name: l.name, status: l.status })) };
}

/** Panel text for the last surgery: Jalali date and how long ago. */
function surgeryText(iso: string | null | undefined) {
  const days = daysSince(iso);
  if (days == null) return iso && !/^\d{4}-/.test(iso) ? iso : '—';
  return jalaliDate(new Date(iso + 'T12:00:00Z')) + ' (' + (days === 0 ? 'امروز' : days.toLocaleString('fa-IR') + ' روز پیش') + ')';
}

export function normalizePhone(raw: string) {
  const d = String(raw || '').replace(/\D/g, '');
  if (/^0098\d{10}$/.test(d)) return '0' + d.slice(4);
  if (/^98\d{10}$/.test(d)) return '0' + d.slice(2);
  if (/^9\d{9}$/.test(d)) return '0' + d;
  return d;
}
export const faDigits = (t: string) => t.replace(/\d/g, d => '۰۱۲۳۴۵۶۷۸۹'[+d]);
export const fmtPhone = (p: string) => (/^09\d{9}$/.test(p) ? `${p.slice(0, 4)} ${p.slice(4, 7)} ${p.slice(7)}` : p);

/** Duration (s) and 56 loudness bars of a recording, for the waveform in the voicemail view. */
export async function audioInfo(file: string) {
  try {
    const { stdout } = await run('ffmpeg', ['-v', 'quiet', '-i', file, '-ac', '1', '-ar', '2000', '-f', 's16le', '-'], { encoding: 'buffer', maxBuffer: 64 * 1024 * 1024 });
    const n = Math.floor(stdout.length / 2);
    if (!n) return { dur: 0, wave: [] as number[] };
    const bins = 56, per = Math.max(1, Math.floor(n / bins)), wave: number[] = [];
    let max = 1;
    const rms: number[] = [];
    for (let b = 0; b < bins; b++) {
      let s = 0;
      for (let i = b * per; i < Math.min(n, (b + 1) * per); i++) { const v = stdout.readInt16LE(i * 2); s += v * v; }
      const r = Math.sqrt(s / per); rms.push(r); if (r > max) max = r;
    }
    for (const r of rms) wave.push(6 + Math.round((r / max) * 34));
    return { dur: Math.round(n / 2000), wave };
  } catch { return { dur: 0, wave: [] as number[] }; }
}

interface Orig { opExt: string; number: string; name: string; vmId: string | null; userId: string; at: number; note?: string; callId?: string; sip?: string }

/** Soft rate limit for inbound test originates (per user). */
export function assertSimulateInboundRate(hits: number[], now = Date.now(), windowMs = 60_000, max = 5) {
  const recent = hits.filter(t => now - t < windowMs);
  if (recent.length >= max) {
    const wait = Math.ceil((windowMs - (now - recent[0])) / 1000);
    throw new BadRequestException(`لطفاً ${wait} ثانیه صبر کنید و دوباره تست کنید`);
  }
  recent.push(now);
  return recent;
}

@Injectable()
export class CallsService {
  private log = new Logger('Calls');
  origs = new Map<string, Orig>();
  /** userId → recent simulate-inbound timestamps */
  simHits = new Map<string, number[]>();

  constructor(private db: PrismaService, private bus: Bus, private patients: PatientsService, private store: ConfigStore, private ai: AiService, private ast: AsteriskService, private hooks: WebhookService, private aiAgent: AiAgentService) {
    ast.on('ami', (m: any) => {
      // Operator did not pick up the originate: no channel reached the dialplan, so log it here.
      if (m.Event === 'OriginateResponse' && m.Response === 'Failure') {
        for (const [id, o] of this.origs) if (m.Exten === o.number && String(m.Channel || '').includes(o.opExt)) { this.endOrig(id, false).catch(() => {}); break; }
      }
    });
    setInterval(() => { const t = Date.now(); for (const [id, o] of this.origs) if (t - o.at > 3 * 3600e3) this.origs.delete(id); }, 600e3);
  }

  noteSimulateInbound(userId: string) {
    this.simHits.set(userId, assertSimulateInboundRate(this.simHits.get(userId) || []));
  }

  async list(from = jAddDays(-120), scope?: any) {
    let where: any = { date: { gte: from } };
    if (scope && scope.tenantId) {
      const or: any[] = [{ tenantId: scope.tenantId }];
      if (scope.dids && scope.dids.length) or.push({ did: { in: scope.dids } });
      where = { AND: [where, { OR: or }] };
    }
    const [rows, pats, users, cfg, follows, reps] = await Promise.all([
      this.db.call.findMany({ where, orderBy: { startedAt: 'desc' } }),
      this.db.patient.findMany(), this.db.user.findMany({ where: { ext: { not: null } } }), this.store.all(), this.db.follow.findMany(),
      this.db.callReport.groupBy({ by: ['callId'], _count: { _all: true } }),
    ]);
    const REP = new Map(reps.map(r => [r.callId, r._count._all]));
    const REF = await referralsByCall(this.db, rows.map(c => c.id));
    // calls that reached the phone booking line: what happened there (one row per call; the last one wins)
    const BOOK = new Map<string, { id: number; kind: string; result: string; code: string | null; slot: string }>();
    for (const b of await this.db.bookingLog.findMany({ where: { callId: { in: rows.map(c => c.id) } }, orderBy: { id: 'asc' }, select: { id: true, callId: true, kind: true, result: true, code: true, slotAt: true } }))
      BOOK.set(b.callId!, { id: b.id, kind: b.kind, result: b.result, code: b.code, slot: b.slotAt ? jalaliDate(b.slotAt) + ' ' + hhmm(b.slotAt) : '' });
    const SMS = new Map<string, { t: string; title: string; at: Date; by: string; dry: boolean }[]>();
    for (const m of await this.db.smsLog.findMany({ where: { ok: true, callKey: { in: rows.map(c => c.id.replace(/^C/, '')) } }, orderBy: { at: 'asc' } }))
      (SMS.get(m.callKey) || SMS.set(m.callKey, []).get(m.callKey)!).push({ t: m.templateId, title: m.title, at: m.at, by: m.userName, dry: m.dryRun });
    const P = new Map(pats.map(p => [p.phone, p]));
    const U = new Map(users.map(u => [u.ext, u]));
    const F = new Map(follows.map(f => [f.callId, f.status]));
    return rows.map(c => {
      const p = P.get(c.phone);
      const u = c.opExt ? U.get(c.opExt) : null;
      const e = c.opExt ? cfg.exts.find(x => x.n === c.opExt) : null;
      const op = c.opExt ? { id: u ? u.id : 'e' + c.opExt, name: u ? u.name : e ? e.name : 'داخلی ' + c.opExt, ext: c.opExt } : null;
      // a connection shorter than SHORT_CALL_SEC is not a conversation: it counts as missed everywhere
      const short = (c.st === 'answered' || c.st === 'transferred') && c.dur < env.shortCallSec;
      return {
        id: c.id, date: c.date, time: c.time, name: p ? p.name : 'شماره ناشناس', phone: fmtPhone(c.phone), phoneRaw: c.phone,
        nid: p && p.nid ? p.nid : '—', surgery: surgeryText(p?.surgery), known: !!p, dir: c.dir, st: short ? 'missed' : c.st, short, op, queue: c.queue,
        dur: c.dur, wait: c.wait, hasRec: !!c.recPath, ai: listAi(c.ai), survey: publicSurvey(c.survey), aiConv: convBrief(c.aiConv), aiState: c.aiState, follow: c.st === 'voicemail' ? F.get(c.id) || 'new' : null,
        wave: c.wave, callback: c.callback, summary: c.summary || '', rep: REP.get(c.id) || 0, ref: REF.get(c.id) || null, book: BOOK.get(c.id) || null, sms: SMS.get(c.id.replace(/^C/, '')) || [],
      };
    });
  }

  async workflow() {
    const [follows, notes] = await Promise.all([this.db.follow.findMany(), this.db.note.findMany({ orderBy: { id: 'asc' } })]);
    const follow: Record<string, string> = {}, doneAt: Record<string, string> = {}, n: Record<string, any[]> = {};
    for (const f of follows) { follow[f.callId] = f.status; if (f.doneAt) doneAt[f.callId] = f.doneAt; }
    for (const x of notes) (n[x.callId] = n[x.callId] || []).push({ t: x.t, ref: x.ref, by: x.by, at: x.at });
    return { follow, doneAt, notes: n };
  }

  /** Called by the dialplan hangup handler (cc-hangup) for every finished inbound/outbound call. */
  async ingest(q: Record<string, string>) {
    if (q.blocked === '1') return;
    const start = +q.start || Math.floor(Date.now() / 1000), end = +q.end || start, ansts = +q.ansts || 0;
    const dir = q.dir === 'out' ? 'out' : 'in';
    const phone = normalizePhone(dir === 'in' ? q.num || q.cid : q.num) || 'unknown';
    const id = 'C' + String(q.uid || start).replace(/[^0-9.]/g, '');
    let recPath: string | null = q.rec ? path.join(env.monitorDir, q.rec.replace(/\.\.+/g, '')) : null;
    if (recPath) { await new Promise(r => setTimeout(r, 1200)); if (!fs.existsSync(recPath) || fs.statSync(recPath).size < 2000) recPath = null; }
    // tenantId resolved early so we can drop recordings when storage is full
    let tenantIdEarly = q.tenant ? String(q.tenant).replace(/[^A-Za-z0-9_-]/g, '') || null : null;
    const didEarly = normalizeInboundDid(q.did) || digits(q.did) || null;
    if (!tenantIdEarly && didEarly) {
      const asg = await this.db.didAssignment.findUnique({ where: { did: didEarly }, select: { tenantId: true } }).catch(() => null);
      if (asg) tenantIdEarly = asg.tenantId;
    }
    if (recPath && tenantIdEarly) {
      try {
        const need = callStorageBytes({ recPath });
        await assertTenantStorageRoom(this.db, tenantIdEarly, need);
      } catch {
        // Quota full: keep the call row but do not attach / keep the recording
        try { fs.rmSync(recPath, { force: true }); } catch { /* ignore */ }
        recPath = null;
      }
    }
    const info = recPath ? await audioInfo(recPath) : { dur: 0, wave: [] };
    let st: string, dur: number, wait: number;
    if (q.vm === '1') { st = recPath && info.dur >= 1 ? 'voicemail' : 'missed'; dur = recPath ? info.dur : 0; wait = Math.max(0, end - start - dur); }
    else if (q.ansext || ansts) { st = q.xfer === '1' ? 'transferred' : 'answered'; dur = Math.max(1, end - (ansts || start)); wait = Math.max(0, (ansts || start) - start); }
    else { st = 'missed'; dur = 0; wait = Math.max(0, end - start); }
    const sv = (q.sv || '').replace(/\D/g, '').split('').map(Number).filter(n => n >= 1 && n <= 5);
    // answers stop at the first unanswered question; a partial survey still counts
    let svRec: string | null = sv.length && q.svrec ? path.join(env.monitorDir, q.svrec.replace(/\.\.+/g, '')) : null;
    if (svRec && (!fs.existsSync(svRec) || fs.statSync(svRec).size < 4000)) svRec = null;
    const survey = sv.length ? { answers: sv.slice(0, 5), score: Math.round((sv.reduce((a, b) => a + b, 0) / sv.length) * 10) / 10, comment: '', ...(svRec ? { rec: svRec } : {}) } : null;
    const orig = q.orig ? this.origs.get(q.orig) : undefined;
    const at = new Date(start * 1000);
    const opExt = dir === 'in' ? digits(q.ansext) || null : digits(q.opext || q.ansext) || null;
    const did = didEarly;
    let tenantId = tenantIdEarly;
    if (!tenantId && did) {
      if (did.length > 8) {
        const last8 = did.slice(-8);
        const asg2 = await this.db.didAssignment.findUnique({ where: { did: last8 }, select: { tenantId: true } }).catch(() => null);
        if (asg2) tenantId = asg2.tenantId;
      }
    }
    // Survey voice also counts toward quota
    if (svRec && tenantId) {
      try {
        const need = fs.existsSync(svRec) ? fs.statSync(svRec).size : 0;
        await assertTenantStorageRoom(this.db, tenantId, need);
      } catch {
        try { fs.rmSync(svRec, { force: true }); } catch { /* ignore */ }
        svRec = null;
        if (survey) delete (survey as any).rec;
      }
    }
    const data = {
      startedAt: at, date: jalaliDate(at), time: hhmm(at), phone, dir, st, queue: q.queue || (dir === 'out' ? 'تماس خروجی' : '—'), opExt,
      dur, wait, did, tenantId, recPath, survey: survey as any, callback: !!q.orig, summary: orig?.note || null, wave: info.wave as any,
      // «queued» is set by the AI queue itself when the call is really going to be analysed
      aiState: q.aiuuid ? 'queued' : 'none',
    };
    await this.db.call.upsert({ where: { id }, create: { id, ...data }, update: data });
    if (q.orig) {
      if (orig) orig.callId = id;
      await this.endOrig(q.orig, st === 'answered', true);
    }
    this.bus.emit('calls', { id, tenantId });
    if (q.aiuuid) this.aiAgent.importConversation(id, q.aiuuid);
    else if (recPath) this.ai.enqueue(id);
    if (svRec) {
      this.bus.emit('notify', { role: 'admin', text: 'نظرسنجی با امتیاز پایین و پیام صوتی از ' + phone });
      this.ai.transcribeSurvey(id);
    }
    this.hooks.finished(id);
  }

  /** Finish a click-to-call: move a "new" voicemail to "follow" on success and notify the operator's browser. */
  async endOrig(origId: string, answered: boolean, logged = false) {
    const o = this.origs.get(origId);
    if (!o) return;
    if (!logged) {
      const at = new Date(o.at);
      const id = 'CB' + o.at;
      await this.db.call.upsert({ where: { id }, create: { id, startedAt: at, date: jalaliDate(at), time: hhmm(at), phone: o.number, dir: 'out', st: 'missed', queue: 'پیگیری پیام صوتی', opExt: o.opExt, callback: true, summary: o.note || null }, update: {} });
      this.bus.emit('calls', { id });
      this.hooks.finished(id);
    }
    if (answered && o.vmId) {
      const f = await this.db.follow.findUnique({ where: { callId: o.vmId } });
      if (!f || f.status === 'new') {
        await this.db.follow.upsert({ where: { callId: o.vmId }, create: { callId: o.vmId, status: 'follow' }, update: { status: 'follow' } });
        this.bus.emit('workflow', { follow: { [o.vmId]: 'follow' } });
      }
    }
    this.bus.emit('cb', { userId: o.userId, origId, stage: 'ended', answered });
    this.origs.delete(origId);
  }

  /** Resolve tenant from an inbound DID (for CRM lookup / display name). */
  async tenantForDid(raw: string | null | undefined): Promise<string | null> {
    const did = normalizeInboundDid(raw);
    if (!did) return null;
    const asg = await this.db.didAssignment.findUnique({ where: { did }, select: { tenantId: true } }).catch(() => null);
    return asg?.tenantId || null;
  }
}

@Controller()
export class CallsController {
  constructor(private calls: CallsService, private db: PrismaService, private store: ConfigStore, private ast: AsteriskService, private bus: Bus) {}

  private async tenantScope(me?: Me | null) {
    if (!me?.tenantId) return undefined;
    const dids = (await this.db.didAssignment.findMany({ where: { tenantId: me.tenantId }, select: { did: true } })).map(d => d.did);
    return { tenantId: me.tenantId, dids };
  }

  /** Tenant users may only touch calls tagged with their tenantId or one of their DIDs. */
  private async assertCallAccess(me: Me, call: { tenantId?: string | null; did?: string | null } | null) {
    if (!me.tenantId) return;
    if (!call) throw new NotFoundException('تماس پیدا نشد');
    if (call.tenantId && call.tenantId === me.tenantId) return;
    const did = normalizeInboundDid(call.did) || digits(call.did);
    if (did) {
      const asg = await this.db.didAssignment.findUnique({ where: { did }, select: { tenantId: true } });
      if (asg?.tenantId === me.tenantId) return;
    }
    throw new ForbiddenException('دسترسی به این تماس مجاز نیست');
  }

  @Get('health')
  @Public()
  health() { return { ok: true, ami: this.ast.ami.connected, time: new Date().toISOString() }; }

  @AllowPaywall()
  @Get('bootstrap')
  async bootstrap(@CurrentUser() me: Me) {
    // Locked tenants get a minimal payload so the UI can show the paywall without loading panel data
    if (me.tenantId) {
      const t = await this.db.tenant.findUnique({ where: { id: me.tenantId } });
      if (t) {
        const access = tenantAccess(t);
        if (access.locked) {
          const dids = await this.db.didAssignment.findMany({ where: { tenantId: t.id }, select: { did: true, note: true } });
          const storage = storageSnapshot((t as any).storageQuotaMb ?? DEFAULT_STORAGE_MB, await tenantUsedBytes(this.db, t.id));
          return {
            me, sections: [], operators: [], config: {}, workflow: {}, calls: [],
            paywall: true,
            access,
            tenant: {
              id: t.id, name: t.name, slug: t.slug, defaultDest: t.defaultDest,
              features: cleanFeatures(t.features), dids, storage,
              planPeriod: t.planPeriod || '1m', planLabel: planLabel(t.planPeriod || '1m'),
              priceToman: t.priceToman || 0, expiresAt: t.expiresAt, locked: true, expired: access.expired,
              storageQuotaMb: (t as any).storageQuotaMb ?? DEFAULT_STORAGE_MB,
            },
          };
        }
      }
    }
    const scope = await this.tenantScope(me);
    const userWhere: any = { active: true };
    if (me.tenantId) userWhere.tenantId = me.tenantId;
    const [config, workflow, calls, users, mine] = await Promise.all([
      this.store.forUser(me), this.calls.workflow(), this.calls.list(undefined, scope), this.db.user.findMany({ where: userWhere }),
      me.tenantId ? this.db.tenant.findUnique({ where: { id: me.tenantId } }).then(async t => {
        if (!t) return null;
        const access = tenantAccess(t);
        const storage = storageSnapshot((t as any).storageQuotaMb ?? DEFAULT_STORAGE_MB, await tenantUsedBytes(this.db, t.id));
        return {
          id: t.id, name: t.name, slug: t.slug, defaultDest: t.defaultDest, features: t.features,
          planPeriod: t.planPeriod || '1m', planLabel: planLabel(t.planPeriod || '1m'),
          priceToman: t.priceToman || 0, expiresAt: t.expiresAt, locked: access.locked, expired: access.expired,
          storageQuotaMb: (t as any).storageQuotaMb ?? DEFAULT_STORAGE_MB,
          storage,
          dids: await this.db.didAssignment.findMany({ where: { tenantId: t.id }, select: { did: true, note: true } }),
        };
      }) : Promise.resolve(null),
    ]);
    const live = this.ast.live;
    config.exts = config.exts.map((e: any) => {
      const key = e.sip || e.n;
      const L = live.exts[key] || live.exts[e.n];
      return { ...e, st: L?.st || 'offline', dev: L?.dev || e.dev };
    });
    const operators = users.filter(u => u.ext).map(u => ({ id: u.id, name: u.name, ext: u.ext }));
    return { me, sections: SECTIONS, operators, config, workflow, calls, tenant: mine, paywall: false };
  }

  @Get('calls')
  async list(@Query('from') from?: string, @CurrentUser() me?: Me) {
    const scope = await this.tenantScope(me);
    return { calls: await this.calls.list(from && /^\d{4}\/\d{2}\/\d{2}$/.test(from) ? from : undefined, scope) };
  }

  /** Extensions the «تماس» button can ring first, with their live state (free / in a call / offline). */
  @Perm('calls', 'edit')
  @Get('calls/dial-exts')
  async dialExts(@CurrentUser() me: Me) {
    const cfg = await this.store.forUser(me);
    const live = this.ast.live.exts;
    return {
      mine: me.ext || null,
      exts: (cfg.exts || []).map((e: any) => {
        const key = e.sip || e.n;
        return { n: e.n, name: e.name || '', st: live[key]?.st || live[e.n]?.st || 'offline', dev: live[key]?.dev || live[e.n]?.dev || '' };
      }).sort((a: any, z: any) => String(a.n).localeCompare(String(z.n), undefined, { numeric: true })),
    };
  }

  @Perm('calls', 'edit')
  @Post('calls/originate')
  async originate(@Body() b: { phone: string; name: string; vmId?: string; ext?: string }, @CurrentUser() me: Me) {
    const number = digits(b.phone);
    // the extension to ring first: the one picked in the panel, otherwise the user's own
    const ext = b.ext ? String(b.ext) : me.ext;
    if (!ext) throw new BadRequestException('یک داخلی برای برقراری تماس انتخاب کنید');
    const cfg = await this.store.forUser(me);
    const row = (cfg.exts || []).find((e: any) => e.n === ext || e.sip === ext);
    if (!row) throw new BadRequestException('داخلی ' + ext + ' تعریف نشده است');
    const sip = String(row.sip || row.n);
    if ((this.ast.live.exts[sip] || this.ast.live.exts[row.n])?.st === 'offline') throw new BadRequestException('گوشی داخلی ' + ext + ' خاموش یا ثبت‌نشده است');
    if (number.length < 3) throw new BadRequestException('شماره نامعتبر است');
    if (!this.ast.ami.connected) throw new BadRequestException('اتصال به مرکز تلفن برقرار نیست');
    const origId = 'O' + Date.now() + Math.floor(Math.random() * 1000);
    // opExt stays the dial number for CDR/UI; AMI uses sip channel name
    this.calls.origs.set(origId, { opExt: String(row.n), number, name: String(b.name || number), vmId: b.vmId || null, userId: me.id, at: Date.now(), sip });
    await this.ast.originate(sip, number, origId, String(b.name || number), b.vmId || null);
    await this.db.auditLog.create({ data: { userId: me.id, userName: me.name, action: 'call.originate', target: number, detail: { vmId: b.vmId || null, ext: row.n, sip, tenantId: me.tenantId || null } } });
    return { origId };
  }

  /**
   * Panel / account «تماس آزمایشی ورودی»: AMI into real from-trunk / cc-inbound with custom CallerID.
   * Tenant users may only use DIDs assigned to their tenant; platform needs calls or vroute edit.
   */
  @Post('calls/simulate-inbound')
  async simulateInbound(
    @Body() b: { did: string; cid?: string; name?: string; ext?: string; hear?: boolean },
    @CurrentUser() me: Me,
  ) {
    const allowed = can(me, 'calls', 'edit') || can(me, 'vroute', 'edit') || !!me.tenantId;
    if (!allowed) throw new ForbiddenException();
    const did = normalizeInboundDid(b.did);
    // Allow short lab DIDs (e.g. 23) for platform route tests; tenants still must own the DID.
    if (!did || did.length < 2) throw new BadRequestException('شماره مقصد (DID) نامعتبر است');
    const cidRaw = digits(b.cid);
    if (cidRaw && cidRaw.length < 2) throw new BadRequestException('شماره تماس‌گیرنده نامعتبر است');
    if (me.tenantId) {
      const own = await this.db.didAssignment.findFirst({ where: { tenantId: me.tenantId, did } });
      if (!own) throw new ForbiddenException('این DID به حساب شما تخصیص داده نشده است');
    }
    this.calls.noteSimulateInbound(me.id);
    if (!this.ast.ami.connected) throw new BadRequestException('اتصال به مرکز تلفن برقرار نیست');

    // Default: Local/@from-trunk (agents see inbound). hear:true rings a desk first so the tester hears IVR/queue.
    let hearSip: string | null = null;
    if (b.hear === true) {
      const ext = b.ext ? String(b.ext) : me.ext;
      if (!ext) throw new BadRequestException('برای شنیدن مسیر، یک داخلی انتخاب کنید');
      const cfg = await this.store.forUser(me);
      const row = (cfg.exts || []).find((e: any) => e.n === ext || e.sip === ext);
      if (!row) throw new BadRequestException('داخلی ' + ext + ' تعریف نشده است');
      hearSip = String(row.sip || row.n);
      if ((this.ast.live.exts[hearSip] || this.ast.live.exts[row.n])?.st === 'offline') {
        throw new BadRequestException('گوشی داخلی ' + ext + ' خاموش یا ثبت‌نشده است');
      }
    }

    const callerId = cidRaw || '0';
    await this.ast.simulateInbound({
      did,
      callerId,
      callerName: String(b.name || me.name || 'تست ورودی'),
      hearSip,
    });
    const dialCode = '*88' + did;
    await this.db.auditLog.create({
      data: {
        userId: me.id, userName: me.name, action: 'call.simulate_inbound', target: did,
        detail: { cid: callerId, hearSip, dialCode, tenantId: me.tenantId || null },
      },
    });
    return {
      ok: true,
      did,
      cid: callerId === '0' ? '' : callerId,
      dialCode,
      mode: hearSip ? 'hear' : 'local',
      message: hearSip
        ? 'گوشی داخلی زنگ می‌خورد؛ بعد از پاسخ، مسیر ورودی با CallerID شما اجرا می‌شود'
        : 'تماس آزمایشی ورودی برقرار شد — در تماس‌های زنده / ورودی ببینید',
    };
  }

  /** Save preferred CallerID for desk *88 (AstDB cctestcid/<ext>). */
  @Post('calls/test-inbound-cid')
  async saveTestInboundCid(@Body() b: { cid?: string; ext?: string }, @CurrentUser() me: Me) {
    const allowed = can(me, 'calls', 'edit') || can(me, 'vroute', 'edit') || !!me.tenantId;
    if (!allowed) throw new ForbiddenException();
    const ext = digits(b.ext || me.ext || '');
    if (!ext) throw new BadRequestException('برای ذخیره شماره تست، داخلی کاربر لازم است');
    if (!this.ast.ami.connected) throw new BadRequestException('اتصال به مرکز تلفن برقرار نیست');
    const cid = digits(b.cid || '');
    if (cid && cid.length < 10) throw new BadRequestException('شماره موبایل را کامل وارد کنید (مثلاً ۰۹۱۲…)');
    const r = await this.ast.setTestInboundCid(ext, cid);
    await this.db.auditLog.create({
      data: { userId: me.id, userName: me.name, action: 'call.test_inbound_cid', target: ext, detail: { cid: cid || null, tenantId: me.tenantId || null } },
    });
    return { ...r, dialHint: 'از داخلی خود *88 + DID را بگیرید تا با همین CallerID وارد مسیر ورودی شوید' };
  }

  /**
   * Register desk short-code (e.g. 23): dialing that code from your extension enters real inbound
   * on the chosen DID with your mobile as CallerID. Others dialing the same digits keep normal routing.
   */
  @Post('calls/test-inbound-setup')
  async saveTestInboundSetup(
    @Body() b: { cid?: string; did?: string; code?: string; ext?: string },
    @CurrentUser() me: Me,
  ) {
    const allowed = can(me, 'calls', 'edit') || can(me, 'vroute', 'edit') || !!me.tenantId;
    if (!allowed) throw new ForbiddenException();
    const ext = digits(b.ext || me.ext || '');
    if (!ext) throw new BadRequestException('برای فعال‌سازی کد تست، داخلی کاربر لازم است (در پروفایل کاربر تنظیم شود)');
    const did = normalizeInboundDid(b.did);
    if (!did || did.length < 2) throw new BadRequestException('DID مقصد را انتخاب کنید');
    const code = digits(b.code);
    if (!code || code.length < 2 || code.length > 6) throw new BadRequestException('کد شماره‌گیری باید ۲ تا ۶ رقم باشد (مثلاً ۲۳)');
    const cid = digits(b.cid);
    if (!cid || cid.length < 10) throw new BadRequestException('شماره موبایل را کامل وارد کنید (مثلاً ۰۹۱۲…)');
    if (me.tenantId) {
      const own = await this.db.didAssignment.findFirst({ where: { tenantId: me.tenantId, did } });
      if (!own) throw new ForbiddenException('این DID به حساب شما تخصیص داده نشده است');
    }
    if (!this.ast.ami.connected) throw new BadRequestException('اتصال به مرکز تلفن برقرار نیست');
    try {
      const r = await this.ast.setTestInboundSetup({ ext, callerId: cid, did, code });
      await this.db.auditLog.create({
        data: {
          userId: me.id, userName: me.name, action: 'call.test_inbound_setup', target: code,
          detail: { cid, did, ext, code, tenantId: me.tenantId || null },
        },
      });
      return {
        ...r,
        message: `از داخلی خود فقط ${code} را بگیرید تا تماس ورودی روی ${did} با CallerID ${cid} برقرار شود`,
        dialHint: `شماره‌گیری از داخلی: ${code}  ·  جایگزین: ${r.starCode}`,
      };
    } catch (e: any) {
      throw new BadRequestException(e?.message || 'ذخیره کد تست ناموفق بود');
    }
  }

  @Post('calls/hangup')
  async hangup(@Body() b: { origId: string; note?: string }, @CurrentUser() me: Me) {
    const o = this.calls.origs.get(b.origId);
    if (!o) return { ok: true };
    if (o.userId !== me.id && me.role !== 'admin') throw new ForbiddenException();
    if (b.note) o.note = b.note;
    await this.ast.hangupExt((o as any).sip || o.opExt);
    return { ok: true };
  }

  @Post('calls/summary')
  async summary(@Body() b: { origId: string; note: string }) {
    const o = this.calls.origs.get(b.origId);
    const note = String(b.note || '').slice(0, 2000);
    if (o) { o.note = note; if (o.callId) await this.db.call.update({ where: { id: o.callId }, data: { summary: note } }); }
    else {
      // the call already finished: attach to the latest callback without a summary
      const c = await this.db.call.findFirst({ where: { callback: true, summary: null }, orderBy: { startedAt: 'desc' } });
      if (c) await this.db.call.update({ where: { id: c.id }, data: { summary: note } });
    }
    this.bus.emit('calls', {});
    return { ok: true };
  }

  @Post('workflow')
  async workflow(@Body() b: { follow?: Record<string, string>; doneAt?: Record<string, string>; notes?: Record<string, any[]> }, @CurrentUser() me: Me) {
    const out: any = {};
    for (const [id, status] of Object.entries(b.follow || {})) {
      if (!['new', 'follow', 'noans', 'done', 'invalid'].includes(status)) continue;
      await this.db.follow.upsert({ where: { callId: id }, create: { callId: id, status }, update: { status } });
      (out.follow = out.follow || {})[id] = status;
    }
    for (const [id, doneAt] of Object.entries(b.doneAt || {})) {
      await this.db.follow.upsert({ where: { callId: id }, create: { callId: id, status: 'done', doneAt: String(doneAt) }, update: { doneAt: String(doneAt) } });
      (out.doneAt = out.doneAt || {})[id] = doneAt;
    }
    for (const [id, list] of Object.entries(b.notes || {})) {
      const have = await this.db.note.findMany({ where: { callId: id } });
      const key = (n: any) => [n.t, n.ref, n.by, n.at].join('|');
      const known = new Set(have.map(key));
      for (const n of list || []) {
        if (known.has(key(n))) continue;
        await this.db.note.create({ data: { callId: id, t: String(n.t || '').slice(0, 4000), ref: String(n.ref || 'none'), by: me.name, at: String(n.at || '') } });
        const role = ({ acc: 'accounting', rec: 'reception', emg: 'emergency' } as any)[n.ref];
        if (role) this.bus.emit('notify', { role, text: 'یک پیام صوتی توسط ' + me.name + ' به کارتابل شما ارجاع شد' });
      }
      const all = await this.db.note.findMany({ where: { callId: id }, orderBy: { id: 'asc' } });
      (out.notes = out.notes || {})[id] = all.map(x => ({ t: x.t, ref: x.ref, by: x.by, at: x.at }));
    }
    await this.db.auditLog.create({ data: { userId: me.id, userName: me.name, action: 'workflow', target: Object.keys({ ...b.follow, ...b.doneAt, ...b.notes }).join(','), detail: b as any } });
    this.bus.emit('workflow', out);
    return out;
  }

  /** Extensions that rang and did not answer, per caller uniqueid, from Asterisk's queue_log. */
  private ringsByCall(names: Map<string, string>) {
    const out = new Map<string, Set<string>>();
    try {
      for (const line of fs.readFileSync(env.queueLog, 'utf8').split('\n')) {
        const f = line.split('|');
        if (f[4] !== 'RINGNOANSWER' && f[4] !== 'RINGCANCELED') continue;
        const ext = names.get(f[3]) || (f[3].match(/\d{2,}/) || [''])[0];
        if (!ext) continue;
        if (!out.has(f[1])) out.set(f[1], new Set());
        out.get(f[1])!.add(ext);
      }
    } catch { /* no queue_log yet */ }
    return out;
  }

  /** Excel export of calls. kind = "missed": unanswered-calls report; otherwise the filtered list. Real data only. */
  @Post('calls/export')
  async export(@Body() b: { ids: string[]; title?: string; from?: string; to?: string; kind?: string }, @CurrentUser() me: Me, @Res() res: Response) {
    const ids = new Set((b.ids || []).map(String));
    if (!ids.size) throw new BadRequestException('تماسی انتخاب نشده است');
    const all = await this.calls.list('1300/01/01', await this.tenantScope(me));
    const rows = all.filter(c => ids.has(c.id)).sort((a, z) => `${a.date} ${a.time}`.localeCompare(`${z.date} ${z.time}`));
    const missed = b.kind === 'missed';
    const unreached = b.kind === 'unreached';
    const cfg = await this.store.forUser(me);
    const names = new Map<string, string>((cfg.exts || []).map((e: any) => [e.name, e.n]));
    const rings = this.ringsByCall(names);
    const WD = ['یکشنبه', 'دوشنبه', 'سه‌شنبه', 'چهارشنبه', 'پنجشنبه', 'جمعه', 'شنبه'];
    const weekday = (j: string) => WD[jalaliToDate(j).getUTCDay()];
    const ST: Record<string, string> = { answered: 'پاسخ‌داده', missed: 'بی‌پاسخ', voicemail: 'پیام صوتی گذاشت', transferred: 'انتقال‌یافته' };
    const stage = (c: any) => {
      const q = String(c.queue || '');
      if (c.st === 'voicemail') return 'پیام صوتی گذاشت';
      if (c.short) return `وصل شد ولی کمتر از ${env.shortCallSec} ثانیه طول کشید${c.op ? ' (داخلی ' + c.op.ext + ')' : ''}`;
      if (/Night|منوی شب/.test(q)) return 'منوی شب (خارج از ساعت کاری)';
      if (/^IVR/.test(q)) return 'هنگام شنیدن منوی روز (قبل از انتخاب گزینه)';
      const vq = cfg.vqs.find((x: any) => x.name === q);
      if (vq) return `در صف انتظار — صف ${vq.num}`;
      if (/^گروه زنگ/.test(q)) return q;
      if (/^داخلی/.test(q)) return 'تماس مستقیم با ' + q;
      return q || '—';
    };
    const mmss = (s: number) => `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
    const when = (c: any) => `${c.date} ${c.time}`;
    const anyName = rows.some(c => c.known);
    // last surgery from the patient system (Jalali date and how long ago), only when someone has one
    const anySurg = rows.some(c => c.surgery && c.surgery !== '—');
    const SURG = 'تاریخ جراحی (سامانه بیماران)';
    // latest real conversation per number (answered inbound / answered outbound)
    const lastOk: Record<string, string> = {};
    for (const x of all) {
      const ok = x.dir === 'in' ? x.st === 'answered' || x.st === 'transferred' : x.st === 'answered';
      if (ok && (!lastOk[x.phoneRaw] || lastOk[x.phoneRaw] < when(x))) lastOk[x.phoneRaw] = when(x);
    }
    const callbacks = (c: any) => all.filter(y => y.dir === 'out' && y.phoneRaw === c.phoneRaw && when(y) > when(c)).sort((a, z) => when(a).localeCompare(when(z)));
    // «داخلی ۱۰۰ (نام اپراتور) — شنبه ۱۴۰۵/۰۸/۰۲ ساعت ۱۰:۲۵»
    const byWhom = (y: any) => `داخلی ${y.op ? y.op.ext : '—'}${y.op && y.op.name && !/^داخلی /.test(y.op.name) && y.op.name.replace(/\D/g, '') !== String(y.op.ext) ? ' (' + y.op.name + ')' : ''} — ${weekday(y.date)} ${y.date} ساعت ${y.time}`;
    const cbText = (c: any) => {
      const l = callbacks(c);
      if (!l.length) return 'خیر — تماسی گرفته نشده';
      const ok = l.find(y => y.st === 'answered');
      return ok ? `بله — ${l.length} بار، صحبت شد ${mmss(ok.dur)} (داخلی ${ok.op ? ok.op.ext : '—'}، ${ok.date} ساعت ${ok.time})` : `بله — ${l.length} بار، جواب نداد (آخرین بار: ${byWhom(l[l.length - 1])})`;
    };
    // total talk time of the callbacks that actually reached the caller
    const cbTalk = (c: any) => { const t = callbacks(c).filter(y => y.st === 'answered').reduce((n, y) => n + y.dur, 0); return t ? mmss(t) : '—'; };
    const reached = (c: any) => (lastOk[c.phoneRaw] || '') > when(c);
    const stageShort = (c: any) => (c.short ? `مکالمه زیر ${env.shortCallSec} ثانیه` : c.st === 'voicemail' ? 'پیام صوتی' : /Night|منوی شب/.test(c.queue) ? 'منوی شب' : /^IVR/.test(c.queue) ? 'منوی روز' : 'صف انتظار');

    type Col = { h: string; w: number; v: (c: any, i: number) => any; center?: boolean };
    const cols: Col[] = missed ? [
      { h: 'ردیف', w: 7, v: (_, i) => i + 1, center: true },
      { h: 'تاریخ', w: 12, v: c => c.date, center: true },
      { h: 'روز', w: 11, v: c => weekday(c.date), center: true },
      { h: 'ساعت', w: 8, v: c => c.time, center: true },
      { h: 'شماره تماس‌گیرنده', w: 16, v: c => c.phoneRaw, center: true },
      ...(anyName ? [{ h: 'نام بیمار', w: 20, v: (c: any) => (c.known ? c.name : '') }] : []),
      ...(anySurg ? [{ h: SURG, w: 24, v: (c: any) => c.surgery || '—', center: true }] : []),
      { h: 'مرحله قطع تماس', w: 36, v: c => stage(c) },
      { h: 'مدت انتظار تا قطع (ثانیه)', w: 14, v: c => c.wait, center: true },
      { h: 'داخلی‌های زنگ‌خورده بدون پاسخ', w: 22, v: c => [...(rings.get(c.id.replace(/^C/, '')) || [])].sort().join('، ') || '—', center: true },
      { h: 'تعداد تماس این شماره در همان روز', w: 14, v: c => all.filter(x => x.dir === 'in' && x.phoneRaw === c.phoneRaw && x.date === c.date).length, center: true },
      { h: 'بعداً پاسخ داده شد؟', w: 30, v: c => { const x = all.filter(y => y.dir === 'in' && y.phoneRaw === c.phoneRaw && when(y) > when(c) && (y.st === 'answered' || y.st === 'transferred')).sort((a, z) => when(a).localeCompare(when(z)))[0]; return x ? `بله — ${x.date} ساعت ${x.time}، مکالمه ${mmss(x.dur)}` : 'خیر'; } },
      { h: 'تماس برگشتی از کلینیک', w: 44, v: c => cbText(c) },
      { h: 'مدت مکالمه تماس برگشتی', w: 14, v: c => cbTalk(c), center: true },
      { h: 'وضعیت پیگیری', w: 18, v: c => (reached(c) ? 'ارتباط برقرار شد' : 'هنوز بدون ارتباط'), center: true },
    ] : unreached ? [
      { h: 'ردیف', w: 7, v: (_, i) => i + 1, center: true },
      { h: 'شماره تماس‌گیرنده', w: 16, v: g => g.p, center: true },
      ...(anyName ? [{ h: 'نام بیمار', w: 20, v: (g: any) => (g.last.known ? g.last.name : '') }] : []),
      ...(anySurg ? [{ h: SURG, w: 24, v: (g: any) => g.last.surgery || '—', center: true }] : []),
      { h: 'تعداد تلاش بدون ارتباط', w: 14, v: g => g.l.length, center: true },
      { h: 'اولین تلاش', w: 18, v: g => `${g.l[0].date} ساعت ${g.l[0].time}`, center: true },
      { h: 'آخرین تلاش', w: 18, v: g => `${g.last.date} ساعت ${g.last.time}`, center: true },
      { h: 'مرحله‌های قطع', w: 30, v: g => Object.entries(g.l.reduce((m: any, x: any) => { const k = stageShort(x); m[k] = (m[k] || 0) + 1; return m; }, {})).map(([k, n]) => `${n} بار ${k}`).join('، ') },
      { h: 'بیشترین انتظار (ثانیه)', w: 13, v: g => Math.max(...g.l.map((x: any) => x.wait)), center: true },
      { h: 'داخلی‌های زنگ‌خورده', w: 18, v: g => [...new Set(g.l.flatMap((x: any) => [...(rings.get(x.id.replace(/^C/, '')) || [])]))].sort().join('، ') || '—', center: true },
      { h: 'تماس برگشتی کلینیک', w: 26, v: g => { const n = all.filter(y => y.dir === 'out' && y.phoneRaw === g.p && when(y) > when(g.l[0])).length; return n ? `${n} بار تماس گرفته شد، جواب نداد` : 'هنوز تماسی گرفته نشده'; } },
      { h: 'آخرین تماس برگشتی بی‌پاسخ (چه کسی، کی)', w: 40, v: g => { const l = all.filter(y => y.dir === 'out' && y.phoneRaw === g.p && when(y) > when(g.l[0])).sort((a, z) => when(a).localeCompare(when(z))); return l.length ? byWhom(l[l.length - 1]) : '—'; } },
      { h: 'وضعیت', w: 16, v: () => 'هنوز بدون ارتباط', center: true },
    ] : [
      { h: 'ردیف', w: 7, v: (_, i) => i + 1, center: true },
      { h: 'تاریخ', w: 12, v: c => c.date, center: true },
      { h: 'روز', w: 11, v: c => weekday(c.date), center: true },
      { h: 'ساعت', w: 8, v: c => c.time, center: true },
      { h: 'شماره تماس‌گیرنده', w: 16, v: c => c.phoneRaw, center: true },
      ...(anyName ? [{ h: 'نام بیمار', w: 20, v: (c: any) => (c.known ? c.name : '') }] : []),
      ...(anySurg ? [{ h: SURG, w: 24, v: (c: any) => c.surgery || '—', center: true }] : []),
      { h: 'وضعیت', w: 14, v: c => ST[c.st] || c.st, center: true },
      { h: 'مسیر / مرحله', w: 36, v: c => { const vq = cfg.vqs.find((x: any) => x.name === c.queue); return c.st === 'answered' || c.st === 'transferred' ? (vq ? `صف ${vq.num}` : c.queue) : stage(c); } },
      { h: 'پاسخ‌دهنده (داخلی)', w: 14, v: c => (c.op ? c.op.ext : '—'), center: true },
      { h: 'انتظار (ثانیه)', w: 12, v: c => c.wait, center: true },
      { h: 'مدت مکالمه', w: 11, v: c => (c.dur ? mmss(c.dur) : '—'), center: true },
      { h: 'ضبط مکالمه', w: 11, v: c => (c.hasRec ? 'دارد' : 'ندارد'), center: true },
    ];

    let data: any[] = rows;
    if (unreached) {
      const by: Record<string, any[]> = {};
      for (const c of rows) if (!reached(c) && /^09\d{9}$/.test(c.phoneRaw)) (by[c.phoneRaw] = by[c.phoneRaw] || []).push(c);
      data = Object.entries(by).map(([p, l]) => ({ p, l, last: l[l.length - 1] })).sort((a, z) => z.l.length - a.l.length || when(z.last).localeCompare(when(a.last)));
    }
    const title = String(b.title || 'تماس‌ها').slice(0, 60);
    const wb = new ExcelJS.Workbook();
    wb.creator = 'مرکز تماس نورون (Neuron)';
    wb.created = new Date();
    const ws = wb.addWorksheet(title.slice(0, 31), { views: [{ rightToLeft: true, state: 'frozen', ySplit: 3 }], pageSetup: { orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0 } });
    ws.columns = cols.map(c => ({ width: c.w }));
    const rtl = (center?: boolean) => ({ horizontal: center ? 'center' : 'right', vertical: 'middle', readingOrder: 'rtl', wrapText: true }) as any;
    ws.mergeCells(1, 1, 1, cols.length);
    Object.assign(ws.getCell(1, 1), { value: faDigits(`${title} — مرکز تماس نورون (Neuron)`), font: { bold: true, size: 14, color: { argb: 'FF0B2545' } }, alignment: rtl() });
    ws.mergeCells(2, 1, 2, cols.length);
    Object.assign(ws.getCell(2, 1), { value: faDigits(`بازه: ${b.from || '—'} تا ${b.to || '—'} · تعداد: ${unreached ? data.length + ' شماره (' + data.reduce((n: number, g: any) => n + g.l.length, 0) + ' تلاش بدون ارتباط)' : rows.length + ' تماس'} · تهیه: ${me.name} · ${jalaliDate(new Date())} ساعت ${hhmm(new Date())}`), font: { size: 11, color: { argb: 'FF5B6B82' } }, alignment: rtl() });
    const head = ws.getRow(3);
    cols.forEach((c, k) => Object.assign(head.getCell(k + 1), { value: c.h, font: { bold: true, color: { argb: 'FFFFFFFF' } }, fill: { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0B2545' } }, alignment: rtl(true) }));
    head.height = 32;
    data.forEach((c, i) => {
      const r = ws.getRow(i + 4);
      cols.forEach((col, k) => {
        const cell = r.getCell(k + 1);
        const v = col.v(c, i);
        // Persian digits inside text keep word order correct in every viewer; phone numbers stay dialable
        cell.value = typeof v === 'string' && !col.h.startsWith('شماره') ? faDigits(v) : v;
        cell.alignment = rtl(col.center);
        if (col.h.startsWith('شماره')) cell.numFmt = '@';
        if (col.h === 'وضعیت پیگیری' || col.h === 'وضعیت') cell.font = { bold: true, color: { argb: String(cell.value).startsWith('ارتباط') ? 'FF0A5C5B' : 'FFB42318' } };
        cell.border = { bottom: { style: 'thin', color: { argb: 'FFEEF1F5' } } };
      });
      if (i % 2) r.eachCell(cell => { cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF7F9FC' } }; });
    });
    ws.autoFilter = { from: { row: 3, column: 1 }, to: { row: 3, column: cols.length } };
    await this.db.auditLog.create({ data: { userId: me.id, userName: me.name, action: 'calls.export', target: title, detail: { count: rows.length, from: b.from, to: b.to, kind: b.kind || 'all' } } });
    const buf = await wb.xlsx.writeBuffer();
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="calls.xlsx"; filename*=UTF-8''${encodeURIComponent(title)}.xlsx`);
    res.send(Buffer.from(buf as ArrayBuffer));
  }

  /** One call's AI result in full (chat turns, transcript) for the call view. */
  /** Permanent delete. One call: a plain confirmation in the panel. Several (list / report builder): three
   *  confirmations, and the server re-checks the two that matter: the typed count and the user's own password. */
  @Perm('calls', 'delete')
  @Post('calls/delete')
  async remove(@Body() b: { ids: string[]; count: number; password: string }, @CurrentUser() me: Me) {
    const ids = [...new Set((Array.isArray(b?.ids) ? b.ids : []).map(String).filter(x => /^[\w.-]{1,64}$/.test(x)))];
    if (!ids.length) throw new BadRequestException('هیچ تماسی انتخاب نشده است');
    if (ids.length > 50000) throw new BadRequestException('در هر بار حداکثر ۵۰٬۰۰۰ تماس قابل حذف است');
    if (+b.count !== ids.length) throw new BadRequestException('تعداد واردشده با تعداد تماس‌های انتخاب‌شده یکی نیست');
    const u = await this.db.user.findUnique({ where: { id: me.id } });
    if (ids.length > 1 && (!u || !(await bcrypt.compare(String(b.password || ''), u.password)))) throw new BadRequestException('رمز عبور اشتباه است');
    const rows = await this.db.call.findMany({ where: { id: { in: ids } }, select: { id: true, date: true, recPath: true, survey: true, tenantId: true, did: true } });
    if (!rows.length) throw new BadRequestException('این تماس‌ها قبلاً حذف شده‌اند');
    for (const r of rows) await this.assertCallAccess(me, r);
    const found = rows.map(r => r.id);
    await this.db.$transaction([
      this.db.note.deleteMany({ where: { callId: { in: found } } }),
      this.db.callReport.deleteMany({ where: { callId: { in: found } } }),
      this.db.referral.deleteMany({ where: { callId: { in: found } } }),
      this.db.smsLog.deleteMany({ where: { callKey: { in: found.map(x => x.replace(/^C/, '')) } } }),
      this.db.follow.deleteMany({ where: { callId: { in: found } } }),
      this.db.call.deleteMany({ where: { id: { in: found } } }),
    ]);
    // recordings (mixed + per-side tracks) and survey voice comments; only inside the monitor folder
    const root = path.resolve(env.monitorDir);
    let files = 0;
    for (const r of rows) {
      const list = [r.recPath, (r.survey as any)?.rec];
      if (r.recPath) list.push(r.recPath.replace(/\.wav$/, '') + '-op.wav', r.recPath.replace(/\.wav$/, '') + '-pt.wav');
      for (const f of list) {
        if (!f || f === 'demo' || !path.resolve(f).startsWith(root + path.sep)) continue;
        try { await fs.promises.unlink(f); files++; } catch { /* already gone */ }
      }
    }
    const dates = rows.map(r => r.date).sort();
    await this.db.auditLog.create({ data: { userId: me.id, userName: me.name, action: 'calls.delete', target: `${rows.length} تماس`, detail: { count: rows.length, files, from: dates[0], to: dates[dates.length - 1] } } });
    this.bus.emit('calls', {});
    return { deleted: rows.length, files };
  }

  @Get('calls/:id/insight')
  async insight(@Param('id') id: string, @CurrentUser() me: Me) {
    const c = await this.db.call.findUnique({ where: { id }, select: { ai: true, aiState: true, aiError: true, recPath: true, st: true, tenantId: true, did: true } });
    if (!c) throw new NotFoundException('تماس پیدا نشد');
    await this.assertCallAccess(me, c);
    // the operator assessment is for managers only
    const ai: any = c.ai && !can(me, 'coach') ? { ...(c.ai as any), coach: undefined } : c.ai;
    return { ai, aiState: c.aiState, aiError: c.aiError, hasRec: !!c.recPath };
  }

  /** Full AI receptionist conversation (transcript and actions) for the review page. */
  @Perm('aiconv')
  @Get('calls/:id/conversation')
  async conversation(@Param('id') id: string, @CurrentUser() me: Me) {
    const c = await this.db.call.findUnique({ where: { id }, select: { aiConv: true, ai: true, aiState: true, aiError: true, tenantId: true, did: true } });
    if (!c || !c.aiConv) throw new NotFoundException('گفتگویی برای این تماس ثبت نشده است');
    await this.assertCallAccess(me, c);
    return c;
  }

  @Get('recordings/:id/survey')
  async surveyComment(@Param('id') id: string, @CurrentUser() me: Me, @Res() res: Response) {
    const c = await this.db.call.findUnique({ where: { id } });
    await this.assertCallAccess(me, c);
    const file = (c?.survey as any)?.rec;
    if (!file || !path.resolve(file).startsWith(path.resolve(env.monitorDir)) || !fs.existsSync(file)) throw new NotFoundException('پیام صوتی نظرسنجی پیدا نشد');
    res.setHeader('Cache-Control', 'private, max-age=3600');
    res.sendFile(path.resolve(file));
  }

  @Get('recordings/:id')
  async recording(@Param('id') id: string, @Query('download') dl: string, @CurrentUser() me: Me, @Res() res: Response) {
    const c = await this.db.call.findUnique({ where: { id } });
    if (!c || !c.recPath) throw new NotFoundException('ضبطی برای این تماس وجود ندارد');
    await this.assertCallAccess(me, c);
    const file = c.recPath === 'demo' ? env.demoAudio : c.recPath;
    if (!path.resolve(file).startsWith(path.resolve(env.monitorDir)) && file !== env.demoAudio) throw new ForbiddenException();
    if (!fs.existsSync(file)) throw new NotFoundException('فایل ضبط پیدا نشد');
    if (dl) res.setHeader('Content-Disposition', `attachment; filename="${c.id}.wav"`);
    res.setHeader('Cache-Control', 'private, max-age=3600');
    res.sendFile(path.resolve(file));
  }
}

/** Endpoints the Asterisk dialplan calls through CURL(); only from localhost with the shared secret. */
@Controller('hooks')
export class HooksController {
  constructor(private calls: CallsService, private store: ConfigStore, private bus: Bus, private patients: PatientsService, private aiAgent: AiAgentService) {}

  private check(req: Request, s: string) {
    const ip = (req.socket.remoteAddress || '').replace('::ffff:', '');
    if (s !== env.hookSecret || !['127.0.0.1', '::1'].includes(ip)) throw new ForbiddenException();
  }

  @Public()
  @Post('call')
  async call(@Req() req: Request, @Query('s') s: string, @Body() b: Record<string, string>) {
    this.check(req, s);
    this.calls.ingest({ ...req.query as any, ...b }).catch(e => new Logger('Hooks').error(e.message));
    return 'ok';
  }

  /** Inbound call entered the dialplan: start the CRM lookup in the background and answer at once. */
  @Public()
  @Post('lookup')
  async lookup(@Req() req: Request, @Query('s') s: string, @Body() b: Record<string, string>) {
    this.check(req, s);
    const phone = normalizePhone(b.num || (req.query.num as string));
    const did = String(b.did || (req.query.did as string) || '');
    const tenantId = await this.calls.tenantForDid(did);
    if (phone) this.patients.lookup(phone, tenantId, did);
    return 'ok';
  }

  /** A call is about to reach the AI receptionist: write the caller details it greets with. */
  @Public()
  @Post('aimeta')
  async aimeta(@Req() req: Request, @Query('s') s: string, @Body() b: Record<string, string>) {
    this.check(req, s);
    await this.aiAgent.writeCallerMeta(String(b.uuid || req.query.uuid || ''), normalizePhone(b.num || (req.query.num as string))).catch(e => new Logger('Hooks').warn(e.message));
    return 'ok';
  }

  /** Just before the phones ring: the caller's name for the phone display ('' = show the number). */
  @Public()
  @Post('cname')
  async cname(@Req() req: Request, @Query('s') s: string, @Body() b: Record<string, string>) {
    this.check(req, s);
    const phone = normalizePhone(b.num || (req.query.num as string));
    const did = String(b.did || (req.query.did as string) || '');
    const tenantId = await this.calls.tenantForDid(did);
    return phone ? this.patients.phoneName(phone, tenantId, did) : '';
  }

  /**
   * Preferred agent before a queue: body `sipOrExt|prefAnnounce|queueFallbackAnnounce`
   * (paths empty when no voice). Empty string = no CRM agent_id → dialplan plays prefagent.noAgentSnd then Queue.
   * Match → ring preferred ext; on miss dialplan plays queueFallbackAnnounce then Queue.
   * Returns the PJSIP endpoint name (tenant-prefixed sip when applicable) so Dial() hits the right phone.
   */
  @Public()
  @Post('prefagent')
  async prefagent(@Req() req: Request, @Query('s') s: string, @Body() b: Record<string, string>) {
    this.check(req, s);
    const phone = normalizePhone(b.num || (req.query.num as string));
    const did = String(b.did || (req.query.did as string) || '');
    const tenantId = await this.calls.tenantForDid(did);
    if (!phone) return '';
    const pref = await this.patients.preferredAgent(phone, tenantId, did);
    if (!pref) return '';
    // Resolve dial number → unique SIP endpoint (same dial may exist on another tenant).
    let sip = pref.ext;
    try {
      const merged = await this.store.withDidRoutes();
      const hit = (merged.exts || []).find((e: any) =>
        tenantId
          ? e.tenantId === tenantId && (e.n === pref.ext || e.sip === pref.ext)
          : (!e.tenantId && (e.n === pref.ext || e.sip === pref.ext)) || e.n === pref.ext || e.sip === pref.ext,
      ) || (merged.exts || []).find((e: any) => e.n === pref.ext || e.sip === pref.ext);
      if (hit?.sip || hit?.n) sip = String(hit.sip || hit.n);
    } catch { /* keep dial number */ }
    // Dialplan Playback() expects custom/<id> (see generator sound()).
    const path = (id: string) => (id ? `custom/${String(id).replace(/[^A-Za-z0-9_-]/g, '')}` : '');
    return `${sip}|${path(pref.announceSnd)}|${path(pref.queueAnnounceSnd)}`;
  }

  @Public()
  @Post('answer')
  answer(@Req() req: Request, @Query('s') s: string, @Body() b: Record<string, string>) {
    this.check(req, s);
    const orig = b.orig || (req.query.orig as string);
    const o = orig && this.calls.origs.get(orig);
    if (o) this.bus.emit('cb', { userId: o.userId, origId: orig, stage: 'live' });
    return 'ok';
  }

  @Public()
  @Post('blhit')
  async blhit(@Req() req: Request, @Query('s') s: string, @Body() b: Record<string, string>) {
    this.check(req, s);
    const num = digits(b.num || req.query.num);
    const cfg = await this.store.all();
    const today = todayJ();
    const blist = cfg.blist.map(x => x.num === num ? { ...x, hits: (x.hits || 0) + 1, today: (x.lastDay === today ? x.today || 0 : 0) + 1, lastDay: today, last: today + ' · ' + hhmm(new Date()) } : x);
    await this.store.saveRaw('blist', blist);
    return 'ok';
  }
}
