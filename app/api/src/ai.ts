// AI analysis of voicemails / recorded calls: speech-to-text, then classification of the Persian transcript.
// Settings («تنظیمات ← هوش مصنوعی») live in ConfigEntry('ai') / TenantConfig('ai').
//   speech-to-text: SHSMS (default), OpenAI-compatible /audio/transcriptions, a custom HTTP endpoint, or off
//   analysis:       SHSMS (default), Claude, OpenAI-compatible chat, or built-in keywords
import Anthropic from '@anthropic-ai/sdk';
import { BadRequestException, Body, Controller, Get, Injectable, Logger, Post, Put, Param, Query, OnModuleInit } from '@nestjs/common';
import { randomUUID } from 'crypto';
import * as fs from 'fs';
import { CurrentUser, Me, Roles, Perm } from './auth';
import { readSetting, writeSetting, scopeKey } from './tenant-settings';
import { Bus } from './bus';
import { BillingService } from './billing';
import { UsageService, usageCtx, wavSeconds } from './usage';
import { PrismaService } from './prisma.service';
import {
  SHSMS_DEFAULT_MODEL, SHSMS_DEFAULT_MAX_TOKENS, SHSMS_DEFAULT_PROMPT, audioMimeAndName,
  parseShsmsJsonContent, parseShsmsModels, parseShsmsTranscript, shsmsChatUrl, shsmsDefaultBaseUrl,
  shsmsModelsUrl, shsmsSttDefaults,
} from './shsms';
import { readShsmsAccountKey, shsmsAccountView } from './shsms-account';
import { bootstrapShsmsFromEnv } from './shsms-bootstrap';

export const CATEGORIES = [
  { id: 'postop', name: 'پیگیری بعد از جراحی', hint: 'درد، ورم، کبودی، بخیه، چسب یا آتل بینی، پانسمان، سؤال درباره دوره نقاهت بعد از عمل' },
  { id: 'book', name: 'درخواست نوبت', hint: 'گرفتن نوبت ویزیت، مشاوره یا جراحی' },
  { id: 'cost', name: 'سؤال درباره هزینه', hint: 'قیمت، تعرفه، اقساط، بیمه، نحوه پرداخت' },
  { id: 'consult', name: 'مشاوره قبل از عمل', hint: 'سؤال پزشکی یا شرایط قبل از جراحی، انحراف تیغه، مشکل تنفسی، امکان‌سنجی عمل' },
  { id: 'complaint', name: 'شکایت / نارضایتی', hint: 'ناراضی بودن از خدمات، جواب ندادن تلفن، رفتار پرسنل، نتیجه عمل' },
  { id: 'cancel', name: 'تغییر یا لغو نوبت', hint: 'جابه‌جایی، لغو یا تأخیر نوبت' },
];

/** Groups for the booking line's survey comments («نظرسنجی نوبت‌دهی» in the AI menu). */
export const BOOKING_SURVEY_CATS = [
  { id: 'praise', name: 'رضایت و تشکر', hint: 'راضی بودن از نوبت‌دهی تلفنی، تشکر، تعریف' },
  { id: 'ivr', name: 'مشکل منوی تلفنی', hint: 'گیج‌کننده بودن منو، طولانی بودن، صدای نامفهوم، کلید کار نکرد، تکرار زیاد' },
  { id: 'time', name: 'زمان نوبت', hint: 'زمان خالی دیر یا نامناسب، نوبت نزدیک‌تر خواستن، روز یا ساعت مناسب نبود' },
  { id: 'operator', name: 'درخواست اپراتور', hint: 'می‌خواست با یک نفر صحبت کند، کسی جواب نداد' },
  { id: 'staff', name: 'رفتار و پاسخگویی کلینیک', hint: 'برخورد پرسنل، جواب ندادن تلفن، پیگیری نشدن' },
  { id: 'cost', name: 'هزینه و پرداخت', hint: 'قیمت ویزیت، پرداخت، بیمه' },
  { id: 'suggestion', name: 'پیشنهاد', hint: 'پیشنهاد برای بهتر شدن خدمات یا منو' },
  { id: 'complaint', name: 'شکایت', hint: 'نارضایتی جدی که در گروه‌های بالا نیست' },
  { id: 'other', name: 'سایر / بی‌محتوا', hint: 'سکوت، نامفهوم، ربطی به نظرسنجی ندارد' },
];
const BOOKING_SURVEY_SYSTEM = `شما پیام‌های صوتی نظرسنجی بیماران کلینیک را بعد از گرفتن نوبت از منوی تلفنی (نوبت‌دهی خودکار) دسته‌بندی می‌کنید.
متن پیاده‌شده ممکن است غلط تایپی یا محاوره‌ای داشته باشد. فقط JSON طبق اسکیما برگردانید و همه متن‌ها فارسی باشند.
گروه‌ها:
${BOOKING_SURVEY_CATS.map(c => `- ${c.id}: ${c.name} (${c.hint})`).join('\n')}
summary: یک جمله کوتاه از حرف بیمار. action: کاری که کلینیک باید بکند، یا «نیاز به اقدام ندارد». needsCall: اگر باید با بیمار تماس گرفته شود true.`;
const BOOKING_SURVEY_SCHEMA = {
  type: 'object', additionalProperties: false, required: ['category', 'sentiment', 'summary', 'topics', 'action', 'needsCall'],
  properties: {
    category: { type: 'string', enum: BOOKING_SURVEY_CATS.map(c => c.id) },
    sentiment: { type: 'string', enum: ['positive', 'neutral', 'negative'] },
    summary: { type: 'string' }, topics: { type: 'array', items: { type: 'string' } }, action: { type: 'string' }, needsCall: { type: 'boolean' },
  },
};

export interface AiSettings {
  enabled: boolean;
  sttProvider: 'shsms' | 'openai' | 'custom' | 'none';
  sttUrl: string; sttKey: string; sttModel: string; sttLanguage: string;
  /** SHSMS prompt override (Persian instruction sent with the audio attachment) */
  sttPrompt?: string;
  llmProvider: 'shsms' | 'claude' | 'openai' | 'keywords'; llmUrl: string; llmKey: string; llmModel: string;
  analyzeVoicemail: boolean; analyzeCalls: boolean; minSeconds: number;
  /** also transcribe the operator's own track (better speaker labels, twice the speech-to-text cost); default on */
  sttOpTrack?: boolean;
  /** set (never saved) while requests go through the central top-up server */
  billed?: boolean;
}

const STT_PROVIDERS = ['shsms', 'openai', 'custom', 'none'] as const;
const LLM_PROVIDERS = ['shsms', 'claude', 'openai', 'keywords'] as const;

/** Providers that need an API key before transcription runs (SHSMS uses the shared sms.token). */
function sttKeyMissing(s: AiSettings): boolean {
  if (s.sttProvider === 'none' || s.sttProvider === 'custom') return false;
  return !s.sttKey;
}

/** A failed AI HTTP answer as one Persian line: the service's own message when it sends one (OpenAI style). */
async function upstreamError(prefix: string, r: Response) {
  const text = await r.text().catch(() => '');
  let msg = '';
  try { msg = String(JSON.parse(text)?.error?.message || ''); } catch { /* not JSON */ }
  return new Error(`${prefix}: ${msg || `خطای ${r.status} ${text.slice(0, 160)}`}`);
}

