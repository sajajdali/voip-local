import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { destTarget, generate } from '../asterisk/generator';

describe('operator divert dialplan', () => {
  const base: any = {
    exts: [{ n: '102', name: 'پذیرش', sip: 'tn_102', tenantId: 'ten1', rec: true, secret: 'x' }],
    trunks: [{ id: 't31985', on: true, host: '10.0.0.1', did: '31985000', type: 'SIP', codec: 'alaw' }],
    vqs: [{ id: 'tn_q1', name: 'پذیرش', members: ['102'], tenantId: 'ten1' }],
    ivrs: [], snds: [{ id: 's1', name: 'sv', file: 's1.wav' }],
    routes: [], tgroups: [], tconds: [], holidays: [{ date: '1404/01/01', name: 'نوروز' }],
    rgroups: [], fmes: {}, blist: [], bset: {},
    survey: { on: true, qs: [{ label: 'رضایت', snd: 's1' }], minTalk: 0, timeout: 5, retry: 0 },
    tenantSurvey: { ten1: true },
  };

  it('destTarget resolves divert contexts', () => {
    const cfg = { ...base, diverts: [{ id: 'tn_d1', name: 'اپراتور', numbers: ['09121234567'] }] };
    assert.equal(destTarget('divert:tn_d1', cfg), 'cc-divert-tn_d1,s,1');
    assert.equal(destTarget('divert:missing', cfg), 'cc-hang,s,1');
  });

  it('emits hours gate, Dial, survey, and fallback to queue', () => {
    const cfg = {
      ...base,
      diverts: [{
        id: 'tn_d1',
        name: 'ارتباط با اپراتور',
        tenantId: 'ten1',
        numbers: ['09121234567', '02188776655'],
        strat: 'hunt',
        ring: 40,
        confirm: true,
        useHol: true,
        ranges: [{ days: [0, 1, 2, 3, 4], from: '09:00', to: '20:00' }],
        fallback: 'q:tn_q1',
        na: 'vm',
      }],
    };
    const g = generate(cfg, { hookUrl: 'http://127.0.0.1/h', hookSecret: 's', mohDir: '/tmp' });
    const ext = g.files['extensions.conf'];
    assert.match(ext, /\[cc-divert-tn_d1\]/);
    assert.match(ext, /ccholiday/);
    assert.match(ext, /GotoIfTime\(09:00-19:59,sat&sun&mon&tue&wed,\*,\*,Asia\/Tehran\?open\)/);
    assert.match(ext, /Goto\(cc-queue-tn_q1,s,1\)/); // outside hours → queue
    assert.match(ext, /Set\(__CC_RECMODE=always\)/);
    assert.match(ext, /Dial\(Local\/09121234567@cc-outext\/n,40,/);
    assert.match(ext, /Dial\(Local\/02188776655@cc-outext\/n,40,/);
    assert.match(ext, /GotoIf\(\$\["\$\{DIALSTATUS\}"="ANSWER"\]\?cc-survey,s,1\)/);
    assert.equal(g.astdb.ccsurvey.ten1, '1');
    assert.match(ext, /Set\(CC_SVON=/);
  });
});
