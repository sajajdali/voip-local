import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { describe, it } from 'node:test';
import { generate } from '../asterisk/generator';
import {
  TENANT_DEFAULT_IVR_ID, TENANT_DEFAULT_KEYS, buildDefaultIvr, buildDefaultSnds, buildDefaultSurvey,
  defaultSoundId, materializeDefaultWav, tenantDefaultsDir,
} from '../tenant-defaults';
import { tenantPrefix } from '../tenant-scope';

describe('tenant default voices', () => {
  it('builds unique sound ids from tenant prefix', () => {
    const a = defaultSoundId('tenantAAA', 'welcome');
    const b = defaultSoundId('tenantBBB', 'welcome');
    assert.notEqual(a, b);
    assert.equal(a, `s${tenantPrefix('tenantAAA')}_welcome`);
    assert.equal(defaultSoundId('x', 'nazar-start'), `s${tenantPrefix('x')}_nazar_start`);
  });

  it('builds snds / IVR / survey wiring for welcome + nazar start/end', () => {
    const tid = 'cmtenantseed01';
    const welcome = defaultSoundId(tid, TENANT_DEFAULT_KEYS.welcome);
    const start = defaultSoundId(tid, TENANT_DEFAULT_KEYS.nazarStart);
    const end = defaultSoundId(tid, TENANT_DEFAULT_KEYS.nazarEnd);
    const snds = buildDefaultSnds(tid, { welcome: 12, 'nazar-start': 13, 'nazar-end': 4 });
    assert.equal(snds.length, 3);
    assert.equal(snds[0].id, welcome);
    assert.equal(snds[0].cat, 'greet');
    assert.equal(snds[1].id, start);
    assert.equal(snds[2].id, end);

    const ivrs = buildDefaultIvr(welcome);
    assert.equal(ivrs[0].id, TENANT_DEFAULT_IVR_ID);
    assert.equal(ivrs[0].greet, welcome);
    assert.deepEqual(ivrs[0].opts, []);

    const survey = buildDefaultSurvey(start, end);
    assert.equal(survey.on, true);
    assert.equal(survey.thanks, end);
    assert.equal(survey.qs[0].snd, start);
    assert.equal(survey.intro, '');
  });

  it('packages default wav/mp3 under assets/tenant-defaults', () => {
    const dir = tenantDefaultsDir();
    assert.ok(fs.existsSync(dir), dir);
    for (const key of Object.values(TENANT_DEFAULT_KEYS)) {
      assert.ok(
        fs.existsSync(path.join(dir, key + '.wav')) || fs.existsSync(path.join(dir, key + '.mp3')),
        key,
      );
    }
  });

  it('materializes Asterisk wav into a temp sounds dir', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tn-def-'));
    try {
      const dest = path.join(tmp, 'welcome.wav');
      materializeDefaultWav('welcome', dest);
      assert.ok(fs.existsSync(dest));
      assert.ok(fs.statSync(dest).size > 1000);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('dialplan routes tenant surveys to a per-tenant context', () => {
    const tid = 'tenSurvey1';
    const start = defaultSoundId(tid, 'nazar-start');
    const end = defaultSoundId(tid, 'nazar-end');
    const welcome = defaultSoundId(tid, 'welcome');
    const cfg: any = {
      exts: [{ n: '101', name: 'a', tenantId: tid }],
      trunks: [],
      vqs: [{ id: 'q1', name: 'q', members: ['101'], tenantId: tid }],
      ivrs: [{ id: 'i1', name: 'منوی اصلی', greet: welcome, opts: [], tenantId: tid }],
      snds: [
        { id: welcome, name: 'w', tenantId: tid },
        { id: start, name: 's', tenantId: tid },
        { id: end, name: 'e', tenantId: tid },
      ],
      routes: [], tgroups: [], tconds: [], holidays: [], rgroups: [], fmes: {}, blist: [], bset: {},
      survey: { on: false, qs: [] },
      tenantSurveys: {
        [tid]: buildDefaultSurvey(start, end),
      },
      didRoutes: [{ did: '31985001', tenantId: tid, dest: 'ivr:i1', name: 'T' }],
    };
    const g = generate(cfg, { hookUrl: 'http://127.0.0.1/h', hookSecret: 's', mohDir: '/tmp' });
    const ext = g.files['extensions.conf'];
    assert.match(ext, /\[cc-survey\]/);
    assert.match(ext, /\[cc-survey-plat\]/);
    assert.match(ext, new RegExp('\\[cc-survey-' + tid + '\\]'));
    assert.match(ext, /DIALPLAN_EXISTS\(cc-survey-\$\{CC_TENANT\}/);
    assert.match(ext, new RegExp(`Playback\\(custom/${end}\\)`));
    assert.match(ext, new RegExp(`Read\\(CC_SV1,custom/${start}`));
    assert.match(ext, new RegExp(`\\[cc-ivr-i1\\]|\\[cc-ivr-`)); // ivr context present
    assert.match(ext, new RegExp(`Background\\(custom/${welcome}\\)`));
  });
});
