import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { generate } from '../asterisk/generator';
import { can, permsOf, PLATFORM_SECTIONS } from '../perms';
import {
  isPoolDid, normalizePoolDid, DID_POOL_MIN, DID_POOL_MAX, tenantAdminPerms,
  didAlreadyAssignedMessage, throwIfDidTaken, isPrismaUniqueViolation, createDidAssignmentSafe, faDid,
  MANUAL_DID_DISABLED_MESSAGE, MANUAL_DID_DISABLED_ON_CREATE_MESSAGE,
} from '../tenants';
import { isSuperAdmin } from '../auth';
import { BadRequestException } from '@nestjs/common';
import {
  cleanFeatures, featureAllows, normalizeInboundDid, prefixDest, prefixDestIfOwned, prefixEntityId, prefixTenantCollection, tenantPrefix,
} from '../tenant-scope';

describe('DID pool 31985', () => {
  it('accepts 31985000…31985999', () => {
    assert.equal(isPoolDid('31985000'), true);
    assert.equal(isPoolDid('31985007'), true);
    assert.equal(isPoolDid('31985999'), true);
    assert.equal(normalizePoolDid('31985-007'), '31985007');
  });
  it('rejects numbers outside the pool', () => {
    assert.equal(isPoolDid('31984999'), false);
    assert.equal(isPoolDid('31986000'), false);
    assert.equal(isPoolDid('21009062'), false);
    assert.equal(isPoolDid(''), false);
    assert.throws(() => normalizePoolDid('123'), /۳۱۹۸۵/);
  });
  it('pool size is 1000', () => {
    assert.equal(DID_POOL_MAX - DID_POOL_MIN + 1, 1000);
  });
  it('normalizes provider DID variants to pool form', () => {
    assert.equal(normalizeInboundDid('031985007'), '31985007');
    assert.equal(normalizeInboundDid('9831985007'), '31985007');
    assert.equal(normalizeInboundDid('009831985007'), '31985007');
    assert.equal(normalizeInboundDid('31985007'), '31985007');
  });
});

describe('SHSMS-only DID assign (no manual suffix)', () => {
  it('exports clear Persian messages for disabled manual assign', () => {
    assert.match(MANUAL_DID_DISABLED_MESSAGE, /shsms/i);
    assert.match(MANUAL_DID_DISABLED_MESSAGE, /تخصیص دستی/);
    assert.match(MANUAL_DID_DISABLED_ON_CREATE_MESSAGE, /بعد از ساخت/);
  });
});

describe('DID already-assigned Persian error', () => {
  it('includes the number in Persian digits', () => {
    const msg = didAlreadyAssignedMessage('31985007');
    assert.equal(msg, `این شماره ${faDid('31985007')} به کاربری دیگر تخصیص داده شده`);
    assert.match(msg, /۳۱۹۸۵۰۰۷/);
    assert.match(msg, /به کاربری دیگر تخصیص داده شده/);
  });
  it('throwIfDidTaken ignores free numbers', () => {
    assert.doesNotThrow(() => throwIfDidTaken(null, '31985001'));
  });
  it('throwIfDidTaken errors when owned by another tenant', () => {
    assert.throws(
      () => throwIfDidTaken({ tenantId: 'other' }, '31985021'),
      (e: any) => e instanceof BadRequestException && String(e.message).includes(didAlreadyAssignedMessage('31985021')),
    );
  });
  it('throwIfDidTaken uses same-tenant message when selfTenantId matches', () => {
    assert.throws(
      () => throwIfDidTaken({ tenantId: 'tenA' }, '31985021', { selfTenantId: 'tenA' }),
      /همین مستأجر/,
    );
  });
  it('maps Prisma P2002 races to the same Persian message', async () => {
    assert.equal(isPrismaUniqueViolation({ code: 'P2002' }), true);
    assert.equal(isPrismaUniqueViolation(new Error('x')), false);
    const db = {
      didAssignment: {
        create: async () => { const e: any = new Error('Unique constraint'); e.code = 'P2002'; throw e; },
      },
    };
    await assert.rejects(
      () => createDidAssignmentSafe(db, { did: '31985099', tenantId: 't1' }),
      (e: any) => e instanceof BadRequestException && String(e.message).includes(didAlreadyAssignedMessage('31985099')),
    );
  });
});

