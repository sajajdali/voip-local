// SHSMS STT: URL helpers, response parsing, shared sms.token, multipart client.
import { strict as assert } from 'assert';
import * as fs from 'fs';
import * as http from 'http';
import { AddressInfo } from 'net';
import * as os from 'os';
import * as path from 'path';
import { after, before, describe, it } from 'node:test';
import { AiService } from '../ai';
import { BillingService } from '../billing';
import { UsageService } from '../usage';
import {
  SHSMS_DEFAULT_MODEL, SHSMS_DEFAULT_PROMPT, SHSMS_LAN_BASE, SHSMS_MODELS_PATH, SHSMS_PROD_BASE,
  audioMimeAndName, parseShsmsJsonContent, parseShsmsModels, parseShsmsTranscript, shsmsChatUrl,
  shsmsDefaultBaseUrl, shsmsModelsUrl, shsmsSttDefaults,
} from '../shsms';
import { buildShsmsAiPatch, mergeShsmsStt } from '../shsms-bootstrap';

describe('shsms helpers', () => {
  it('builds chat and models URLs from base or full path', () => {
    assert.equal(shsmsChatUrl('http://192.168.89.20:18432'), 'http://192.168.89.20:18432/api/v1/ai/chat');
    assert.equal(shsmsChatUrl('http://192.168.89.20:18432/'), 'http://192.168.89.20:18432/api/v1/ai/chat');
    assert.equal(shsmsChatUrl('http://x/api/v1/ai/chat'), 'http://x/api/v1/ai/chat');
    assert.equal(shsmsChatUrl(''), '');
    assert.equal(shsmsModelsUrl('https://shsms.ir'), 'https://shsms.ir' + SHSMS_MODELS_PATH);
    assert.equal(shsmsModelsUrl('https://shsms.ir/api/v1/ai/models'), 'https://shsms.ir/api/v1/ai/models');
  });

  it('picks LAN vs production default base from env signals', () => {
    const prev = { ...process.env };
    try {
      delete process.env.SHSMS_BASE_URL;
      process.env.SHSMS_ENV = 'lan';
      process.env.NODE_ENV = 'production';
      assert.equal(shsmsDefaultBaseUrl(), SHSMS_LAN_BASE);
      process.env.SHSMS_ENV = 'prod';
      assert.equal(shsmsDefaultBaseUrl(), SHSMS_PROD_BASE);
      process.env.SHSMS_BASE_URL = 'http://custom:18432';
      assert.equal(shsmsDefaultBaseUrl(), 'http://custom:18432');
    } finally {
      for (const k of Object.keys(process.env)) if (!(k in prev)) delete process.env[k];
      Object.assign(process.env, prev);
    }
  });

  it('parses transcript and JSON content from chat responses', () => {
    assert.equal(parseShsmsTranscript({ text: 'سلام' }), 'سلام');
    assert.equal(parseShsmsTranscript({ content: '  خوبم  ' }), 'خوبم');
    assert.equal(parseShsmsTranscript({ choices: [{ message: { content: 'از چت' } }] }), 'از چت');
    assert.equal(parseShsmsTranscript({ data: { text: 'تو در تو' } }), 'تو در تو');
    assert.equal(parseShsmsTranscript({ message: { content: 'آبجکت' } }), 'آبجکت');
    assert.equal(parseShsmsTranscript({}), '');
    assert.deepEqual(parseShsmsJsonContent({ content: '{"cat":"book"}' }), { cat: 'book' });
    assert.deepEqual(parseShsmsJsonContent({ content: '```json\n{"a":1}\n```' }), { a: 1 });
  });

  it('parses models list for select options', () => {
    const opts = parseShsmsModels({
      data: [
        { name: 'GPT-6-Luna', title: null },
        { name: 'DeepSeek-V4.1-Flash', title: 'Flash' },
        { name: 'GPT-6-Luna' },
      ],
    });
    assert.equal(opts.length, 2);
    assert.equal(opts[0].name, 'GPT-6-Luna');
    assert.equal(opts[1].label, 'DeepSeek-V4.1-Flash — Flash');
  });

  it('picks mime from extension', () => {
    assert.deepEqual(audioMimeAndName('/tmp/a.mp3'), { mime: 'audio/mpeg', name: 'audio.mp3' });
    assert.deepEqual(audioMimeAndName('/var/rec.wav'), { mime: 'audio/wav', name: 'audio.wav' });
  });

  it('defaults and merge keep SHSMS as provider without embedding a key', () => {
    const d = shsmsSttDefaults({ sttUrl: 'http://lan:18432' });
    assert.equal(d.sttProvider, 'shsms');
    assert.equal(d.sttModel, SHSMS_DEFAULT_MODEL);
    assert.equal(d.sttPrompt, SHSMS_DEFAULT_PROMPT);
    const merged = mergeShsmsStt({ enabled: true, llmProvider: 'openai', llmKey: 'keep' }, { baseUrl: 'http://lan:18432' });
    assert.equal(merged.sttProvider, 'shsms');
    assert.equal(merged.sttUrl, 'http://lan:18432');
    assert.equal(merged.sttKey, '');
    assert.equal(merged.llmKey, 'keep');
    const patch = buildShsmsAiPatch({ baseUrl: 'http://lan:1' });
    assert.equal(patch.sttProvider, 'shsms');
    assert.equal(patch.sttKey, '');
    assert.equal(patch.enabled, true);
  });
});