/** Headers the top-up server uses to file each request under a panel feature (and charge a retry only once). */
function meteringHeaders(s: AiSettings): Record<string, string> {
  if (!s.billed) return {};
  const ctx = usageCtx.getStore();
  return { 'X-Feature': ctx?.feature || 'other', 'X-Request-Id': randomUUID(), ...(ctx?.callId ? { 'X-Call-Id': String(ctx.callId) } : {}) };
}
const DEFAULTS: AiSettings = {
  enabled: false,
  ...shsmsSttDefaults(),
  sttKey: '',
  llmProvider: 'shsms', llmUrl: shsmsDefaultBaseUrl(), llmKey: '', llmModel: SHSMS_DEFAULT_MODEL,
  analyzeVoicemail: true, analyzeCalls: false, minSeconds: 3,
};
// Claude models that support the server-side refusal fallback
const FALLBACK_MODELS = ['claude-fable-5-1', 'claude-opus-5-5', 'claude-opus-5', 'claude-sonnet-5-5'];

const SYSTEM = `شما تحلیل‌گر تماس‌های مرکز تماس کلینیک جراحی زیبایی بینی دکتر نورون هستید.
متن پیاده‌شده یک پیام صوتی یا مکالمه تلفنی فارسی به شما داده می‌شود (ممکن است غلط تایپی یا محاوره‌ای باشد).
خروجی را فقط به شکل JSON طبق اسکیمای داده‌شده برگردانید و همه متن‌ها فارسی باشند.

دسته‌ها (فقط یکی از این شناسه‌ها):
${CATEGORIES.map(c => `- ${c.id}: ${c.name} — ${c.hint}`).join('\n')}

اولویت (urgency): high اگر نشانه خطر بعد از عمل (خونریزی، تب، درد شدید، تنگی نفس)، شکایت جدی یا درخواست تماس فوری باشد؛ mid برای پیگیری بعد از عمل و تغییر نوبت؛ در غیر این صورت low.
احساس (sentiment): pos / neu / neg.
summary: ۱ تا ۴ جمله کوتاه از نکات اصلی. keywords: حداکثر ۵ کلیدواژه. action: یک اقدام پیشنهادی کوتاه برای اپراتور.`;

const SCHEMA = {
  type: 'object',
  properties: {
    category: { type: 'string', enum: CATEGORIES.map(c => c.id) },
    summary: { type: 'array', items: { type: 'string' } },
    keywords: { type: 'array', items: { type: 'string' } },
    urgency: { type: 'string', enum: ['high', 'mid', 'low'] },
    sentiment: { type: 'string', enum: ['pos', 'neu', 'neg'] },
    action: { type: 'string' },
  },
  required: ['category', 'summary', 'keywords', 'urgency', 'sentiment', 'action'],
  additionalProperties: false,
};

// voice-mailbox messages: the same classification plus a title, the caller's state and an explicit emergency flag
const VM_SYSTEM = `${SYSTEM}

این متن یک «پیام صوتی» است که تماس‌گیرنده در صندوق پیام مطب گذاشته است. علاوه بر موارد بالا:
- topic: موضوع پیام در یک عبارت کوتاه (حداکثر ۸ کلمه)، مثل «ورم و درد شدید روز سوم بعد از عمل».
- mood: حال تماس‌گیرنده: calm (آرام)، worried (نگران)، upset (ناراحت/دلخور)، angry (عصبانی)، pain (درد یا ناخوشی جسمی)، unclear (قابل تشخیص نیست).
- moodNote: یک جمله کوتاه درباره وضعیت و حال تماس‌گیرنده.
- emergency: فقط وقتی true که نشانه خطر جدی و فوری باشد: خونریزی، تب، تنگی نفس، درد شدید و غیرعادی، تورم شدید ناگهانی، عفونت، ضربه به بینی بعد از عمل، یا هر وضعیتی که بیمار صریحاً فوری بودن یا اورژانسی بودن را بگوید. در غیر این صورت false.
- emergencyReason: اگر emergency=true دلیل را در یک جمله بنویس؛ وگرنه رشته خالی.
- callerName: اگر تماس‌گیرنده نام خود را گفته، همان نام؛ وگرنه رشته خالی.
- callbackNumber: اگر شماره دیگری برای تماس گفته، ارقام آن؛ وگرنه رشته خالی.
اگر emergency=true است urgency حتماً high باشد. اگر متن خالی یا نامفهوم است، topic را «پیام نامفهوم یا بدون صحبت» بگذار.`;

const VM_SCHEMA = {
  type: 'object',
  properties: {
    ...SCHEMA.properties,
    topic: { type: 'string' },
    mood: { type: 'string', enum: ['calm', 'worried', 'upset', 'angry', 'pain', 'unclear'] },
    moodNote: { type: 'string' },
    emergency: { type: 'boolean' },
    emergencyReason: { type: 'string' },
    callerName: { type: 'string' },
    callbackNumber: { type: 'string' },
  },
  required: [...SCHEMA.required, 'topic', 'mood', 'moodNote', 'emergency', 'emergencyReason', 'callerName', 'callbackNumber'],
  additionalProperties: false,
};

const CHAT_SYSTEM = `تو متن پیاده‌شده یک تماس تلفنی بین اپراتور مطب دکتر نورون (جراح بینی) و یک بیمار را به نوبت‌های گفتگو تقسیم می‌کنی.
- ترتیب را از «متن کامل تماس» بگیر و هر نوبت را با گوینده‌اش (operator یا patient) برگردان.
- اگر صحبت‌های جداگانه هر طرف داده شده، گوینده را از روی آن‌ها تشخیص بده؛ وگرنه از محتوا (اپراتور معمولاً سلام و معرفی مطب، نوبت و راهنمایی را می‌گوید).
- متن را بازنویسی، خلاصه یا اصلاح نکن و چیزی اضافه نکن؛ فقط تقسیم و برچسب بزن. کلمات نامفهوم را همان‌طور که هست بگذار.`;

const CHAT_SCHEMA = {
  type: 'object',
  properties: { turns: { type: 'array', items: { type: 'object', properties: { who: { type: 'string', enum: ['operator', 'patient'] }, text: { type: 'string' } }, required: ['who', 'text'], additionalProperties: false } } },
  required: ['turns'],
  additionalProperties: false,
};

const COACH_SYSTEM = `تو سرپرست باتجربه مرکز تماس مطب دکتر نورون (جراح بینی) هستی و مکالمه یک اپراتور با بیمار را برای مدیر ارزیابی می‌کنی.
منصف و دقیق باش؛ فقط بر اساس همین مکالمه نظر بده و چیزی از خودت نساز.
- score: نمره کلی ۱ تا ۱۰.
- verdict: یک جمله کوتاه درباره عملکرد کلی.
- criteria: برای هر معیار نمره ۱ تا ۵ و یک توضیح کوتاه:
  politeness (ادب و احترام)، tone (لحن و همدلی با بیمار)، clarity (وضوح و درستی پاسخ‌ها)، listening (گوش دادن و قطع نکردن حرف بیمار)، resolution (پیگیری و به نتیجه رساندن).
- strengths: نکات مثبت (حداکثر ۴).
- improvements: اشکال‌ها (حداکثر ۵). برای هر کدام: issue (اشکال)، quote (جمله‌ای که اپراتور واقعاً گفت؛ اگر به جمله خاصی مربوط نیست خالی)، suggestion (بهتر بود چه می‌گفت یا چه می‌کرد، به شکل جمله پیشنهادی).
اگر اشکالی نبود improvements را خالی بگذار.`;

