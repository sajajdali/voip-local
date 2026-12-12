/** SHSMS speech-to-text + chat analysis via /api/v1/ai/* (Neuron / voip-local). */
import * as os from 'os';

export const SHSMS_DEFAULT_MODEL = 'GPT-6-Luna';
export const SHSMS_DEFAULT_PROMPT = 'این فایل صوتی را به متن فارسی تبدیل کن';
/** GPT-6-Luna STT often returns empty content with finish_reason=length below ~1024. */
export const SHSMS_DEFAULT_MAX_TOKENS = 1024;
export const SHSMS_CHAT_PATH = '/api/v1/ai/chat';
export const SHSMS_MODELS_PATH = '/api/v1/ai/models';

/** Office LAN Mac when Neuron is on the voip switch (editable override still allowed). */
export const SHSMS_LAN_BASE = 'http://192.168.88.254:18432';
/** Public SHSMS cloud (SMS already uses this host). */
export const SHSMS_PROD_BASE = 'https://shsms.ir';

/** Documented LAN bases (Neuron must use a reachable one — never 127.0.0.1 from .50). */
export const SHSMS_URL_HINTS = {
  /** Current Mac USB LAN bind (as of 2026-12-12); Neuron 192.168.89.50 cannot reach this subnet yet. */
  macUsbLan: 'http://192.168.1.2:18432',
  /** Historical office LAN host for SHSMS when the Mac is on the voip switch. */
  officeLanHistorical: SHSMS_LAN_BASE,
  production: SHSMS_PROD_BASE,
};

function isPrivateHost(h: string): boolean {
  const host = String(h || '').trim().toLowerCase().replace(/:\d+$/, '');
  if (!host || host === 'localhost') return true;
  if (/^127\./.test(host)) return true;
  if (/^192\.168\./.test(host)) return true;
  if (/^10\./.test(host)) return true;
  if (/^172\.(1[6-9]|2\d|3[0-1])\./.test(host)) return true;
  return false;
}

/**
 * Local/LAN vs production/server — same signals the stack already uses:
 * SHSMS_ENV / VOIP_DEPLOY, SHSMS_BASE_URL, NODE_ENV, hostname, private NICs.
 */
export function isShsmsLocalEnv(hostname?: string): boolean {
  const mode = String(process.env.SHSMS_ENV || process.env.VOIP_DEPLOY || '').trim().toLowerCase();
  if (mode === 'lan' || mode === 'local' || mode === 'office') return true;
  if (mode === 'prod' || mode === 'production' || mode === 'server') return false;

  const forced = String(process.env.SHSMS_BASE_URL || '').trim();
  if (forced) {
    try {
      const h = new URL(forced).hostname;
      if (isPrivateHost(h) || /:18432$/i.test(forced)) return true;
      if (/shsms\.ir$/i.test(h)) return false;
    } catch { /* ignore */ }
  }

  if (process.env.NODE_ENV !== 'production') return true;

  const host = String(hostname || process.env.HOSTNAME || '').trim();
  if (host && isPrivateHost(host)) return true;

  try {
    for (const list of Object.values(os.networkInterfaces())) {
      for (const n of list || []) {
        const fam = String((n as any).family);
        if ((fam === 'IPv4' || fam === '4') && !(n as any).internal && isPrivateHost((n as any).address)) return true;
      }
    }
  } catch { /* ignore */ }

  return false;
}

/** Default SHSMS API base: env override, else LAN office Mac, else public https://shsms.ir. */
export function shsmsDefaultBaseUrl(opts?: { hostname?: string }): string {
  const fromEnv = String(process.env.SHSMS_BASE_URL || '').trim().replace(/\/+$/, '');
  if (fromEnv) return fromEnv;
  return isShsmsLocalEnv(opts?.hostname) ? SHSMS_LAN_BASE : SHSMS_PROD_BASE;
}

function joinShsmsPath(base: string, path: string): string {
  const u = String(base || '').trim().replace(/\/+$/, '');
  if (!u) return '';
  if (new RegExp(path.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '/?$', 'i').test(u)) return u.replace(/\/+$/, '');
  return u + path;
}

