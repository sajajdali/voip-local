/** SHSMS speech-to-text via multipart POST /api/v1/ai/chat (Neuron / voip-local). */

export const SHSMS_DEFAULT_MODEL = 'GPT-6-Luna';
export const SHSMS_DEFAULT_PROMPT = 'این فایل صوتی را به متن فارسی تبدیل کن';
/** GPT-6-Luna STT often returns empty content with finish_reason=length below ~1024. */
export const SHSMS_DEFAULT_MAX_TOKENS = 1024;
export const SHSMS_CHAT_PATH = '/api/v1/ai/chat';

/** Documented LAN bases (Neuron must use a reachable one — never 127.0.0.1 from .50). */
export const SHSMS_URL_HINTS = {
  /** Current Mac USB LAN bind (as of 2026-12-12); Neuron 192.168.89.50 cannot reach this subnet yet. */
  macUsbLan: 'http://192.168.1.2:18432',
  /** Historical office LAN host for SHSMS when the Mac is on the voip switch. */
  officeLanHistorical: 'http://192.168.88.254:18432',
};

/** Build the chat endpoint from a configurable base URL (LAN-reachable from Neuron). */
export function shsmsChatUrl(base: string): string {
  const u = String(base || '').trim().replace(/\/+$/, '');
  if (!u) return '';
  if (/\/api\/v1\/ai\/chat\/?$/i.test(u)) return u.replace(/\/+$/, '');
  return u + SHSMS_CHAT_PATH;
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
    sttUrl: '',
    sttModel: SHSMS_DEFAULT_MODEL,
    sttPrompt: SHSMS_DEFAULT_PROMPT,
    sttLanguage: 'fa',
    ...overrides,
  };
}
