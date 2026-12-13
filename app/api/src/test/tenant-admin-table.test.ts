import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  expiryTone, filterTenantAdminRows, laterDate, msUntilExpiry,
} from '../tenant-admin-table';

const DAY = 86400e3;
const NOW = Date.parse('2026-06-15T12:00:00.000Z');

function row(partial: Record<string, any>) {
  return {
    id: partial.id || 't1',
    name: partial.name || 'A',
    slug: partial.slug || 'a',
    expiresAt: partial.expiresAt ?? null,
    expired: !!partial.expired,
    callCount: partial.callCount ?? 0,
    appointmentCount: partial.appointmentCount ?? 0,
    createdAt: partial.createdAt || '2026-01-01T00:00:00.000Z',
  };
}

describe('tenant admin table helpers', () => {
  it('msUntilExpiry and expiryTone', () => {
    assert.equal(msUntilExpiry(null, NOW), null);
    assert.equal(expiryTone(null, false, NOW), 'none');
    assert.equal(expiryTone(new Date(NOW - DAY), false, NOW), 'expired');
    assert.equal(expiryTone(new Date(NOW + 3 * DAY), false, NOW), 'soon');
    assert.equal(expiryTone(new Date(NOW + 20 * DAY), false, NOW), 'warn');
    assert.equal(expiryTone(new Date(NOW + 60 * DAY), false, NOW), 'ok');
    assert.equal(expiryTone(new Date(NOW + 60 * DAY), true, NOW), 'expired');
  });

  it('filters expired and expiring windows', () => {
    const rows = [
      row({ id: '1', name: 'کلینیک الف', slug: 'a', expiresAt: new Date(NOW - DAY), expired: true, callCount: 10, appointmentCount: 2 }),
      row({ id: '2', name: 'کلینیک ب', slug: 'b', expiresAt: new Date(NOW + 5 * DAY), callCount: 3, appointmentCount: 1 }),
      row({ id: '3', name: 'مرکز ج', slug: 'c', expiresAt: new Date(NOW + 40 * DAY), callCount: 50, appointmentCount: 20 }),
      row({ id: '4', name: 'بدون انقضا', slug: 'd', expiresAt: null, callCount: 0, appointmentCount: 0 }),
    ];
    const expired = filterTenantAdminRows(rows, { expiredOnly: true }, NOW);
    assert.deepEqual(expired.map(r => r.id), ['1']);
    const soon7 = filterTenantAdminRows(rows, { expiringDays: 7 }, NOW);
    assert.deepEqual(soon7.map(r => r.id), ['2']);
    const soon30 = filterTenantAdminRows(rows, { expiringDays: 30 }, NOW);
    assert.deepEqual(soon30.map(r => r.id).sort(), ['2']);
    const q = filterTenantAdminRows(rows, { q: 'مرکز' }, NOW);
    assert.deepEqual(q.map(r => r.id), ['3']);
  });

  it('sorts nearest expiry first by default', () => {
    const rows = [
      row({ id: 'far', expiresAt: new Date(NOW + 40 * DAY), callCount: 1 }),
      row({ id: 'near', expiresAt: new Date(NOW + 2 * DAY), callCount: 9 }),
      row({ id: 'none', expiresAt: null, callCount: 100 }),
      row({ id: 'past', expiresAt: new Date(NOW - 2 * DAY), expired: true, callCount: 2 }),
    ];
    const sorted = filterTenantAdminRows(rows, { sort: 'expiresAsc' }, NOW);
    assert.deepEqual(sorted.map(r => r.id), ['past', 'near', 'far', 'none']);
    const byCalls = filterTenantAdminRows(rows, { sort: 'callsDesc' }, NOW);
    assert.equal(byCalls[0].id, 'none');
  });

  it('min/max call and appointment filters', () => {
    const rows = [
      row({ id: '1', callCount: 5, appointmentCount: 1 }),
      row({ id: '2', callCount: 20, appointmentCount: 8 }),
      row({ id: '3', callCount: 100, appointmentCount: 0 }),
    ];
    assert.deepEqual(filterTenantAdminRows(rows, { minCalls: 10, maxCalls: 50 }, NOW).map(r => r.id), ['2']);
    assert.deepEqual(filterTenantAdminRows(rows, { minAppointments: 5 }, NOW).map(r => r.id), ['2']);
  });

  it('laterDate picks the newer timestamp', () => {
    const a = new Date(NOW);
    const b = new Date(NOW + DAY);
    assert.equal(laterDate(a, b), b);
    assert.equal(laterDate(null, a), a);
    assert.equal(laterDate(null, null), null);
  });
});