/** Build the chat endpoint from a configurable base URL (LAN-reachable from Neuron). */
export function shsmsChatUrl(base: string): string {
  return joinShsmsPath(base, SHSMS_CHAT_PATH);
}

/** Build GET /api/v1/ai/models from the same base. */
export function shsmsModelsUrl(base: string): string {
  return joinShsmsPath(base, SHSMS_MODELS_PATH);
}

export type ShsmsModelOption = { name: string; title: string; label: string };

/** Normalize GET /api/v1/ai/models JSON → select options (value = data[].name). */
export function parseShsmsModels(d: any): ShsmsModelOption[] {
  const rows = Array.isArray(d?.data) ? d.data : (Array.isArray(d) ? d : []);
  const out: ShsmsModelOption[] = [];
  const seen = new Set<string>();
  for (const row of rows) {
    const name = String(row?.name || row?.id || '').trim();
    if (!name || seen.has(name)) continue;
    seen.add(name);
    const title = String(row?.title || '').trim();
    out.push({ name, title, label: title && title !== name ? `${name} — ${title}` : name });
  }
  return out;
}

/** Pull Persian transcript text out of heterogeneous SHSMS / chat JSON shapes. */
export function parseShsmsTranscript(d: any): string {
  if (d == null) return '';
  if (typeof d === 'string') return d.trim();
  const pick = (v: any) => (typeof v === 'string' && v.trim() ? v.trim() : '');
  const direct = pick(d.text) || pick(d.content) || pick(d.response) || pick(d.message) || pick(d.output) || pick(d.transcript);
  if (direct) return direct;
  const choice = d.choices?.[0];
  const fromChoice = pick(choice?.message?.content) || pick(choice?.text) || pick(choice?.content);
  if (fromChoice) return fromChoice;
  const nested = pick(d.data?.text) || pick(d.data?.content) || pick(d.result?.text) || pick(d.result?.content)
    || pick(d.answer) || pick(d.reply);
  if (nested) return nested;
  if (typeof d.message === 'object') return pick(d.message.content) || pick(d.message.text);
  return '';
}

/** Extract JSON object from SHSMS chat content (raw JSON or fenced). */
export function parseShsmsJsonContent(d: any): any {
  let raw = parseShsmsTranscript(d);
  if (!raw) return {};
  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced) raw = fenced[1].trim();
  try { return JSON.parse(raw); } catch { /* fall through */ }
  const start = raw.indexOf('{');
  const end = raw.lastIndexOf('}');
  if (start >= 0 && end > start) {
    try { return JSON.parse(raw.slice(start, end + 1)); } catch { /* ignore */ }
  }
  return {};
}

export function audioMimeAndName(filePath: string): { mime: string; name: string } {
  const lower = filePath.toLowerCase();
  if (lower.endsWith('.mp3')) return { mime: 'audio/mpeg', name: 'audio.mp3' };
  if (lower.endsWith('.m4a') || lower.endsWith('.mp4')) return { mime: 'audio/mp4', name: 'audio.m4a' };
  if (lower.endsWith('.ogg') || lower.endsWith('.oga')) return { mime: 'audio/ogg', name: 'audio.ogg' };
  return { mime: 'audio/wav', name: 'audio.wav' };
}

export type ShsmsSttFields = {
  sttProvider: 'shsms';
  sttUrl: string;
  sttModel: string;
  sttPrompt: string;
  sttLanguage: string;
};

export function shsmsSttDefaults(overrides?: Partial<ShsmsSttFields> & { sttKey?: string }): ShsmsSttFields & { sttKey?: string } {
  return {
    sttProvider: 'shsms',
    sttUrl: shsmsDefaultBaseUrl(),
    sttModel: SHSMS_DEFAULT_MODEL,
    sttPrompt: SHSMS_DEFAULT_PROMPT,
    sttLanguage: 'fa',
    ...overrides,
  };
}