const COACH_SCHEMA = {
  type: 'object',
  properties: {
    score: { type: 'integer' },
    verdict: { type: 'string' },
    criteria: {
      type: 'array',
      items: { type: 'object', properties: { key: { type: 'string', enum: ['politeness', 'tone', 'clarity', 'listening', 'resolution'] }, score: { type: 'integer' }, note: { type: 'string' } }, required: ['key', 'score', 'note'], additionalProperties: false },
    },
    strengths: { type: 'array', items: { type: 'string' } },
    improvements: {
      type: 'array',
      items: { type: 'object', properties: { issue: { type: 'string' }, quote: { type: 'string' }, suggestion: { type: 'string' } }, required: ['issue', 'quote', 'suggestion'], additionalProperties: false },
    },
  },
  required: ['score', 'verdict', 'criteria', 'strengths', 'improvements'],
  additionalProperties: false,
};

const CALL_SYSTEM = `${SYSTEM}

این بار ورودی مکالمه تلفنی یک اپراتور مطب با بیمار است (نه پیام صوتی). سه کار را انجام بده و همه را در یک JSON برگردان:

۱) turns — تقسیم گفتگو:
${CHAT_SYSTEM.split('\n').slice(1).join('\n')}

۲) category، summary، keywords، urgency، sentiment، action — خلاصه برای مدیر: بیمار چه می‌خواست، اپراتور چه پاسخی داد و نتیجه چه شد. در action بنویس چه پیگیری‌ای لازم است (یا «نیاز به پیگیری ندارد»).

۳) coach — ارزیابی عملکرد اپراتور برای مدیر:
${COACH_SYSTEM.split('\n').slice(1).join('\n')}`;

const CALL_SCHEMA = {
  type: 'object',
  properties: { turns: CHAT_SCHEMA.properties.turns, ...SCHEMA.properties, coach: COACH_SCHEMA },
  required: ['turns', ...SCHEMA.required, 'coach'],
  additionalProperties: false,
};

// ---- built-in keyword analysis (no external service)
const RULES: { cat: string; kw: string[] }[] = [
  { cat: 'postop', kw: ['جراحی', 'عمل', 'بخیه', 'چسب', 'ورم', 'درد', 'کبودی', 'پانسمان', 'آتل'] },
  { cat: 'book', kw: ['نوبت', 'وقت', 'ویزیت', 'رزرو'] },
  { cat: 'cost', kw: ['هزینه', 'قیمت', 'اقساط', 'پرداخت', 'تعرفه', 'بیمه'] },
  { cat: 'consult', kw: ['مشاوره', 'انحراف', 'تنفس', 'سوال', 'سؤال'] },
  { cat: 'complaint', kw: ['شکایت', 'نارضایتی', 'جواب ندادید', 'کسی جواب', 'ناراضی'] },
  { cat: 'cancel', kw: ['لغو', 'کنسل', 'جابه‌جا', 'جابجا', 'تغییر نوبت', 'نمی‌تونم بیام'] },
];
export function keywordAnalysis(t: string) {
  const scored = RULES.map(r => ({ cat: r.cat, kw: r.kw.filter(k => t.includes(k)) })).sort((a, b) => b.kw.length - a.kw.length);
  const top = scored[0].kw.length ? scored[0] : { cat: 'consult', kw: [] as string[] };
  const neg = ['درد', 'شکایت', 'ناراضی', 'عصبانی', 'فوری', 'خونریزی', 'تب'].filter(k => t.includes(k)).length;
  const pos = ['ممنون', 'عالی', 'راضی', 'سپاس'].filter(k => t.includes(k)).length;
  const urgent = ['فوری', 'خونریزی', 'تب', 'اورژانس', 'درد شدید', 'هرچه زودتر'].some(k => t.includes(k));
  const summary = t.split(/[.!؟?\n]+/).map(s => s.trim()).filter(s => s.length > 8).slice(0, 3);
  return {
    category: top.cat, summary: summary.length ? summary : [t.slice(0, 120)], keywords: top.kw.slice(0, 5),
    urgency: urgent || top.cat === 'complaint' ? 'high' : top.cat === 'postop' || top.cat === 'cancel' ? 'mid' : 'low',
    sentiment: top.cat === 'complaint' || neg > pos + 1 ? 'neg' : pos > neg ? 'pos' : 'neu', action: '',
  };
}

@Injectable()
export class AiService implements OnModuleInit {
  private log = new Logger('AI');
  private caches = new Map<string, AiSettings>();
  private q: string[] = [];
  private busy = false;
  constructor(private db: PrismaService, private bus: Bus, private usage: UsageService, private billing: BillingService) {}

  /** The queue lives in memory: after a restart, put back what was waiting and clear what never will be analysed. */
  onModuleInit() {
    setTimeout(() => this.recover().catch(e => this.log.warn('recover: ' + e.message)), 15e3).unref();
    setTimeout(() => bootstrapShsmsFromEnv(this.db).then(() => this.caches.clear()).catch(e => this.log.warn('shsms bootstrap: ' + e.message)), 5e3).unref();
  }

  private async recover() {
    const recent = new Date(Date.now() - 12 * 3600e3);
    const stuck = await this.db.call.findMany({ where: { aiState: 'queued' }, select: { id: true, st: true, recPath: true, dur: true, startedAt: true, queue: true, tenantId: true }, orderBy: { startedAt: 'asc' } });
    let again = 0, cleared = 0;
    for (const c of stuck) {
      if (c.queue === 'دستیار هوشمند') { if (c.startedAt < new Date(Date.now() - 600e3)) { await this.db.call.update({ where: { id: c.id }, data: { aiState: 'none' } }); cleared++; } continue; }
      const s = await this.settings(c.tenantId);
      if (c.startedAt >= recent && (await this.eligible(c, s))) { if (!this.q.includes(c.id)) this.q.push(c.id); again++; }
      else { await this.db.call.update({ where: { id: c.id }, data: { aiState: 'none' } }); cleared++; }
    }
    if (again || cleared) this.log.log(`queue recovered: ${again} re-queued, ${cleared} cleared`);
    this.next();
  }

  async settings(tenantId?: string | null): Promise<AiSettings> {
    const k = scopeKey(tenantId);
    if (!this.caches.has(k)) {
      // Prefer tenant AI row; else inherit platform *preferences* (provider type, models) but never secrets.
      const own = await readSetting(this.db, 'ai', tenantId);
      let data: any = own;
      if (data == null && tenantId) {
        const plat = await readSetting(this.db, 'ai', null);
        if (plat && typeof plat === 'object') {
          const { sttKey: _sk, llmKey: _lk, ...prefs } = plat as any;
          data = prefs;
        }
      }
      this.caches.set(k, { ...DEFAULTS, ...((data as any) || {}) });
    }
    return this.caches.get(k)!;
  }

  async publicView(s: AiSettings, tenantId?: string | null) {
    const hint = (k: string) => (k ? '••••' + k.slice(-4) : '');
    const { sttKey, llmKey, ...rest } = s;
    const account = await shsmsAccountView(this.db, tenantId);
    const usesShsms = s.sttProvider === 'shsms' || s.llmProvider === 'shsms';
    const defaultBase = shsmsDefaultBaseUrl();
    return {
      ...rest,
      hasSttKey: s.sttProvider === 'shsms' ? account.hasKey : !!sttKey,
      sttKeyHint: s.sttProvider === 'shsms' ? (account.hasKey ? account.keyHint : '') : hint(sttKey),
      hasLlmKey: s.llmProvider === 'shsms' ? account.hasKey : !!llmKey,
      llmKeyHint: s.llmProvider === 'shsms' ? (account.hasKey ? account.keyHint : '') : hint(llmKey),
      hasShsmsAccountKey: account.hasKey,
      shsmsAccountKeyHint: account.keyHint,
      shsmsUsesSharedKey: true,
      shsmsReady: !usesShsms || account.hasKey,
      shsmsDefaultBaseUrl: defaultBase,
    };
  }