describe('super-admin vs tenant scoping', () => {
  it('platform admin is super-admin', () => {
    assert.equal(isSuperAdmin({ id: '1', name: 'a', role: 'admin', ext: null, username: 'admin', tenantId: null }), true);
  });
  it('tenant-bound admin is not super-admin; trunks open, platform sections closed', () => {
    const me = { id: '2', name: 't', role: 'admin', ext: null, username: 'tadmin', tenantId: 'ten1', perms: permsOf({ role: 'admin', tenantId: 'ten1' }) };
    assert.equal(isSuperAdmin(me), false);
    assert.equal(can(me, 'vtrunk', 'view'), true);
    assert.equal(can(me, 'vtrunk', 'add'), true);
    assert.equal(can(me, 'vtrunk', 'delete'), true);
    assert.equal(can(me, 'tenants', 'view'), false);
    for (const s of PLATFORM_SECTIONS) assert.equal(can(me, s, 'view'), false);
    assert.equal(can(me, 'calls', 'view'), true);
  });
  it('impersonating platform admin is scoped like a tenant, not super-admin', () => {
    const me = {
      id: '1', name: 'a', role: 'admin', ext: null, username: 'admin',
      tenantId: 'ten1', impersonating: true, impersonateTenantId: 'ten1',
      perms: tenantAdminPerms(),
    };
    assert.equal(isSuperAdmin(me), false);
    assert.equal(can(me, 'tenants', 'view'), false);
    assert.equal(can(me, 'vtrunk', 'view'), true);
    assert.equal(can(me, 'calls', 'view'), true);
    assert.equal(can(me, 'vext', 'view'), true);
  });
  it('operator always gets trunk CRUD via permsOf', () => {
    const p = permsOf({ role: 'operator', tenantId: 'ten1' });
    assert.deepEqual(p.vtrunk, ['view', 'add', 'edit', 'delete']);
    assert.equal(can({ role: 'operator', tenantId: 'ten1', perms: p }, 'vtrunk', 'delete'), true);
  });
});

describe('feature flags + id prefix', () => {
  it('defaults all features on', () => {
    const f = cleanFeatures(null);
    assert.equal(f.booking, true);
    assert.equal(f.ai, true);
    assert.equal(f.api, true);
    assert.equal(featureAllows(f, 'booking'), true);
    assert.equal(featureAllows({ ...f, booking: false }, 'booking'), false);
    assert.equal(featureAllows({ ...f, queues: false }, 'vqs'), false);
  });
  it('tenant admin gets AI/integration settings when features on', () => {
    const p = tenantAdminPerms();
    for (const s of ['vai', 'vagent', 'vcrm', 'vapi', 'vsms', 'ai', 'aiconv', 'vtrunk']) {
      assert.ok(p[s]?.includes('view'), s + ' missing');
    }
    for (const s of PLATFORM_SECTIONS) assert.equal(p[s], undefined);
  });
  it('tenant admin loses AI/API when those features are off', () => {
    const p = tenantAdminPerms({ ...cleanFeatures(null), ai: false, api: false, agent: false, crm: false, sms: false });
    for (const s of ['vai', 'vagent', 'vcrm', 'vapi', 'vsms', 'ai', 'aiconv', 'coach']) {
      assert.equal(p[s], undefined, s + ' should be stripped');
    }
    assert.ok(p.vext?.includes('view'));
  });
  it('prefixes entity ids per tenant without collision', () => {
    const a = prefixEntityId('tenantAAA', 'q1');
    const b = prefixEntityId('tenantBBB', 'q1');
    assert.notEqual(a, b);
    assert.equal(prefixDest('tenantAAA', 'q:q1'), 'q:' + a);
    assert.equal(prefixDest('tenantAAA', 'book'), 'book');
    assert.equal(prefixDest('tenantAAA', 'e:101'), 'e:' + prefixEntityId('tenantAAA', '101'));
    assert.ok(tenantPrefix('cuid12345678').startsWith('tn'));
  });
  it('keeps dial number, adds unique sip per tenant', () => {
    const snds = prefixTenantCollection('ten1', 'snds', [{ id: 's99', name: 'hi' }]);
    assert.equal(snds[0].id, 's99');
    const a = prefixTenantCollection('tenantAAA', 'exts', [{ n: '102', name: 'a' }]);
    const b = prefixTenantCollection('tenantBBB', 'exts', [{ n: '102', name: 'b' }]);
    assert.equal(a[0].n, '102');
    assert.equal(b[0].n, '102');
    assert.notEqual(a[0].sip, b[0].sip);
    assert.equal(a[0].sip, prefixEntityId('tenantAAA', '102'));
    assert.equal(a[0].tenantId, 'tenantAAA');
  });
  it('keeps platform defaultDest unprefixed when tenant does not own the queue', () => {
    assert.equal(prefixDestIfOwned('ten1', 'q:q400', { vqs: [] }), 'q:q400');
    assert.equal(prefixDestIfOwned('ten1', 'q:q1', { vqs: [{ id: 'q1' }] }), 'q:' + prefixEntityId('ten1', 'q1'));
  });
});

