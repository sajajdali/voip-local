import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { pickCrmAgentId } from '../patients';
import { generate } from '../asterisk/generator';

describe('pickCrmAgentId', () => {
  it('prefers summary.agent_id', () => {
    assert.equal(pickCrmAgentId({
      found: true, appointments_total: 1,
      summary: { agent_id: 17, agent_name: 'سارا', full_name: 'بیمار' },
      appointments: [{ id: 1, agent_id: 99, date: '1404/01/01' }],
    }), '17');
  });

  it('falls back to next then appointments', () => {
    assert.equal(pickCrmAgentId({
      found: true, appointments_total: 1,
      next_appointment: { id: 2, agent_id: 'aa-1', date: '1404/02/01' },
      appointments: [{ id: 1, agent_id: 'bb-2', date: '1403/12/01' }],
    }), 'aa-1');
    assert.equal(pickCrmAgentId({
      found: true, appointments_total: 1,
      appointments: [{ id: 1, agent_id: 'bb-2', date: '1403/12/01' }],
    }), 'bb-2');
  });

  it('returns empty when missing', () => {
    assert.equal(pickCrmAgentId(null), '');
    assert.equal(pickCrmAgentId({ found: false }), '');
    assert.equal(pickCrmAgentId({ found: true, appointments_total: 0, appointments: [] }), '');
  });
});

describe('«اتصال به زیبایار» at the start of the call', () => {
  const base = (prefagent: any): any => ({
    exts: [{ n: '101', name: 'a' }], trunks: [], vqs: [{ id: 'q1', name: 'q', members: ['101'] }],
    ivrs: [{ id: 'm1', name: 'منو' }], snds: [], routes: [{ id: 'r1', on: true, did: '', cid: '', dest: 'ivr:m1', name: 'd', prio: 1 }],
    tgroups: [], tconds: [], holidays: [], rgroups: [], fmes: {}, blist: [], bset: {}, prefagent,
    didRoutes: [{ did: '31985000', tenantId: 'sina', dest: 'q:q1', name: 'سینا' }],
  });
  const ctx = (conf: string, name: string) => {
    const i = conf.indexOf(`[${name}]`);
    assert.ok(i >= 0, 'context ' + name);
    const j = conf.indexOf('\n[', i + 1);
    return conf.slice(i, j < 0 ? undefined : j);
  };
  const gen = (p: any) => generate(base(p), { hookUrl: 'http://127.0.0.1/h', hookSecret: 's', mohDir: '/tmp' }).files['extensions.conf'];

  it('rings the agent for startRingSec before the route destination', () => {
    const route = ctx(gen({ ringSec: 40, atStart: true, startRingSec: 20 }), 'cc-route-r1');
    const dial = route.indexOf('Dial(PJSIP/${CC_PREFEXT},20,');
    const dest = route.indexOf('Goto(cc-ivr-m1,s,1)');
    assert.ok(dial > 0 && dest > dial, 'agent rings first, then the menu');
    assert.match(route, /prefagent\?s=s,num=\$\{CC_NUM\}&did=\$\{CC_DID\}/);
    assert.match(route, /DEVICE_STATE\(PJSIP\/\$\{CC_PREFEXT\}\)\}"!="NOT_INUSE"\]\?zbmiss/);
    assert.match(route, /DIALSTATUS\}"="ANSWER"\]\?cc-survey,s,1/);
  });

  it('applies to tenant DID routes too', () => {
    assert.match(ctx(gen({ atStart: true }), 'cc-tenant-sina-31985000'), /Dial\(PJSIP\/\$\{CC_PREFEXT\},20,/);
  });

  it('a tenant DID can turn it on by itself (prefStart)', () => {
    const cfg = base({ ringSec: 40 });
    cfg.didRoutes[0].prefStart = 15;
    const conf = generate(cfg, { hookUrl: 'http://127.0.0.1/h', hookSecret: 's', mohDir: '/tmp' }).files['extensions.conf'];
    assert.match(ctx(conf, 'cc-tenant-sina-31985000'), /Dial\(PJSIP\/\$\{CC_PREFEXT\},15,/);
    assert.doesNotMatch(ctx(conf, 'cc-route-r1'), /CC_PREFEXT/);
  });

  it('is off unless atStart is set', () => {
    assert.doesNotMatch(ctx(gen({ ringSec: 40 }), 'cc-route-r1'), /CC_PREFEXT/);
  });

  it('the queue does not ring the same agent twice', () => {
    const q = ctx(gen({ atStart: true }), 'cc-queue-q1');
    assert.ok(q.indexOf('CC_PREFDONE}"="1"]?prefdone') < q.indexOf('prefagent?s='));
  });
});