  async save(b: any, me: Me) {
    const cur = await this.settings(me.tenantId);
    const url = (v: any, d: string) => { const u = String(v ?? d).trim().replace(/\/+$/, ''); if (u && !/^https?:\/\/\S+$/i.test(u)) throw new BadRequestException('آدرس باید با http:// یا https:// شروع شود'); return u; };
    const provider = (STT_PROVIDERS as readonly string[]).includes(b.sttProvider) ? b.sttProvider : cur.sttProvider;
    const llmProvider = (LLM_PROVIDERS as readonly string[]).includes(b.llmProvider) ? b.llmProvider : cur.llmProvider;
    const defaultBase = shsmsDefaultBaseUrl();
    const defaultSttModel = provider === 'shsms' ? SHSMS_DEFAULT_MODEL : provider === 'openai' ? 'gpt-transcribe' : 'whisper-1';
    const defaultLlmModel = llmProvider === 'shsms' ? SHSMS_DEFAULT_MODEL : llmProvider === 'claude' ? 'claude-haiku-5-5' : 'gpt-6-luna';
    const next: AiSettings = {
      enabled: !!(b.enabled ?? cur.enabled),
      sttProvider: provider,
      sttUrl: url(b.sttUrl, cur.sttUrl || (provider === 'shsms' ? defaultBase : '')),
      sttModel: String(b.sttModel ?? cur.sttModel).trim() || defaultSttModel,
      sttLanguage: String(b.sttLanguage ?? cur.sttLanguage).trim() || 'fa',
      sttPrompt: String(b.sttPrompt ?? cur.sttPrompt ?? SHSMS_DEFAULT_PROMPT).trim() || SHSMS_DEFAULT_PROMPT,
      // SHSMS key lives in sms settings (shared). Do not store a second copy on AI.
      sttKey: provider === 'shsms' ? '' : (typeof b.sttKey === 'string' && b.sttKey.trim() ? b.sttKey.trim() : cur.sttKey),
      llmProvider: llmProvider as AiSettings['llmProvider'],
      llmUrl: url(b.llmUrl, cur.llmUrl || (llmProvider === 'shsms' ? defaultBase : '')),
      llmModel: String(b.llmModel ?? cur.llmModel).trim() || defaultLlmModel,
      llmKey: llmProvider === 'shsms' ? '' : (typeof b.llmKey === 'string' && b.llmKey.trim() ? b.llmKey.trim() : cur.llmKey),
      analyzeVoicemail: !!(b.analyzeVoicemail ?? cur.analyzeVoicemail), analyzeCalls: !!(b.analyzeCalls ?? cur.analyzeCalls),
      minSeconds: Math.min(120, Math.max(0, +(b.minSeconds ?? cur.minSeconds) || 0)),
      sttOpTrack: (b.sttOpTrack ?? cur.sttOpTrack) !== false,
    };
    if (b.clearSttKey) next.sttKey = '';
    if (b.clearLlmKey) next.llmKey = '';
    // When auto-analysis is off, skip STT/LLM credential checks — flows do not run.
    if (next.enabled) {
      if (next.llmProvider !== 'keywords' && !next.llmModel) throw new BadRequestException('نام مدل تحلیل را وارد کنید');
      if ((next.llmProvider === 'openai' || next.llmProvider === 'shsms') && !next.llmUrl) throw new BadRequestException('آدرس سرویس تحلیل را وارد کنید');
      if (next.sttProvider !== 'none' && !next.sttUrl) throw new BadRequestException('آدرس سرویس تبدیل گفتار را وارد کنید');
      if (next.sttProvider === 'shsms' || next.llmProvider === 'shsms') {
        const accountKey = await readShsmsAccountKey(this.db, me.tenantId);
        if (!accountKey) throw new BadRequestException('کلید SHSMS در تنظیمات پیامک ذخیره نشده است');
      }
    }
    await writeSetting(this.db, 'ai', next as any, me);
    // Platform save clears tenant caches that may have inherited preference rows.
    if (!me.tenantId) this.caches.clear();
    else this.caches.set(scopeKey(me.tenantId), next);
    const { sttKey, llmKey, ...safe } = next;
    await this.db.auditLog.create({ data: { userId: me.id, userName: me.name, action: 'ai.save', target: 'ai', detail: { ...safe, sttKeyChanged: !!b.sttKey, llmKeyChanged: !!b.llmKey } as any } });
    return this.publicView(next, me.tenantId);
  }

  /** Proxy GET {base}/api/v1/ai/models with the tenant's shared SHSMS key. */
  async listShsmsModels(me: Me, baseUrl?: string) {
    const key = await readShsmsAccountKey(this.db, me.tenantId);
    if (!key) throw new BadRequestException('کلید SHSMS در تنظیمات پیامک ذخیره نشده است');
    const s = await this.settings(me.tenantId);
    const base = String(baseUrl || s.sttUrl || s.llmUrl || shsmsDefaultBaseUrl()).trim().replace(/\/+$/, '');
    if (!base || !/^https?:\/\/\S+$/i.test(base)) throw new BadRequestException('آدرس پایه SHSMS نامعتبر است');
    const url = shsmsModelsUrl(base);
    const r = await fetch(url, {
      method: 'GET',
      headers: { Accept: 'application/json', 'X-API-Key': key },
      signal: AbortSignal.timeout(30e3),
    });
    if (!r.ok) throw await upstreamError('فهرست مدل‌های SHSMS', r);
    const d: any = await r.json().catch(() => ({}));
    const models = parseShsmsModels(d);
    return { base, models, defaultModel: SHSMS_DEFAULT_MODEL };
  }

  // ---------------- speech-to-text
  async transcribe(file: string, s: AiSettings): Promise<{ text: string; conf: number | null }> {
    if (s.sttProvider === 'none') throw new Error('سرویس تبدیل گفتار به متن خاموش است');
    if (s.sttProvider === 'shsms') return this.transcribeShsms(file, s);

    const fd = new FormData();
    const audio = fs.readFileSync(file);
    fd.append('file', new Blob([audio], { type: 'audio/wav' }), 'audio.wav');
    const headers: Record<string, string> = meteringHeaders(s);
    let url = s.sttUrl;
    if (s.sttProvider === 'openai') {
      url = s.sttUrl + '/audio/transcriptions';
      fd.append('model', s.sttModel);
      fd.append('language', s.sttLanguage);
      // whisper-1 gives segment log-probs in verbose_json; the newer transcribe models only answer json
      if (/^whisper/.test(s.sttModel)) fd.append('response_format', 'verbose_json');
      else {
        fd.append('response_format', 'json');
        if (/^gpt-4o(-mini)?-transcribe(?!-diarize)/.test(s.sttModel)) fd.append('include[]', 'logprobs');
      }
      if (s.sttKey) headers.Authorization = 'Bearer ' + s.sttKey;
    } else {
      fd.append('language', s.sttLanguage);
      if (s.sttKey) headers.Authorization = s.sttKey.includes(' ') ? s.sttKey : 'Bearer ' + s.sttKey;
    }
    const r = await fetch(url, { method: 'POST', headers, body: fd, signal: AbortSignal.timeout(300e3) });
    if (!r.ok) throw await upstreamError('سرویس تبدیل گفتار', r);
    const d: any = await r.json();
    // billed per minute of audio (token counts kept when the service reports them)
    this.usage.record({ kind: 'stt', model: s.sttProvider === 'openai' ? s.sttModel : 'custom-stt', seconds: wavSeconds(audio), inTok: d.usage?.input_tokens, outTok: d.usage?.output_tokens });
    const text = String(d.text || '').trim();
    // confidence: explicit value, or the mean segment log-probability returned by Whisper-style APIs
    let conf: number | null = typeof d.confidence === 'number' ? Math.round(d.confidence <= 1 ? d.confidence * 100 : d.confidence) : null;
    if (conf === null && Array.isArray(d.segments) && d.segments.length) {
      const lp = d.segments.map((x: any) => x.avg_logprob).filter((x: any) => typeof x === 'number');
      if (lp.length) conf = Math.round(Math.exp(lp.reduce((a: number, b: number) => a + b, 0) / lp.length) * 100);
    }
    if (conf === null && Array.isArray(d.logprobs) && d.logprobs.length) {
      const lp = d.logprobs.map((x: any) => x.logprob).filter((x: any) => typeof x === 'number');
      if (lp.length) conf = Math.round(Math.exp(lp.reduce((a: number, b: number) => a + b, 0) / lp.length) * 100);
    }
    return { text, conf };
  }

