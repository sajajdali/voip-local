import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  SHSMS_TRUNK_ID, SHSMS_TRUNK_NAME, assertActivationCode, normalizeActivationCode,
  shsmsTrunkDefaults, shsmsVerifyUrl,
} from '../shsms-activation';

describe('shsms activation helpers', () => {
  it('normalizes and validates 64-hex codes', () => {
    const raw = '  Aa'.repeat(32) + '  ';
    const n = normalizeActivationCode(raw);
    assert.equal(n.length, 64);
    assert.equal(assertActivationCode(n), n.toLowerCase());
    assert.throws(() => assertActivationCode('short'), /۶۴/);
    assert.throws(() => assertActivationCode('g'.repeat(64)), /۶۴/);
  });

  it('builds verify URL without double slashes', () => {
    assert.equal(shsmsVerifyUrl('http://127.0.0.1:18765'), 'http://127.0.0.1:18765/api/v1/voip/activation/verify');
    assert.equal(shsmsVerifyUrl('http://127.0.0.1:18765/'), 'http://127.0.0.1:18765/api/v1/voip/activation/verify');
  });

  it('defaults a logical shsms trunk', () => {
    const t = shsmsTrunkDefaults();
    assert.equal(t.id, SHSMS_TRUNK_ID);
    assert.equal(t.name, SHSMS_TRUNK_NAME);
    assert.equal(t.type, 'SHSMS');
    assert.equal(t.prov, 'shsms');
    assert.ok(Array.isArray(t.activated));
  });
});
