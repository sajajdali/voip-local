/** SHSMS speech-to-text via multipart POST /api/v1/ai/chat (Neuron / voip-local). */

export const SHSMS_DEFAULT_MODEL = 'GPT-6-Luna';
export const SHSMS_DEFAULT_PROMPT = 'این فایل صوتی را به متن فارسی تبدیل کن';
export const SHSMS_CHAT_PATH = '/api/v1/ai/chat';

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
