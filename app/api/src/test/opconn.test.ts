import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { classifyZibayar, dossierClass, isPreferredRing } from '../opconn';
import { extDigits } from '../callevents';

describe('extDigits', () => {
  it('strips tenant sip prefix', () => {
    assert.equal(extDigits('tnvekjxww1_102'), '102');
    assert.equal(extDigits('102'), '102');
    assert.equal(extDigits('PJSIP/tnvekjxww1_102'), '102');
  });
});

describe('dossierClass', () => {
  it('priorVip when appointments_total > 0', () => {
    assert.equal(dossierClass({ found: true, appointments_total: 3, appointments: [] }), 'priorVip');
  });
  it('noAppt when found false or zero appointments', () => {
    assert.equal(dossierClass({ found: false }), 'noAppt');
    assert.equal(dossierClass({ found: true, appointments_total: 0, appointments: [] }), 'noAppt');
  });
  it('priorVip from dastgheib services', () => {
    assert.equal(dossierClass({ found: true, patient: {}, services: [{ id: 1 }] }), 'priorVip');
  });
  it('unknown when empty', () => {
    assert.equal(dossierClass(null), 'unknown');
    assert.equal(dossierClass({}), 'unknown');
  });
});

describe('isPreferredRing', () => {
  it('detects preferred target', () => {
    assert.equal(isPreferredRing({ callId: 'C1', event: 'call.ringing', seq: 1, occurredAt: new Date(), payload: { data: { target: 'preferred', extension: '105' } } }), true);
    assert.equal(isPreferredRing({ callId: 'C1', event: 'call.ringing', seq: 1, occurredAt: new Date(), payload: { preferred: true, extension: '105' } }), true);
    assert.equal(isPreferredRing({ callId: 'C1', event: 'call.ringing', seq: 1, occurredAt: new Date(), payload: { target: 'extension', extension: '101' } }), false);
    assert.equal(isPreferredRing({ callId: 'C1', event: 'call.answered', seq: 1, occurredAt: new Date(), payload: { target: 'preferred' } }), false);
  });
});

describe('classifyZibayar', () => {
  const ev = (event: string, payload: any, seq = 1) => ({ callId: 'C1', event, seq, occurredAt: new Date(), payload });

  it('none when no preferred events', () => {
    const z = classifyZibayar({ st: 'answered', opExt: '101' }, [ev('call.answered', { extension: '101' })]);
    assert.equal(z.attempted, false);
    assert.equal(z.outcome, 'none');
  });

  it('zibayar when preferred rings and same ext answers', () => {
    const z = classifyZibayar({ st: 'answered', opExt: '105' }, [
      ev('call.ringing', { data: { target: 'preferred', preferred: true, extension: '105' } }, 1),
      ev('call.answered', { extension: '105' }, 2),
    ]);
    assert.equal(z.attempted, true);
    assert.equal(z.zibayarAnswered, true);
    assert.equal(z.outcome, 'zibayar');
    assert.equal(z.zibayarExt, '105');
    assert.equal(z.answerExt, '105');
  });

  it('other when preferred.missed then another ext answers', () => {
    const z = classifyZibayar({ st: 'answered', opExt: '102' }, [
      ev('call.ringing', { target: 'preferred', extension: '105', preferred: true }, 1),
      ev('preferred.missed', { extension: '105' }, 2),
      ev('call.queued', { queue: 'پذیرش' }, 3),
      ev('call.answered', { extension: '102' }, 4),
    ]);
    assert.equal(z.attempted, true);
    assert.equal(z.zibayarAnswered, false);
    assert.equal(z.zibayarMissed, true);
    assert.equal(z.outcome, 'other');
    assert.equal(z.answerExt, '102');
  });

  it('missed when preferred.missed and nobody answers', () => {
    const z = classifyZibayar({ st: 'missed', opExt: null }, [
      ev('call.ringing', { target: 'preferred', extension: '105' }, 1),
      ev('preferred.missed', { extension: '105' }, 2),
    ]);
    assert.equal(z.outcome, 'missed');
    assert.equal(z.answerExt, '');
  });

  it('missed when preferred ring but answer is different ext without miss marker', () => {
    const z = classifyZibayar({ st: 'answered', opExt: '101' }, [
      ev('call.ringing', { target: 'preferred', extension: '105' }, 1),
      ev('call.answered', { extension: '101' }, 2),
    ]);
    assert.equal(z.zibayarMissed, true);
    assert.equal(z.outcome, 'other');
  });
});