  /** SHSMS: multipart chat with audio attachment → Persian transcript. */
  private async transcribeShsms(file: string, s: AiSettings): Promise<{ text: string; conf: number | null }> {
    const apiKey = (s.sttKey || '').trim();
    if (!apiKey) throw new Error('کلید SHSMS در تنظیمات پیامک وارد نشده است');
    const url = shsmsChatUrl(s.sttUrl);
    if (!url) throw new Error('آدرس پایه SHSMS وارد نشده است');
    const audio = fs.readFileSync(file);
    const { mime, name } = audioMimeAndName(file);
    const fd = new FormData();
    fd.append('model', (s.sttModel || SHSMS_DEFAULT_MODEL).trim() || SHSMS_DEFAULT_MODEL);
    fd.append('prompt', (s.sttPrompt || SHSMS_DEFAULT_PROMPT).trim() || SHSMS_DEFAULT_PROMPT);
    fd.append('max_tokens', String(SHSMS_DEFAULT_MAX_TOKENS));
    fd.append('attachments[]', new Blob([audio], { type: mime }), name);
    const headers: Record<string, string> = { Accept: 'application/json', 'X-API-Key': apiKey };
    const r = await fetch(url, { method: 'POST', headers, body: fd, signal: AbortSignal.timeout(300e3) });
    if (!r.ok) throw await upstreamError('سرویس تبدیل گفتار SHSMS', r);
    const d: any = await r.json().catch(() => ({}));
    if (d.status === 'failed' || d.error) {
      const err = typeof d.error === 'string' ? d.error : (d.error?.message || d.content || 'خطای SHSMS');
      throw new Error('سرویس تبدیل گفتار SHSMS: ' + String(err).slice(0, 200));
    }
    const text = parseShsmsTranscript(d);
    this.usage.record({
      kind: 'stt', model: s.sttModel || SHSMS_DEFAULT_MODEL, seconds: wavSeconds(audio),
      inTok: d.usage?.input_tokens ?? d.usage?.prompt_tokens, outTok: d.usage?.output_tokens ?? d.usage?.completion_tokens,
    });
    let conf: number | null = typeof d.confidence === 'number' ? Math.round(d.confidence <= 1 ? d.confidence * 100 : d.confidence) : null;
    return { text, conf };
  }

  // ---------------- analysis
  async analyzeText(text: string, s: AiSettings) {
    if (s.llmProvider === 'keywords' || !text.trim()) return keywordAnalysis(text);
    return this.llmJson(SYSTEM, 'متن تماس:\n' + text, SCHEMA, s);
  }

