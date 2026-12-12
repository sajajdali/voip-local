import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { buildSimulateInboundAction } from '../asterisk/asterisk.service';
import { assertSimulateInboundRate } from '../calls';
import { generate } from '../asterisk/generator';

const baseCfg = () => ({
  exts: [{ n: '1001', name: 'Test', sip: '1001', secret: 'x' }],
  trunks: [],
  vqs: [],
  ivrs: [],
  snds: [],
  routes: [],
  oroutes: [],
  tgroups: [],
  tconds: [],
  holidays: [],
  rgroups: [],
  fmes: {},
  blist: [],
  bset: { anon: false, action: 'hang' },
  didRoutes: [{ did: '31985009', tenantId: 'sina', name: 'Sina', dest: 'hang' }],
} as any);

describe('simulate inbound AMI payload', () => {
  it('builds Local/@from-trunk Wait originate with custom CallerID', () => {
    const a = buildSimulateInboundAction({ did: '31985009', callerId: '09121234567', callerName: 'سجاد' });
    assert.equal(a.Action, 'Originate');
    assert.equal(a.Channel, 'Local/31985009@from-trunk');
    assert.equal(a.Application, 'Wait');
    assert.equal(a.Data, '120');
    assert.equal(a.CallerID, '"سجاد" <09121234567>');
    assert.ok(!('Context' in a));
  });

  it('builds hear mode: PJSIP ext → from-trunk/<did>', () => {
    const a = buildSimulateInboundAction({
      did: '31985-009', callerId: '989121234567', hearSip: '1001', callerName: 'Test "x"',
    });
    assert.equal(a.Channel, 'PJSIP/1001');
    assert.equal(a.Context, 'from-trunk');
    assert.equal(a.Exten, '31985009');
    assert.equal(a.CallerID, '"Test x" <989121234567>');
    assert.ok(!('Application' in a));
  });

  it('strips non-digits from did and cid', () => {
    const a = buildSimulateInboundAction({ did: '31985-009', callerId: '0912 123 4567' });
    assert.equal(a.Channel, 'Local/31985009@from-trunk');
    assert.match(String(a.CallerID), /<09121234567>/);
  });
});

describe('simulate inbound rate limit', () => {
  it('allows a burst then blocks', () => {
    let hits: number[] = [];
    const t0 = 1_000_000;
    for (let i = 0; i < 5; i++) hits = assertSimulateInboundRate(hits, t0 + i * 100);
    assert.throws(() => assertSimulateInboundRate(hits, t0 + 500), /صبر کنید/);
    // after the whole window has slid past the burst
    hits = assertSimulateInboundRate(hits, t0 + 70_000);
    assert.equal(hits.length, 1);
  });
});

describe('dialplan *88 uses AstDB test CallerID', () => {
  it('writes cctestcid lookup into cc-internal-ext', () => {
    const g = generate(baseCfg(), { hookUrl: 'http://127.0.0.1/h', hookSecret: 's', mohDir: '/tmp/moh' });
    const conf = g.files['extensions.conf'] || Object.values(g.files).find(t => /_\*88\./.test(String(t))) || '';
    const text = typeof conf === 'string' ? conf : String(conf);
    assert.match(text, /exten => _\*88\./);
    assert.match(text, /DB\(cctestcid\/\$\{FILTER\(0-9,\$\{CALLERID\(num\)\}\)\}/);
    assert.match(text, /Goto\(cc-inbound,s,1\)/);
  });
});

describe('dialplan short-code inbound test (dial 23)', () => {
  it('includes cc-inbound-test before cc-internal-ext with owned-code → cc-inbound', () => {
    const g = generate(baseCfg(), { hookUrl: 'http://127.0.0.1/h', hookSecret: 's', mohDir: '/tmp/moh' });
    const text = g.files['extensions.conf'];
    assert.match(text, /\[cc-inbound-test\]/);
    assert.match(text, /include => cc-inbound-test/);
    assert.match(text, /include => cc-internal-ext/);
    // owned short code loads DID + CID from AstDB then enters real inbound
    assert.match(text, /DB_EXISTS\(cctestcode\/\$\{EXTEN\}\)/);
    assert.match(text, /DB\(cctestdid\/\$\{FILTER\(0-9,\$\{CALLERID\(num\)\}\)\}/);
    assert.match(text, /Goto\(cc-inbound,s,1\)/);
    // non-owners / missing setup → rest context (short dial + outbound), not ext-only
    assert.match(text, /Goto\(cc-internal-rest,\$\{EXTEN\},1\)/);
    assert.match(text, /\[cc-internal-rest\]/);
    assert.doesNotMatch(text, /Goto\(cc-internal-ext,\$\{EXTEN\},1\)/);
    const iInternal = text.indexOf('[cc-internal]');
    assert.ok(iInternal >= 0, 'cc-internal context present');
    const internalBlock = text.slice(iInternal, iInternal + 400);
    const iTest = internalBlock.indexOf('include => cc-inbound-test');
    const iExt = internalBlock.indexOf('include => cc-internal-ext');
    assert.ok(iTest >= 0 && iExt > iTest, 'cc-inbound-test must be included before cc-internal-ext in cc-internal');
  });
});