describe('dialplan DID → tenant', () => {
  it('emits tenant context and destination ahead of generic routes', () => {
    const cfg: any = {
      exts: [{ n: '101', name: 'a' }],
      trunks: [{ id: 't31985', on: true, host: '10.183.101.233', did: '31985001', type: 'SIP', codec: 'alaw' }],
      vqs: [{ id: 'qX', name: 'پذیرش X', members: ['101'] }],
      ivrs: [], snds: [],
      routes: [{ id: 'r1', on: true, did: '', cid: '', dest: 'q:qX', name: 'default', prio: 1 }],
      tgroups: [], tconds: [], holidays: [], rgroups: [], fmes: {}, blist: [], bset: {},
      didRoutes: [{ did: '31985007', tenantId: 'tenX', dest: 'q:qX', name: 'Clinic X' }],
    };
    const g = generate(cfg, { hookUrl: 'http://127.0.0.1/h', hookSecret: 's', mohDir: '/tmp' });
    const ext = g.files['extensions.conf'];
    assert.match(ext, /GotoIf\(\$\["\$\{CC_DID\}"="31985007"/);
    assert.match(ext, /\[cc-tenant-tenX-31985007\]/);
    assert.match(ext, /Set\(__CC_TENANT=tenX\)/);
    assert.match(ext, /Goto\(cc-queue-qX,s,1\)/);
    assert.match(ext, /tenant=\$\{CC_TENANT\}/);
    assert.match(ext, /lookup\?s=s,num=\$\{CC_CID\}&did=\$\{CC_DID\}/);
    // DID normalize strips 98/0 and last-8
    assert.match(ext, /strip98/);
    assert.match(ext, /last8/);
  });

  it('prefixed tenant queue ids do not collide across tenants', () => {
    const cfg: any = {
      exts: [{ n: '201', name: 'a' }, { n: '301', name: 'b' }],
      trunks: [],
      vqs: [
        { id: 'tnA_q1', name: 'A', members: ['201'] },
        { id: 'tnB_q1', name: 'B', members: ['301'] },
      ],
      ivrs: [], snds: [], routes: [], tgroups: [], tconds: [], holidays: [], rgroups: [], fmes: {}, blist: [], bset: {},
      didRoutes: [
        { did: '31985001', tenantId: 'tenA', dest: 'q:tnA_q1', name: 'A' },
        { did: '31985002', tenantId: 'tenB', dest: 'q:tnB_q1', name: 'B' },
      ],
    };
    const g = generate(cfg, { hookUrl: 'http://127.0.0.1/h', hookSecret: 's', mohDir: '/tmp' });
    const ext = g.files['extensions.conf'];
    assert.match(ext, /\[cc-queue-tnA_q1\]/);
    assert.match(ext, /\[cc-queue-tnB_q1\]/);
    assert.match(ext, /Goto\(cc-queue-tnA_q1,s,1\)/);
    assert.match(ext, /Goto\(cc-queue-tnB_q1,s,1\)/);
  });

  it('same dial number on two tenants gets distinct PJSIP endpoints and queue members', () => {
    const sipA = prefixEntityId('tenantAAA', '102');
    const sipB = prefixEntityId('tenantBBB', '102');
    const cfg: any = {
      exts: [
        { n: '102', name: 'A', sip: sipA, tenantId: 'tenantAAA', secret: 'x' },
        { n: '102', name: 'B', sip: sipB, tenantId: 'tenantBBB', secret: 'y' },
      ],
      trunks: [],
      vqs: [
        { id: prefixEntityId('tenantAAA', 'q1'), name: 'QA', members: ['102'], tenantId: 'tenantAAA' },
        { id: prefixEntityId('tenantBBB', 'q1'), name: 'QB', members: ['102'], tenantId: 'tenantBBB' },
      ],
      ivrs: [], snds: [], routes: [], tgroups: [], tconds: [], holidays: [], rgroups: [], fmes: {}, blist: [], bset: {},
      didRoutes: [
        { did: '31985001', tenantId: 'tenantAAA', dest: 'e:' + sipA, name: 'A' },
        { did: '31985002', tenantId: 'tenantBBB', dest: 'q:' + prefixEntityId('tenantBBB', 'q1'), name: 'B' },
      ],
    };
    const g = generate(cfg, { hookUrl: 'http://127.0.0.1/h', hookSecret: 's', mohDir: '/tmp' });
    const pj = g.files['pjsip.conf'];
    const ext = g.files['extensions.conf'];
    const qs = g.files['queues.conf'];
    assert.match(pj, new RegExp('\\[' + sipA + '\\]'));
    assert.match(pj, new RegExp('\\[' + sipB + '\\]'));
    assert.match(pj, new RegExp('username=' + sipA));
    assert.match(pj, new RegExp('username=' + sipB));
    assert.match(pj, /set_var=CC_EXTNUM=102/);
    assert.match(pj, /set_var=CC_TENANT=tenantAAA/);
    assert.match(ext, new RegExp('exten => ' + sipA + ',1,'));
    assert.match(ext, new RegExp('exten => ' + sipB + ',1,'));
    assert.match(ext, new RegExp('Goto\\(cc-ext,' + sipA + ',1\\)'));
    assert.match(qs, new RegExp('member => PJSIP/' + sipA));
    assert.match(qs, new RegExp('member => PJSIP/' + sipB));
    // short dial 102 branches by CC_TENANT
    assert.match(ext, /exten => 102,1,NoOp\(short dial 102\)/);
    assert.match(ext, new RegExp('GotoIf\\(\\$\\["\\$\\{CC_TENANT\\}"="tenantAAA"\\]\\?cc-ext,' + sipA + ',1\\)'));
  });
});