  /** One structured (JSON-schema) answer from the configured model. */
  async llmJson(system: string, user: string, schema: any, s: AiSettings): Promise<any> {
    if (s.llmProvider === 'shsms') return this.llmJsonShsms(system, user, schema, s);
    if (s.llmProvider === 'claude') {
      if (!s.llmKey && !s.llmUrl) throw new Error('کلید API برای Claude وارد نشده است');
      const client = new Anthropic({ apiKey: s.llmKey || undefined, baseURL: s.llmUrl || undefined, maxRetries: 2, timeout: 180e3 });
      const useFallback = FALLBACK_MODELS.includes(s.llmModel);
      const res = await client.beta.messages.create({
        model: s.llmModel,
        max_tokens: 16000,
        system,
        messages: [{ role: 'user', content: user }],
        output_config: { effort: 'low', format: { type: 'json_schema', schema } },
        ...(useFallback ? { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' as const } : {}),
      });
      const u: any = res.usage || {};
      this.usage.record({ kind: 'llm', model: (res as any).model || s.llmModel, inTok: (u.input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0), cached: u.cache_read_input_tokens, outTok: u.output_tokens });
      if (res.stop_reason === 'refusal') throw new Error('مدل از تحلیل این متن خودداری کرد');
      const block = res.content.find(b => b.type === 'text');
      if (!block || block.type !== 'text') throw new Error('پاسخ مدل خالی بود');
      return JSON.parse(block.text);
    }
    // OpenAI-compatible chat completions
    if (!s.llmUrl) throw new Error('آدرس API سرویس تحلیل وارد نشده است');
    if (!s.llmKey && /api\.openai\.com/.test(s.llmUrl)) throw new Error('کلید API برای OpenAI وارد نشده است');
    const reasoning = /^(gpt-5|gpt-6|o\d)/.test(s.llmModel);
    const r = await fetch(s.llmUrl + '/chat/completions', {
      method: 'POST', signal: AbortSignal.timeout(180e3),
      headers: { 'Content-Type': 'application/json', ...(s.llmKey ? { Authorization: 'Bearer ' + s.llmKey } : {}), ...meteringHeaders(s) },
      body: JSON.stringify({
        model: s.llmModel,
        messages: [{ role: 'system', content: system + '\nاسکیمای JSON:\n' + JSON.stringify(schema) }, { role: 'user', content: user }],
        response_format: { type: 'json_object' },
        ...(reasoning ? { reasoning_effort: 'low' } : {}),
      }),
    });
    if (!r.ok) throw await upstreamError('سرویس تحلیل', r);
    const d: any = await r.json();
    this.usage.record({ kind: 'llm', model: s.llmModel, inTok: d.usage?.prompt_tokens, cached: d.usage?.prompt_tokens_details?.cached_tokens, outTok: d.usage?.completion_tokens });
    return JSON.parse(String(d.choices?.[0]?.message?.content || '{}'));
  }

  /** SHSMS text analysis via JSON POST /api/v1/ai/chat (shared sms.token). */
  private async llmJsonShsms(system: string, user: string, schema: any, s: AiSettings): Promise<any> {
    const apiKey = (s.llmKey || s.sttKey || '').trim();
    if (!apiKey) throw new Error('کلید SHSMS در تنظیمات پیامک وارد نشده است');
    const base = (s.llmUrl || s.sttUrl || shsmsDefaultBaseUrl()).trim();
    const url = shsmsChatUrl(base);
    if (!url) throw new Error('آدرس پایه SHSMS وارد نشده است');
    const model = (s.llmModel || SHSMS_DEFAULT_MODEL).trim() || SHSMS_DEFAULT_MODEL;
    const r = await fetch(url, {
      method: 'POST',
      signal: AbortSignal.timeout(180e3),
      headers: { Accept: 'application/json', 'Content-Type': 'application/json', 'X-API-Key': apiKey },
      body: JSON.stringify({
        model,
        max_tokens: 4096,
        messages: [
          { role: 'system', content: system + '\nفقط یک شیء JSON معتبر برگردانید (بدون توضیح).\nاسکیمای JSON:\n' + JSON.stringify(schema) },
          { role: 'user', content: user },
        ],
      }),
    });
    if (!r.ok) throw await upstreamError('سرویس تحلیل SHSMS', r);
    const d: any = await r.json().catch(() => ({}));
    if (d.status === 'failed' || d.error) {
      const err = typeof d.error === 'string' ? d.error : (d.error?.message || d.content || 'خطای SHSMS');
      throw new Error('سرویس تحلیل SHSMS: ' + String(err).slice(0, 200));
    }
    this.usage.record({
      kind: 'llm', model,
      inTok: d.usage?.input_tokens ?? d.usage?.prompt_tokens,
      outTok: d.usage?.output_tokens ?? d.usage?.completion_tokens,
    });
    return parseShsmsJsonContent(d);
  }

  /**
   * While this panel is connected to the top-up server («شارژ دلاری»), speech-to-text and analysis go through it:
   * OpenAI-compatible, with the customer key; the server picks the OpenAI key and deducts the cost.
   */
  private async billed(s: AiSettings): Promise<AiSettings | null> {
    const r = await this.billing.route();
    if (!r) return null;
    // Configured SHSMS / custom STT stay on their own endpoint (not the dollar top-up OpenAI proxy).
    // Unconfigured SHSMS defaults still ride the top-up path when billing is on.
    const keepStt = s.sttProvider === 'none'
      || s.sttProvider === 'custom'
      || (s.sttProvider === 'shsms' && !!s.sttUrl && !!s.sttKey);
    const keepLlm = s.llmProvider === 'keywords'
      || (s.llmProvider === 'shsms' && !!(s.llmUrl || s.sttUrl) && !!(s.llmKey || s.sttKey));
    return {
      ...s, billed: true,
      sttProvider: keepStt ? s.sttProvider : 'openai',
      sttUrl: keepStt ? s.sttUrl : r.base,
      sttKey: keepStt ? s.sttKey : r.key,
      sttModel: keepStt ? s.sttModel : (s.sttProvider === 'openai' && s.sttModel ? s.sttModel : 'gpt-transcribe'),
      llmProvider: keepLlm ? s.llmProvider : (s.llmProvider === 'keywords' ? 'keywords' : 'openai'),
      llmUrl: keepLlm ? s.llmUrl : r.base,
      llmKey: keepLlm ? s.llmKey : r.key,
      llmModel: keepLlm ? s.llmModel : (s.llmProvider === 'openai' && s.llmModel ? s.llmModel : 'gpt-6-luna'),
    };
  }

  /** Speech-to-text settings; SHSMS uses the tenant's shared sms.token. */
  private async effectiveStt(tenantId?: string | null): Promise<AiSettings> {
    let s = await this.settings(tenantId);
    if (s.sttProvider === 'shsms') {
      const accountKey = await readShsmsAccountKey(this.db, tenantId);
      s = {
        ...s,
        sttKey: accountKey || s.sttKey || '',
        sttUrl: (s.sttUrl || shsmsDefaultBaseUrl()).replace(/\/+$/, ''),
        sttModel: s.sttModel || SHSMS_DEFAULT_MODEL,
      };
    }
    const b = await this.billed(s);
    if (b) return b;
    if (s.sttProvider === 'none' || s.sttProvider === 'shsms' || s.sttProvider === 'custom' || s.sttKey) return s;
    const agent = await readSetting(this.db, 'aiagent', tenantId);
    const key = String((agent as any)?.openaiKey || '');
    return key ? { ...s, sttProvider: 'openai', sttUrl: 'https://api.openai.com/v1', sttKey: key, sttModel: s.sttModel || 'gpt-transcribe' } : s;
  }

  /** Transcripts of a recorded operator call: the full recording (order) and, when recorded, the operator's own track. */
  private async callTranscripts(c: { recPath: string }, st: AiSettings) {
    const opFile = c.recPath.replace(/\.wav$/, '') + '-op.wav';
    const [mixed, op] = await Promise.all([
      this.transcribe(c.recPath, st),
      st.sttOpTrack !== false && fs.existsSync(opFile) && fs.statSync(opFile).size > 4000 ? this.transcribe(opFile, st).then(r => r.text) : Promise.resolve(''),
    ]);
    return { mixed: mixed.text, conf: mixed.conf, op };
  }

  private cleanCoach(r: any) {
    const n = (v: any, max: number) => Math.min(max, Math.max(1, Math.round(+v || 1)));
    const str = (v: any) => String(v || '').trim();
    return {
      score: n(r.score, 10), verdict: str(r.verdict),
      criteria: (Array.isArray(r.criteria) ? r.criteria : []).filter((c: any) => ['politeness', 'tone', 'clarity', 'listening', 'resolution'].includes(c.key)).map((c: any) => ({ key: c.key, score: n(c.score, 5), note: str(c.note) })),
      strengths: (Array.isArray(r.strengths) ? r.strengths : []).map(str).filter(Boolean).slice(0, 4),
      improvements: (Array.isArray(r.improvements) ? r.improvements : []).map((x: any) => ({ issue: str(x.issue), quote: str(x.quote), suggestion: str(x.suggestion) })).filter((x: any) => x.issue).slice(0, 5),
    };
  }

  /** Voice-mailbox extras: title, caller's state, emergency flag (keyword fallback when no model is set). */
  private vmExtra(r: any, text: string) {
    const str = (v: any, n: number) => String(v || '').trim().slice(0, n);
    const kwEmg = /خونریزی|تب |تب$|تنگی نفس|نفسم|اورژانس|فوری|عفونت|درد شدید/.test(text);
    const emg = typeof r.emergency === 'boolean' ? r.emergency : kwEmg;
    return {
      topic: str(r.topic, 120) || (text.trim() ? str(text, 60) + (text.length > 60 ? '…' : '') : 'پیام بدون صحبت'),
      mood: ['calm', 'worried', 'upset', 'angry', 'pain', 'unclear'].includes(r.mood) ? r.mood : 'unclear',
      moodNote: str(r.moodNote, 200), emg, emgWhy: emg ? str(r.emergencyReason, 200) || 'نشانه‌های اورژانسی در پیام' : '',
      who: str(r.callerName, 60), cbNum: String(r.callbackNumber || '').replace(/\D/g, '').slice(0, 15),
    };
  }

  /** Normalise any provider's answer into the shape the panel uses. */
  private toAi(a: any, text: string, conf: number | null) {
    const cat = CATEGORIES.some(c => c.id === a.category) ? a.category : 'consult';
    return {
      cat, tx: text, conf: conf ?? '—',
      sum: (Array.isArray(a.summary) ? a.summary : [String(a.summary || '')]).map(String).filter(Boolean).slice(0, 4),
      kw: (Array.isArray(a.keywords) ? a.keywords : []).map(String).slice(0, 5),
      urg: ['high', 'mid', 'low'].includes(a.urgency) ? a.urgency : 'low',
      sent: ['pos', 'neu', 'neg'].includes(a.sentiment) ? a.sentiment : 'neu',
      action: String(a.action || ''),
    };
  }

  /** The analysis model to use; SHSMS uses shared sms.token; else falls back to AI receptionist OpenAI key. */
  private async effectiveLlm(tenantId?: string | null): Promise<AiSettings> {
    let s = await this.settings(tenantId);
    if (s.llmProvider === 'shsms') {
      const accountKey = await readShsmsAccountKey(this.db, tenantId);
      s = {
        ...s,
        llmKey: accountKey || s.llmKey || '',
        llmUrl: (s.llmUrl || s.sttUrl || shsmsDefaultBaseUrl()).replace(/\/+$/, ''),
        llmModel: s.llmModel || SHSMS_DEFAULT_MODEL,
      };
    }
    const b = await this.billed(s);
    if (b) return b;
    if (s.llmProvider === 'shsms') return s;
    const hasOwn = s.llmProvider === 'keywords' || !!s.llmKey || (s.llmProvider === 'claude' && !!s.llmUrl);
    if (hasOwn) return s;
    const agent = await readSetting(this.db, 'aiagent', tenantId);
    const key = String((agent as any)?.openaiKey || '');
    if (!key) return { ...s, llmProvider: 'keywords' };
    return { ...s, llmProvider: 'openai', llmUrl: 'https://api.openai.com/v1', llmKey: key, llmModel: s.llmProvider === 'openai' && s.llmModel ? s.llmModel : 'gpt-6-luna' };
  }

  /** Manager's summary of a patient's conversation with the AI receptionist. */
  summarizeConversation(id: string, lines: any[]) {
    return usageCtx.run({ feature: 'agent_summary', callId: id }, () => this.summarizeConversationNow(id, lines));
  }

  private async summarizeConversationNow(id: string, lines: any[]) {
    const ACT: Record<string, string> = {
      verify_surgery_by_national_code: 'استعلام جراحی با کد ملی', confirm_postoperative_identity: 'تأیید هویت بیمار',
      send_application_link: 'ارسال پیامک لینک نوبت‌دهی', send_emergency_sms: 'ارسال پیامک اورژانس', transfer_to_doctor: 'انتقال به پزشک',
    };
    const text = lines.map(l => l.role === 'event' ? `[اقدام دستیار: ${ACT[l.name] || l.name} → ${l.status}]` : `${l.role === 'caller' ? 'بیمار' : 'دستیار'}: ${l.text}`).join('\n');
    if (!lines.some(l => l.role === 'caller')) {
      await this.db.call.update({ where: { id }, data: { aiState: 'none' } });
      return;
    }
    try {
      const s = await this.effectiveLlm();
      const prompt = 'نوع تماس: گفتگوی بیمار با دستیار هوشمند تلفنی کلینیک (نه پیام صوتی). خلاصه را برای مدیر بنویس: بیمار چه می‌خواست، دستیار چه کرد، نتیجه چه شد. در action بنویس چه پیگیری‌ای از طرف کلینیک لازم است (یا «نیاز به پیگیری ندارد»).\n\n' + text;
      const a = await this.analyzeText(prompt, s);
      const ai = this.toAi(a, text, null);
      await this.db.call.update({ where: { id }, data: { ai: ai as any, aiState: 'done', aiError: null } });
      if (ai.urg === 'high') this.bus.emit('notify', { role: '*', text: 'گفتگوی فوری با دستیار هوشمند: ' + (ai.sum[0] || '') });
    } catch (e: any) {
      await this.db.call.update({ where: { id }, data: { aiState: 'failed', aiError: String(e.message).slice(0, 300) } });
    }
    this.bus.emit('calls', { id });
  }

  /** Low-score survey voice comment → text in survey.comment (when speech-to-text is configured). */
  transcribeSurvey(id: string) {
    usageCtx.run({ feature: 'survey', callId: id }, async () => {
      const s = await this.effectiveStt();
      if (!s.enabled || s.sttProvider === 'none' || sttKeyMissing(s)) return;
      const c = await this.db.call.findUnique({ where: { id } });
      const sv: any = c?.survey;
      if (!sv?.rec) return;
      const { text } = await this.transcribe(sv.rec, s);
      if (!text) return;
      await this.db.call.update({ where: { id }, data: { survey: { ...sv, comment: text } } });
      this.bus.emit('calls', { id });
    }).catch(e => this.log.warn(`survey ${id}: ${e.message}`));
  }

  /** Booking-line survey voice comment: transcript, then group / sentiment / summary / follow-up action. */
  bookingSurvey(file: string, score: number) {
    return usageCtx.run({ feature: 'booking_survey' }, async () => {
      const st = await this.effectiveStt();
      if (!st.enabled || st.sttProvider === 'none' || sttKeyMissing(st)) throw new Error('سرویس تبدیل گفتار به متن (تنظیمات هوش مصنوعی) روشن یا تنظیم نشده است');
      const { text, conf } = await this.transcribe(file, st);
      if (!text.trim()) return { text: '', conf, ai: null };
      const llm = await this.effectiveLlm();
      if (llm.llmProvider === 'keywords') return { text, conf, ai: null };
      const r = await this.llmJson(BOOKING_SURVEY_SYSTEM, `امتیاز بیمار به نوبت‌دهی تلفنی: ${score} از ۵\nپیام صوتی بیمار (پیاده‌شده):\n${text}`, BOOKING_SURVEY_SCHEMA, llm);
      const ids = BOOKING_SURVEY_CATS.map(c => c.id);
      const str = (v: any, n = 400) => String(v || '').trim().slice(0, n);
      return { text, conf, ai: {
        category: ids.includes(r.category) ? r.category : 'other',
        sentiment: ['positive', 'neutral', 'negative'].includes(r.sentiment) ? r.sentiment : 'neutral',
        summary: str(r.summary), action: str(r.action), needsCall: !!r.needsCall,
        topics: (Array.isArray(r.topics) ? r.topics : []).map((t: any) => str(t, 40)).filter(Boolean).slice(0, 5),
      } };
    });
  }

  // ---------------- queue
  async eligible(c: { st: string; recPath: string | null; dur: number }, s: AiSettings) {
    if (!s.enabled || !c.recPath || c.recPath === 'demo') return false;
    if (c.st === 'voicemail') return s.analyzeVoicemail && c.dur >= s.minSeconds;
    return s.analyzeCalls && (c.st === 'answered' || c.st === 'transferred') && c.dur >= s.minSeconds;
  }

  /** «تحلیل این تماس» from the call view: any recorded call, whatever the automatic rules say. */
  async analyzeNow(id: string) {
    const c = await this.db.call.findUnique({ where: { id } });
    if (!c || !c.recPath || c.recPath === 'demo') throw new BadRequestException('این تماس ضبط ندارد');
    await this.db.call.update({ where: { id }, data: { aiState: 'queued', aiError: null } });
    this.bus.emit('calls', { id });
    if (!this.q.includes(id)) this.q.push(id);
    this.next();
    return { queued: true };
  }

  enqueue(id: string) {
    (async () => {
      const c = await this.db.call.findUnique({ where: { id } });
      const s = await this.settings(c?.tenantId);
      if (!c || !(await this.eligible(c, s))) return;
      await this.db.call.update({ where: { id }, data: { aiState: 'queued' } });
      if (!this.q.includes(id)) this.q.push(id);
      this.next();
    })().catch(e => this.log.warn(e.message));
  }

  private async next() {
    if (this.busy || !this.q.length) return;
    this.busy = true;
    const id = this.q.shift()!;
    try { await usageCtx.run({ feature: 'call', callId: id }, () => this.process(id)); }
    catch (e: any) {
      this.log.warn(`${id}: ${e.message}`);
      await this.db.call.update({ where: { id }, data: { aiState: 'failed', aiError: String(e.message).slice(0, 300) } }).catch(() => {});
    }
    this.busy = false;
    this.next();
  }

  private async process(id: string) {
    const c0 = await this.db.call.findUnique({ where: { id }, select: { tenantId: true } });
    const [st, llm] = await Promise.all([this.effectiveStt(c0?.tenantId), this.effectiveLlm(c0?.tenantId)]);
    const c = await this.db.call.findUnique({ where: { id } });
    if (!c || !c.recPath || !fs.existsSync(c.recPath)) throw new Error('فایل صوتی پیدا نشد');
    const uc = usageCtx.getStore();
    if (uc) uc.feature = c.st === 'voicemail' ? 'voicemail' : 'call';
    let ai: any;
    if (c.st === 'voicemail') {
      const { text, conf } = await this.transcribe(c.recPath, st);
      const r = llm.llmProvider === 'keywords' || !text.trim() ? keywordAnalysis(text) : await this.llmJson(VM_SYSTEM, 'متن پیام صوتی:\n' + text, VM_SCHEMA, llm);
      ai = { ...this.toAi(r, text, conf), ...this.vmExtra(r, text) };
      if (ai.emg) ai.urg = 'high';
    } else {
      // operator conversation: chat turns plus a summary written for the manager
      // one model request returns the chat turns, the manager's summary and the operator assessment together
      const { mixed, conf, op } = await this.callTranscripts({ recPath: c.recPath }, st);
      if (!mixed.trim() || llm.llmProvider === 'keywords') {
        ai = { ...this.toAi(keywordAnalysis(mixed), mixed, conf), chat: [] };
      } else {
        const user = 'متن کامل تماس به ترتیب زمان:\n' + mixed + (op ? '\n\nفقط صحبت‌های اپراتور کلینیک (هر جمله‌ای که اینجا نیست از بیمار است):\n' + op : '');
        const r = await this.llmJson(CALL_SYSTEM, user, CALL_SCHEMA, llm);
        const turns = (Array.isArray(r.turns) ? r.turns : []).map((x: any) => ({ who: x.who === 'operator' ? 'operator' : 'patient', text: String(x.text || '').trim() })).filter((x: any) => x.text).slice(0, 400);
        const text = turns.length ? turns.map((x: any) => (x.who === 'operator' ? 'اپراتور: ' : 'بیمار: ') + x.text).join('\n') : mixed;
        ai = { ...this.toAi(r, text, conf), chat: turns };
        if (turns.length >= 2 && r.coach) ai.coach = this.cleanCoach(r.coach);
      }
    }
    await this.db.call.update({ where: { id }, data: { ai: ai as any, aiState: 'done', aiError: null } });
    this.bus.emit('calls', { id });
    if (ai.emg) this.bus.emit('notify', { role: '*', text: '🚨 پیام صوتی اورژانسی: ' + (ai.emgWhy || ai.topic || ai.sum[0] || '') });
    else if (ai.urg === 'high') this.bus.emit('notify', { role: '*', text: 'پیام فوری: ' + (ai.sum[0] || 'یک تماس با اولویت فوری تحلیل شد') });
  }

  async status(tenantId?: string | null) {
    const where: any = { recPath: { not: null } };
    if (tenantId) where.tenantId = tenantId;
    const rows = await this.db.call.groupBy({ by: ['aiState'], _count: { _all: true }, where });
    const by = Object.fromEntries(rows.map(r => [r.aiState, r._count._all]));
    const lastFail = await this.db.call.findFirst({ where: { aiState: 'failed', ...(tenantId ? { tenantId } : {}) }, orderBy: { startedAt: 'desc' }, select: { aiError: true } });
    return { done: by.done || 0, queued: (by.queued || 0), failed: by.failed || 0, waiting: by.none || 0, inQueue: this.q.length + (this.busy ? 1 : 0), lastError: lastFail?.aiError || '' };
  }

  /** Queue everything eligible that is not analysed yet (or failed) from the last N days. */
  async requeue(days: number, includeFailed: boolean, tenantId?: string | null) {
    const s = await this.settings(tenantId);
    if (!s.enabled) throw new BadRequestException('ابتدا تحلیل خودکار را فعال و ذخیره کنید');
    const since = new Date(Date.now() - days * 86400e3);
    const where: any = { startedAt: { gte: since }, recPath: { not: null }, aiState: { in: includeFailed ? ['none', 'queued', 'failed'] : ['none', 'queued'] } };
    if (tenantId) where.tenantId = tenantId;
    const list = await this.db.call.findMany({ where, orderBy: { startedAt: 'desc' }, take: 500 });
    let n = 0;
    for (const c of list) {
      const sc = await this.settings(c.tenantId);
      if (await this.eligible(c, sc)) { this.enqueue(c.id); n++; }
    }
    return { queued: n };
  }

  /** Settings test: analyse a sample sentence, and optionally transcribe the latest eligible recording. */
  test(text: string, withStt: boolean, tenantId?: string | null) {
    return usageCtx.run({ feature: 'test' }, () => this.testNow(text, withStt, tenantId));
  }

  private async testNow(text: string, withStt: boolean, tenantId?: string | null) {
    const own = await this.settings(tenantId);
    const s = (await this.billed(own)) || own;
    const out: any = {};
    const t0 = Date.now();
    try {
      out.analysis = this.toAi(await this.analyzeText(text, s), text, null);
      out.analysisMs = Date.now() - t0;
    } catch (e: any) { out.analysisError = e instanceof Anthropic.AuthenticationError ? 'کلید API معتبر نیست' : e.message; }
    if (withStt) {
      const st = await this.effectiveStt(tenantId);
      const c = await this.db.call.findFirst({ where: { recPath: { not: null }, NOT: { recPath: 'demo' } }, orderBy: [{ st: 'desc' }, { startedAt: 'desc' }] });
      if (!c?.recPath) out.sttError = 'هنوز فایل ضبطی برای تست وجود ندارد';
      else {
        const t1 = Date.now();
        try { const r = await this.transcribe(c.recPath, st); out.stt = { callId: c.id, text: r.text, conf: r.conf, ms: Date.now() - t1 }; }
        catch (e: any) { out.sttError = e.message; }
      }
    }
    return out;
  }
}

@Perm('vai')
@Controller('ai')
export class AiController {
  constructor(private ai: AiService) {}

  @Get()
  async get(@CurrentUser() me: Me) {
    const s = await this.ai.settings(me.tenantId);
    return { settings: await this.ai.publicView(s, me.tenantId), status: await this.ai.status(me.tenantId), categories: CATEGORIES.map(({ id, name }) => ({ id, name })) };
  }

  @Put()
  save(@Body() b: any, @CurrentUser() me: Me) { return this.ai.save(b, me); }

  /** SHSMS catalog: GET {base}/api/v1/ai/models (proxied with shared sms.token). */
  @Get('shsms/models')
  shsmsModels(@CurrentUser() me: Me, @Query('base') base?: string) {
    return this.ai.listShsmsModels(me, base);
  }

  @Perm('vai', 'edit')
  @Post('test')
  test(@Body() b: { text?: string; stt?: boolean }, @CurrentUser() me: Me) {
    return this.ai.test(String(b.text || 'سلام وقت بخیر، هفته پیش عمل بینی کردم و از دیشب ورم و درد دارم، لطفاً هرچه زودتر با من تماس بگیرید.').slice(0, 2000), !!b.stt, me.tenantId);
  }

  @Perm('ai', 'edit')
  @Post('analyze/:id')
  analyze(@Param('id') id: string) { return this.ai.analyzeNow(id); }

  @Perm('vai', 'edit')
  @Post('requeue')
  requeue(@Body() b: { days?: number; failed?: boolean }, @CurrentUser() me: Me) { return this.ai.requeue(Math.min(90, Math.max(1, +(b.days ?? 7) || 7)), !!b.failed, me.tenantId); }
}