describe('AiService SHSMS transcribe', () => {
  type Seen = { method: string; url: string; headers: http.IncomingHttpHeaders; body: string };
  const seen: Seen[] = [];
  let url = '';
  const KEY = 'test-shsms-key-not-secret';
  let smsToken = KEY;
  const srv = http.createServer((req, res) => {
    let body = '';
    req.on('data', c => (body += c));
    req.on('end', () => {
      seen.push({ method: req.method!, url: req.url!, headers: req.headers, body });
      if (req.headers['x-api-key'] !== KEY) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: { message: 'bad key' } }));
        return;
      }
      if (req.url === '/api/v1/ai/models') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ data: [{ name: 'GPT-6-Luna', title: null }, { name: 'DeepSeek-V4.1-Flash', title: 'Flash' }] }));
        return;
      }
      if (req.url === '/api/v1/ai/chat') {
        const isJson = String(req.headers['content-type'] || '').includes('application/json');
        res.writeHead(200, { 'Content-Type': 'application/json' });
        if (isJson) {
          res.end(JSON.stringify({ content: '{"category":"consult","summary":["خلاصه"],"keywords":["بینی"],"urgency":"low","sentiment":"neu","action":"پیگیری"}', usage: { prompt_tokens: 10, completion_tokens: 20 } }));
        } else {
          res.end(JSON.stringify({ content: 'این یک متن فارسی آزمایشی است', usage: { input_tokens: 3, output_tokens: 8 } }));
        }
        return;
      }
      res.writeHead(404); res.end('no');
    });
  });

  const db = {
    configEntry: {
      findUnique: async ({ where }: any) => {
        if (where.key === 'sms') return smsToken ? { key: 'sms', data: { token: smsToken, enabled: true, dryRun: true, timeoutSec: 15, templates: [] } } : null;
        if (where.key === 'ai') return {
          key: 'ai',
          data: {
            enabled: true, sttProvider: 'shsms', sttUrl: url, sttKey: '', sttModel: 'GPT-6-Luna', sttLanguage: 'fa',
            sttPrompt: SHSMS_DEFAULT_PROMPT, llmProvider: 'keywords', llmUrl: '', llmKey: '', llmModel: '',
            analyzeVoicemail: true, analyzeCalls: false, minSeconds: 0,
          },
        };
        return null;
      },
      upsert: async () => ({}),
    },
    tenantConfig: { findUnique: async () => null, upsert: async () => ({}) },
    auditLog: { create: async () => ({}) },
    aiUsage: { create: async () => ({}) },
    call: { findMany: async () => [], findFirst: async () => null, findUnique: async () => null, update: async () => ({}), groupBy: async () => [] },
  } as any;

  const billing = new BillingService(db);
  const ai = new AiService(db, { emit() {} } as any, new UsageService(db), billing);

  before(async () => {
    await new Promise<void>(r => srv.listen(0, '127.0.0.1', () => r()));
    url = 'http://127.0.0.1:' + (srv.address() as AddressInfo).port;
  });
  after(() => srv.close());

  it('POSTs multipart chat with X-API-Key and returns Persian text', async () => {
    seen.length = 0;
    const wav = path.join(os.tmpdir(), 'shsms-stt-test.wav');
    fs.writeFileSync(wav, Buffer.alloc(16044));
    const s = {
      enabled: true,
      sttProvider: 'shsms' as const,
      sttUrl: url,
      sttKey: KEY,
      sttModel: 'GPT-6-Luna',
      sttLanguage: 'fa',
      sttPrompt: SHSMS_DEFAULT_PROMPT,
      llmProvider: 'keywords' as const,
      llmUrl: '', llmKey: '', llmModel: '',
      analyzeVoicemail: true, analyzeCalls: false, minSeconds: 0,
    };
    const r = await ai.transcribe(wav, s);
    assert.equal(r.text, 'این یک متن فارسی آزمایشی است');
    assert.equal(seen.length, 1);
    assert.equal(seen[0].url, '/api/v1/ai/chat');
    assert.equal(seen[0].headers['x-api-key'], KEY);
    assert.match(seen[0].headers['content-type'] || '', /^multipart\/form-data/);
    assert.match(seen[0].body, /name="model"\r\n\r\nGPT-6-Luna/);
    assert.match(seen[0].body, /name="prompt"/);
    assert.match(seen[0].body, /name="attachments\[\]"/);
    assert.match(seen[0].body, /name="max_tokens"\r\n\r\n1024/);
    fs.unlinkSync(wav);
  });

  it('resolves the shared sms.token when AI has no sttKey', async () => {
    seen.length = 0;
    smsToken = KEY;
    (ai as any).caches?.clear?.();
    const wav = path.join(os.tmpdir(), 'shsms-stt-shared.wav');
    fs.writeFileSync(wav, Buffer.alloc(16044));
    const st = await (ai as any).effectiveStt(null);
    assert.equal(st.sttProvider, 'shsms');
    assert.equal(st.sttKey, KEY);
    const r = await ai.transcribe(wav, st);
    assert.equal(r.text, 'این یک متن فارسی آزمایشی است');
    assert.equal(seen[0].headers['x-api-key'], KEY);
    fs.unlinkSync(wav);
  });

  it('rejects missing key', async () => {
    const wav = path.join(os.tmpdir(), 'shsms-stt-nokey.wav');
    fs.writeFileSync(wav, Buffer.alloc(100));
    await assert.rejects(
      ai.transcribe(wav, { ...shsmsSttDefaults({ sttUrl: url }), sttKey: '', enabled: true, llmProvider: 'keywords', llmUrl: '', llmKey: '', llmModel: '', analyzeVoicemail: true, analyzeCalls: false, minSeconds: 0 } as any),
      /کلید SHSMS/,
    );
    fs.unlinkSync(wav);
  });

  it('lists SHSMS models via shared sms.token', async () => {
    seen.length = 0;
    smsToken = KEY;
    (ai as any).caches?.clear?.();
    const r = await ai.listShsmsModels({ id: 'u', name: 't', tenantId: null } as any, url);
    assert.equal(r.models.length, 2);
    assert.equal(r.models[0].name, 'GPT-6-Luna');
    assert.equal(seen[0].url, '/api/v1/ai/models');
    assert.equal(seen[0].headers['x-api-key'], KEY);
  });

  it('analyses text through SHSMS chat JSON with shared key', async () => {
    seen.length = 0;
    smsToken = KEY;
    (ai as any).caches?.clear?.();
    // Force settings cache toward SHSMS LLM
    const s = {
      enabled: true,
      sttProvider: 'shsms' as const, sttUrl: url, sttKey: KEY, sttModel: 'GPT-6-Luna', sttLanguage: 'fa',
      sttPrompt: SHSMS_DEFAULT_PROMPT,
      llmProvider: 'shsms' as const, llmUrl: url, llmKey: KEY, llmModel: 'GPT-6-Luna',
      analyzeVoicemail: true, analyzeCalls: false, minSeconds: 0,
    };
    const out = await ai.llmJson('sys', 'متن تماس:\nسلام', { type: 'object' }, s as any);
    assert.equal(out.category, 'consult');
    assert.equal(seen[0].url, '/api/v1/ai/chat');
    assert.equal(seen[0].headers['x-api-key'], KEY);
    assert.match(seen[0].headers['content-type'] || '', /application\/json/);
  });
});
