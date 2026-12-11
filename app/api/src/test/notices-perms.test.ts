import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { can, PLATFORM_SECTIONS, SECTIONS } from '../perms';
import { isSuperAdmin } from '../auth';

describe('broadcast notices permissions', () => {
  it('notices is a platform-only section in SECTIONS', () => {
    assert.ok(SECTIONS.some(s => s.key === 'notices'));
    assert.ok(PLATFORM_SECTIONS.has('notices'));
  });

  it('platform admin can manage notices', () => {
    const me = { id: '1', name: 'a', role: 'admin', ext: null, username: 'admin', tenantId: null };
    assert.equal(isSuperAdmin(me), true);
    assert.equal(can(me, 'notices', 'view'), true);
    assert.equal(can(me, 'notices', 'add'), true);
  });

  it('tenant admin cannot manage notices section', () => {
    const me = { id: '2', name: 't', role: 'admin', ext: null, username: 'tadmin', tenantId: 'ten1', perms: {} };
    assert.equal(can(me, 'notices', 'view'), false);
  });
});
