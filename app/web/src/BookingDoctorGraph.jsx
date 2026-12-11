import React, { useMemo, useState } from 'react';

const C = {
  navy: '#0B2545',
  teal: '#0E7C7B',
  tealDeep: '#0A5C5B',
  blue: '#1D4E89',
  ink: '#16213A',
  mute: '#5B6B82',
  faint: '#9FB0C8',
  line: '#E3E8EF',
  soft: '#F7F9FC',
  tealSoft: '#E3F2F1',
  blueSoft: '#E2ECFA',
  sand: '#FCF6EA',
  gold: '#C7922B',
  card: '#fff',
  danger: '#b42318',
};

const nid = (p) => p + Math.random().toString(36).slice(2, 9);
const fa = (n) => String(n ?? '').replace(/\d/g, (d) => '۰۱۲۳۴۵۶۷۸۹'[d]);

const field = {
  border: `1px solid ${C.line}`,
  borderRadius: 10,
  padding: '9px 11px',
  fontSize: 13,
  outline: 'none',
  background: '#fff',
  color: C.ink,
  fontFamily: 'inherit',
  width: '100%',
};

const labelSt = { display: 'flex', flexDirection: 'column', gap: 4, fontSize: 11, color: C.mute };
const btnGhost = { background: '#fff', border: `1px solid ${C.line}`, color: C.mute, padding: '8px 12px', borderRadius: 10, fontSize: 12, fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit' };
const btnTeal = { background: C.tealSoft, border: '1px solid #C7E6E3', color: C.tealDeep, padding: '8px 12px', borderRadius: 10, fontSize: 12, fontWeight: 800, cursor: 'pointer', fontFamily: 'inherit' };
const btnDanger = { background: '#fdeceb', border: '1px solid #f5c2bd', color: C.danger, padding: '9px 12px', borderRadius: 10, fontSize: 12, fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit' };

function Card({ title, sub, children, right }) {
  return (
    <div style={{ background: C.card, border: `1px solid ${C.line}`, borderRadius: 20, padding: 20, display: 'flex', flexDirection: 'column', gap: 14, boxShadow: '0 1px 2px rgba(11,37,69,.04),0 14px 34px -20px rgba(11,37,69,.22)' }}>
      <div style={{ display: 'flex', alignItems: 'flex-start', gap: 12, flexWrap: 'wrap' }}>
        <div style={{ flex: 1, minWidth: 200 }}>
          <div style={{ fontWeight: 700, fontSize: 15, color: C.navy }}>{title}</div>
          {sub ? <div style={{ fontSize: 12, color: C.mute, marginTop: 2, lineHeight: 1.7 }}>{sub}</div> : null}
        </div>
        {right}
      </div>
      {children}
    </div>
  );
}

function TestBadge({ result }) {
  if (!result) return null;
  if (result.busy) {
    return <span style={{ fontSize: 11, fontWeight: 700, color: C.mute }}>در حال تست…</span>;
  }
  if (result.ok) {
    const n = result.count != null ? ` · ${fa(result.count)} نوبت` : '';
    return <span style={{ fontSize: 11, fontWeight: 800, color: '#3d6a0c', background: '#eaf4dc', border: '1px solid #cfe3b0', padding: '3px 8px', borderRadius: 999 }}>OK{n}</span>;
  }
  return <span style={{ fontSize: 11, fontWeight: 800, color: C.danger, background: '#fdeceb', border: '1px solid #f5c2bd', padding: '3px 8px', borderRadius: 999, maxWidth: 280, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={result.error || 'ناموفق'}>ناموفق{result.error ? `: ${result.error}` : ''}</span>;
}

function TestBtn({ onClick, busy }) {
  return (
    <button
      type="button"
      disabled={!!busy}
      onClick={(e) => { e.stopPropagation(); onClick?.(); }}
      style={{ ...btnGhost, color: C.blue, opacity: busy ? 0.6 : 1, whiteSpace: 'nowrap' }}
    >
      {busy ? '…' : 'تست'}
    </button>
  );
}

function DocChip({ d, sections, offices, physicians, active, onClick, onTest, testResult }) {
  const sec = (sections || []).find((s) => s.id === d.sectionId);
  const off = (offices || []).find((o) => o.id === d.officeId);
  const phy = (physicians || []).find((p) => p.id === d.doctorId);
  return (
    <div
      style={{
        display: 'flex', flexDirection: 'column', alignItems: 'stretch', gap: 8,
        border: `1px solid ${active ? C.teal : '#C7E6E3'}`,
        background: active ? C.tealSoft : '#fff', borderRadius: 12, padding: '10px 12px',
        minWidth: 200, maxWidth: 320,
        boxShadow: '0 4px 14px -8px rgba(11,37,69,.18)',
      }}
    >
      <button
        type="button"
        onClick={onClick}
        style={{
          display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: 2,
          textAlign: 'right', border: 'none', background: 'transparent', padding: 0,
          cursor: 'pointer', fontFamily: 'inherit',
        }}
      >
        <span style={{ fontSize: 13, fontWeight: 800, color: C.navy }}>{d.name}</span>
        <span style={{ fontSize: 11, color: C.mute }}>{sec?.label || '—'} · {off?.label || '—'} · {phy?.label || '—'}</span>
        <span style={{ fontSize: 11, fontWeight: 700, color: C.tealDeep }}>پزشک {fa(phy?.apiId || '—')} · بخش {fa(sec?.apiId || '—')} · مطب {fa(off?.apiId || '—')}</span>
      </button>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        <TestBtn busy={testResult?.busy} onClick={() => onTest?.(d.id)} />
        <TestBadge result={testResult} />
      </div>
    </div>
  );
}

/**
 * Usable tree flow: IVR → key badge → next IVR or doctor.
 * Nested under each option — no crossing edges, spaced, editable destinations.
 */
function GraphCanvas({ sections, offices, physicians, doctors, ivrs, rootIvrId, sel, onSelect, onSetOptDest, onAddOpt, onDelOpt, onTestDoctor, testResults }) {
  const ivrBy = useMemo(() => Object.fromEntries((ivrs || []).map((i) => [i.id, i])), [ivrs]);
  const docBy = useMemo(() => Object.fromEntries((doctors || []).map((d) => [d.id, d])), [doctors]);

  const reachable = useMemo(() => {
    const seen = new Set();
    const q = [];
    const root = rootIvrId && ivrBy[rootIvrId] ? rootIvrId : (ivrs || [])[0]?.id;
    if (root) q.push(root);
    while (q.length) {
      const id = q.shift();
      if (seen.has(id)) continue;
      seen.add(id);
      for (const o of ivrBy[id]?.opts || []) {
        const m = /^ivr:([A-Za-z0-9_-]+)$/.exec(o.dest || '');
        if (m && !seen.has(m[1])) q.push(m[1]);
      }
    }
    return seen;
  }, [ivrs, ivrBy, rootIvrId]);

  const orphans = (ivrs || []).filter((i) => !reachable.has(i.id));

  const destSelect = (ivrId, optIdx, current, selfId) => (
    <select
      style={{ ...field, minWidth: 200, background: C.soft }}
      value={current || ''}
      onChange={(e) => onSetOptDest?.(ivrId, optIdx, { dest: e.target.value })}
      onClick={(e) => e.stopPropagation()}
    >
      <option value="">— انتخاب مقصد —</option>
      <optgroup label="پزشک">
        {(doctors || []).map((d) => <option key={d.id} value={'doc:' + d.id}>{d.name}</option>)}
      </optgroup>
      <optgroup label="IVR">
        {(ivrs || []).filter((x) => x.id !== selfId).map((x) => <option key={x.id} value={'ivr:' + x.id}>{x.name}</option>)}
      </optgroup>
    </select>
  );

  const renderIvr = (ivrId, depth, trail) => {
    const ivr = ivrBy[ivrId];
    if (!ivr) return null;
    const loop = trail.has(ivrId);
    const active = sel?.kind === 'ivr' && sel?.id === ivrId;
    const isRoot = ivrId === rootIvrId;
    const nextTrail = new Set(trail); nextTrail.add(ivrId);

    return (
      <div key={`tree-${ivrId}-${depth}-${[...trail].join('.')}`} style={{ display: 'flex', flexDirection: 'column', gap: 12, marginRight: depth ? 28 : 0 }}>
        {depth > 0 ? (
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, color: C.faint, fontSize: 12, fontWeight: 700, marginBottom: -4 }}>
            <span style={{ width: 18, height: 1, background: C.line }} />
            ادامه از کلید بالا
          </div>
        ) : null}

        <div
          style={{
            background: active ? C.blueSoft : '#fff',
            border: `1px solid ${active ? C.blue : C.line}`,
            borderRadius: 18,
            overflow: 'hidden',
            boxShadow: '0 8px 24px -16px rgba(11,37,69,.28)',
          }}
        >
          <div
            role="button"
            tabIndex={0}
            onClick={() => onSelect?.({ kind: 'ivr', id: ivrId })}
            style={{
              display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12,
              padding: '14px 16px', cursor: 'pointer',
              background: isRoot ? C.navy : C.blueSoft,
              color: isRoot ? '#E8F7F5' : C.navy,
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <div style={{ width: 10, height: 10, borderRadius: 99, background: isRoot ? '#F2B134' : C.blue }} />
              <div>
                <div style={{ fontWeight: 800, fontSize: 15 }}>{ivr.name}</div>
                <div style={{ fontSize: 11, opacity: 0.75, marginTop: 2 }}>
                  {isRoot ? 'IVR ورودی · شروع تماس' : 'زیرمنوی نوبت'} · {fa((ivr.opts || []).length)} کلید
                </div>
              </div>
            </div>
            {isRoot ? (
              <span style={{ fontSize: 11, fontWeight: 800, background: C.sand, color: C.gold, border: '1px solid #E8D7A8', padding: '4px 10px', borderRadius: 999 }}>ورودی</span>
            ) : null}
          </div>

          {loop ? (
            <div style={{ padding: '12px 16px', fontSize: 12, color: C.mute }}>↻ این منو بالاتر در مسیر آمده (حلقه)</div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column' }}>
              {(ivr.opts || []).length === 0 ? (
                <div style={{ padding: '14px 16px', fontSize: 12, color: C.mute }}>هنوز کلیدی تعریف نشده</div>
              ) : null}
              {(ivr.opts || []).map((o, idx) => {
                const m = /^(ivr|doc):([A-Za-z0-9_-]+)$/.exec(o.dest || '');
                const destDoc = m?.[1] === 'doc' ? docBy[m[2]] : null;
                const destIvr = m?.[1] === 'ivr' ? ivrBy[m[2]] : null;
                return (
                  <div key={idx} style={{ borderTop: `1px solid ${C.line}`, padding: '16px 18px', background: idx % 2 ? C.soft : '#fff' }}>
                    <div style={{ display: 'flex', gap: 14, alignItems: 'stretch' }}>
                      <div style={{
                        flex: '0 0 52px', width: 52, minHeight: 52, borderRadius: 16,
                        display: 'flex', alignItems: 'center', justifyContent: 'center',
                        background: C.tealSoft, border: `1.5px solid #B7DED9`, color: C.tealDeep,
                        fontWeight: 900, fontSize: 22, fontFamily: 'Vazirmatn, Tahoma, sans-serif',
                      }}>
                        {fa(o.k || '؟')}
                      </div>
                      <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 10, minWidth: 0 }}>
                        <div style={{ display: 'flex', gap: 10, alignItems: 'end', flexWrap: 'wrap' }}>
                          <label style={{ ...labelSt, flex: '1 1 160px' }}>برچسب روی تلفن
                            <input
                              style={{ ...field, fontWeight: 700 }}
                              value={o.label || ''}
                              placeholder="مثلاً دکتر زمانی"
                              onChange={(e) => onSetOptDest?.(ivrId, idx, { label: e.target.value })}
                              onClick={(e) => e.stopPropagation()}
                            />
                          </label>
                          <label style={{ ...labelSt, flex: '1 1 220px' }}>مقصد بعد از این کلید
                            {destSelect(ivrId, idx, o.dest, ivrId)}
                          </label>
                          <button type="button" onClick={(e) => { e.stopPropagation(); onDelOpt?.(ivrId, idx); }} style={{ ...btnGhost, color: C.danger, padding: '9px 12px', marginBottom: 1 }} title="حذف کلید">حذف</button>
                        </div>
                        {destDoc ? (
                          <div style={{ display: 'flex', alignItems: 'flex-start', gap: 10, flexWrap: 'wrap' }}>
                            <span style={{ fontSize: 12, fontWeight: 800, color: C.teal, marginTop: 12 }}>← می‌رود به</span>
                            <DocChip
                              d={destDoc}
                              sections={sections}
                              offices={offices}
                              physicians={physicians}
                              active={sel?.kind === 'doc' && sel?.id === destDoc.id}
                              onClick={(e) => { e.stopPropagation(); onSelect?.({ kind: 'doc', id: destDoc.id }); }}
                              onTest={onTestDoctor}
                              testResult={testResults?.['doctor:' + destDoc.id]}
                            />
                          </div>
                        ) : null}
                        {destIvr && !destDoc ? (
                          <div style={{ fontSize: 12, fontWeight: 800, color: C.blue }}>← می‌رود به زیرمنوی «{destIvr.name}» (پایین)</div>
                        ) : null}
                        {!destDoc && !destIvr ? (
                          <div style={{ fontSize: 12, color: C.danger }}>مقصد انتخاب نشده</div>
                        ) : null}
                      </div>
                    </div>
                    {destIvr && !trail.has(destIvr.id) ? (
                      <div style={{ marginTop: 14, marginRight: 66, paddingRight: 14, borderRight: `3px solid #C9D8EF` }}>
                        {renderIvr(destIvr.id, depth + 1, nextTrail)}
                      </div>
                    ) : null}
                  </div>
                );
              })}
              <div style={{ borderTop: `1px dashed ${C.line}`, padding: '10px 16px' }}>
                <button
                  type="button"
                  onClick={(e) => { e.stopPropagation(); onAddOpt?.(ivrId); }}
                  style={{ ...btnGhost, color: C.blue, borderStyle: 'dashed' }}
                >
                  ＋ کلید جدید برای این منو
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    );
  };

  const root = rootIvrId && ivrBy[rootIvrId] ? rootIvrId : (ivrs || [])[0]?.id;
  const empty = !(ivrs || []).length && !(doctors || []).length;

  return (
    <div
      style={{
        borderRadius: 18, border: `1px solid ${C.line}`,
        background: `linear-gradient(180deg, #FBFCFF 0%, ${C.soft} 100%)`,
        padding: 18, minHeight: 280, display: 'flex', flexDirection: 'column', gap: 16,
      }}
      dir="rtl"
    >
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap', alignItems: 'center' }}>
        <div style={{ fontSize: 12, color: C.mute, lineHeight: 1.7 }}>
          جریان خوانا: <b style={{ color: C.navy }}>منو</b> → <b style={{ color: C.tealDeep }}>کلید</b> → <b style={{ color: C.tealDeep }}>پزشک یا زیرمنو</b>. مقصد هر کلید را همین‌جا عوض کنید.
        </div>
        <div style={{ fontSize: 11, fontWeight: 800, color: C.blue, background: C.blueSoft, border: '1px solid #C9D8EF', padding: '4px 10px', borderRadius: 999 }}>
          درخت اتصال
        </div>
      </div>

      {empty ? (
        <div style={{ padding: '40px 12px', textAlign: 'center', color: C.mute, fontSize: 13 }}>
          ابتدا بخش، مطب، پزشک و یک IVR ورودی بسازید
        </div>
      ) : null}

      {root ? renderIvr(root, 0, new Set()) : null}

      {orphans.length ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12, marginTop: 8 }}>
          <div style={{ fontSize: 12, fontWeight: 800, color: C.mute }}>IVRهای خارج از مسیر ورودی</div>
          {orphans.map((iv) => renderIvr(iv.id, 0, new Set()))}
        </div>
      ) : null}

      {(doctors || []).length && !root ? (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
          {(doctors || []).map((d) => (
            <DocChip
              key={d.id}
              d={d}
              sections={sections}
              offices={offices}
              physicians={physicians}
              active={sel?.kind === 'doc' && sel?.id === d.id}
              onClick={() => onSelect?.({ kind: 'doc', id: d.id })}
              onTest={onTestDoctor}
              testResult={testResults?.['doctor:' + d.id]}
            />
          ))}
        </div>
      ) : null}
    </div>
  );
}

/**
 * Per-tenant doctors / sections / offices / named booking IVRs + RTL connection graph.
 */
export default function BookingDoctorGraph({ value, onChange, onTest }) {
  const sections = value?.sections || [];
  const offices = value?.offices || [];
  const physicians = value?.physicians || [];
  const doctors = value?.doctors || [];
  const ivrs = value?.bookingIvrs || [];
  const rootIvrId = value?.rootIvrId || '';
  const [sel, setSel] = useState(null);
  const [tab, setTab] = useState('dests');
  const [tests, setTests] = useState({});

  const patch = (p) => onChange?.({ sections, offices, physicians, doctors, bookingIvrs: ivrs, rootIvrId, ...p });

  const runTest = async (scope, id) => {
    const key = scope + ':' + id;
    setTests((t) => ({ ...t, [key]: { ...(t[key] || {}), busy: true } }));
    try {
      const r = await onTest?.({ scope, id });
      setTests((t) => ({ ...t, [key]: { busy: false, ok: !!r?.ok, error: r?.error, count: r?.count, using: r?.using } }));
    } catch (e) {
      setTests((t) => ({ ...t, [key]: { busy: false, ok: false, error: e?.message || String(e) } }));
    }
  };

  const addSection = () => {
    const id = nid('sec_');
    patch({ sections: [...sections, { id, label: 'بخش جدید', apiId: String(sections.length + 1) }] });
    setSel({ kind: 'sec', id });
    setTab('sections');
  };
  const addOffice = () => {
    const id = nid('off_');
    patch({ offices: [...offices, { id, label: offices.length ? 'مطب جدید' : 'مطب اصلی', apiId: String(offices.length + 1) }] });
    setSel({ kind: 'off', id });
    setTab('offices');
  };
  const addPhysician = () => {
    const id = nid('phy_');
    patch({ physicians: [...physicians, { id, label: physicians.length ? 'پزشک جدید' : 'دکتر زمانی', apiId: String(physicians.length ? physicians.length + 1 : 6) }] });
    setSel({ kind: 'phy', id });
    setTab('physicians');
  };
  const addDoctor = () => {
    if (!sections.length) { addSection(); return; }
    if (!offices.length) { addOffice(); return; }
    if (!physicians.length) { addPhysician(); return; }
    const id = nid('doc_');
    patch({
      doctors: [...doctors, { id, name: 'مقصد نوبت جدید', sectionId: sections[0].id, officeId: offices[0].id, doctorId: physicians[0].id, askNationalCode: true }],
    });
    setSel({ kind: 'doc', id });
    setTab('dests');
  };
  const addIvr = () => {
    const id = nid('bivr_');
    const next = [...ivrs, { id, name: 'منوی نوبت', opts: [] }];
    patch({ bookingIvrs: next, rootIvrId: rootIvrId || id });
    setSel({ kind: 'ivr', id });
    setTab('ivrs');
  };

  const updSec = (id, o) => patch({ sections: sections.map((s) => (s.id === id ? { ...s, ...o } : s)) });
  const delSec = (id) => patch({
    sections: sections.filter((s) => s.id !== id),
    doctors: doctors.filter((d) => d.sectionId !== id),
  });
  const updOff = (id, o) => patch({ offices: offices.map((x) => (x.id === id ? { ...x, ...o } : x)) });
  const delOff = (id) => patch({
    offices: offices.filter((x) => x.id !== id),
    doctors: doctors.filter((d) => d.officeId !== id),
  });
  const updPhy = (id, o) => patch({ physicians: physicians.map((x) => (x.id === id ? { ...x, ...o } : x)) });
  const delPhy = (id) => patch({
    physicians: physicians.filter((x) => x.id !== id),
    doctors: doctors.filter((d) => d.doctorId !== id),
  });
  const updDoc = (id, o) => patch({ doctors: doctors.map((d) => (d.id === id ? { ...d, ...o } : d)) });
  const delDoc = (id) => patch({
    doctors: doctors.filter((d) => d.id !== id),
    bookingIvrs: ivrs.map((iv) => ({ ...iv, opts: (iv.opts || []).filter((o) => o.dest !== 'doc:' + id) })),
  });
  const updIvr = (id, o) => patch({ bookingIvrs: ivrs.map((iv) => (iv.id === id ? { ...iv, ...o } : iv)) });
  const delIvr = (id) => {
    const next = ivrs.filter((iv) => iv.id !== id).map((iv) => ({
      ...iv,
      opts: (iv.opts || []).filter((o) => o.dest !== 'ivr:' + id),
    }));
    patch({ bookingIvrs: next, rootIvrId: rootIvrId === id ? (next[0]?.id || '') : rootIvrId });
  };

  const tabs = [
    { id: 'dests', label: `مقاصد نوبت‌دهی (${fa(doctors.length)})` },
    { id: 'sections', label: `بخش‌ها (${fa(sections.length)})` },
    { id: 'offices', label: `مطب‌ها (${fa(offices.length)})` },
    { id: 'physicians', label: `پزشک‌ها (${fa(physicians.length)})` },
    { id: 'graph', label: 'درخت کمکی (اختیاری)' },
    { id: 'ivrs', label: `IVR تودرتو (${fa(ivrs.length)})` },
  ];

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }} dir="rtl">
      <Card
        title="مقاصد نوبت‌دهی (مثل custom destination)"
        sub="بخش، مطب و پزشک را مثل کاتالوگ با کد API تعریف کنید؛ هر مقصد نوبت از همان‌ها انتخاب می‌شود. در IVR کلید را روی «اتصال به نوبت‌دهی: …» بگذارید. فقط برای این مستأجر."
        right={(
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button type="button" onClick={addSection} style={btnGhost}>＋ بخش</button>
            <button type="button" onClick={addOffice} style={btnGhost}>＋ مطب</button>
            <button type="button" onClick={addPhysician} style={btnGhost}>＋ پزشک</button>
            <button type="button" onClick={addDoctor} style={btnTeal}>＋ مقصد نوبت</button>
          </div>
        )}
      >
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', borderBottom: `1px solid ${C.line}`, paddingBottom: 10 }}>
          {tabs.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              style={{
                border: 'none',
                background: tab === t.id ? C.navy : C.soft,
                color: tab === t.id ? '#9FE3DD' : C.mute,
                padding: '8px 14px',
                borderRadius: 999,
                fontSize: 12,
                fontWeight: 800,
                cursor: 'pointer',
                fontFamily: 'inherit',
              }}
            >
              {t.label}
            </button>
          ))}
        </div>

        {tab === 'graph' ? (
          <GraphCanvas
            sections={sections}
            offices={offices}
            physicians={physicians}
            doctors={doctors}
            ivrs={ivrs}
            rootIvrId={rootIvrId}
            sel={sel}
            onSelect={(x) => { setSel(x); }}
            onSetOptDest={(ivrId, idx, patch) => {
              const iv = ivrs.find((x) => x.id === ivrId);
              if (!iv) return;
              const opts = [...(iv.opts || [])];
              opts[idx] = { ...opts[idx], ...patch };
              updIvr(ivrId, { opts });
            }}
            onAddOpt={(ivrId) => {
              const iv = ivrs.find((x) => x.id === ivrId);
              if (!iv) return;
              const used = new Set((iv.opts || []).map((o) => o.k));
              let k = '1';
              for (const d of '1234567890') { if (!used.has(d)) { k = d; break; } }
              updIvr(ivrId, {
                opts: [...(iv.opts || []), { k, label: 'گزینه', dest: doctors[0] ? 'doc:' + doctors[0].id : '' }],
              });
            }}
            onDelOpt={(ivrId, idx) => {
              const iv = ivrs.find((x) => x.id === ivrId);
              if (!iv) return;
              updIvr(ivrId, { opts: (iv.opts || []).filter((_, i) => i !== idx) });
            }}
            onTestDoctor={(id) => runTest('doctor', id)}
            testResults={tests}
          />
        ) : null}

        {tab === 'sections' ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {!sections.length ? <div style={{ fontSize: 12, color: C.mute }}>مثال: برچسب «جراحی»، کد API بخش = ۱ — سپس پزشک را به این بخش وصل کنید</div> : null}
            {sections.map((s) => {
              const tr = tests['section:' + s.id];
              return (
                <div key={s.id} style={{ display: 'flex', flexDirection: 'column', gap: 8, border: `1px solid ${C.line}`, borderRadius: 14, padding: 12, background: sel?.id === s.id ? C.soft : '#fff' }}>
                  <div style={{ display: 'grid', gridTemplateColumns: '1.4fr 1fr auto auto', gap: 10, alignItems: 'end' }}>
                    <label style={labelSt}>برچسب بخش
                      <input style={field} value={s.label} onChange={(e) => updSec(s.id, { label: e.target.value })} placeholder="جراحی" />
                    </label>
                    <label style={labelSt}>کد بخش برای API (kind)
                      <input style={{ ...field, direction: 'ltr', textAlign: 'left' }} value={s.apiId} onChange={(e) => updSec(s.id, { apiId: e.target.value })} placeholder="1" />
                    </label>
                    <TestBtn busy={tr?.busy} onClick={() => runTest('section', s.id)} />
                    <button type="button" onClick={() => delSec(s.id)} style={btnDanger}>حذف</button>
                  </div>
                  <TestBadge result={tr} />
                </div>
              );
            })}
          </div>
        ) : null}

        {tab === 'offices' ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {!offices.length ? <div style={{ fontSize: 12, color: C.mute }}>مثال: برچسب «مطب اصلی»، کد API مطب = ۱</div> : null}
            {offices.map((o) => {
              const tr = tests['office:' + o.id];
              return (
                <div key={o.id} style={{ display: 'flex', flexDirection: 'column', gap: 8, border: `1px solid ${C.line}`, borderRadius: 14, padding: 12, background: sel?.id === o.id ? C.tealSoft : '#fff' }}>
                  <div style={{ display: 'grid', gridTemplateColumns: '1.4fr 1fr auto auto', gap: 10, alignItems: 'end' }}>
                    <label style={labelSt}>برچسب مطب
                      <input style={field} value={o.label} onChange={(e) => updOff(o.id, { label: e.target.value })} placeholder="مطب اصلی" />
                    </label>
                    <label style={labelSt}>کد مطب برای API (place_id)
                      <input style={{ ...field, direction: 'ltr', textAlign: 'left' }} value={o.apiId} onChange={(e) => updOff(o.id, { apiId: e.target.value })} placeholder="1" />
                    </label>
                    <TestBtn busy={tr?.busy} onClick={() => runTest('office', o.id)} />
                    <button type="button" onClick={() => delOff(o.id)} style={btnDanger}>حذف</button>
                  </div>
                  <TestBadge result={tr} />
                </div>
              );
            })}
          </div>
        ) : null}

        {tab === 'physicians' ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {!physicians.length ? <div style={{ fontSize: 12, color: C.mute }}>مثال: برچسب «دکتر زمانی»، کد API پزشک = ۶ — سپس در مقصد نوبت از لیست انتخاب کنید</div> : null}
            {physicians.map((p) => (
              <div key={p.id} style={{ display: 'grid', gridTemplateColumns: '1.4fr 1fr auto', gap: 10, alignItems: 'end', border: `1px solid ${C.line}`, borderRadius: 14, padding: 12, background: sel?.id === p.id ? C.tealSoft : '#fff' }}>
                <label style={labelSt}>برچسب پزشک
                  <input style={field} value={p.label} onChange={(e) => updPhy(p.id, { label: e.target.value })} placeholder="دکتر زمانی" />
                </label>
                <label style={labelSt}>کد پزشک برای API (doctor_id)
                  <input style={{ ...field, direction: 'ltr', textAlign: 'left' }} value={p.apiId} onChange={(e) => updPhy(p.id, { apiId: e.target.value })} placeholder="6" />
                </label>
                <button type="button" onClick={() => delPhy(p.id)} style={btnDanger}>حذف</button>
              </div>
            ))}
          </div>
        ) : null}

        {tab === 'dests' ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div style={{ fontSize: 12, color: C.mute, lineHeight: 1.7, background: C.blueSoft, border: '1px solid #C9D8EF', borderRadius: 12, padding: '10px 12px' }}>
              بعد از ذخیره، در <b>تنظیمات → IVR</b> برای کلید موردنظر (مثلاً ۲) مقصد را بگذارید روی
              {' '}<b>اتصال به نوبت‌دهی: …</b>. تماس مستقیم به AGI نوبت می‌رود با همان سه شناسه.
            </div>
            {!doctors.length ? <div style={{ fontSize: 12, color: C.mute }}>مثال: «جراحی دکتر زمانی» — بخش + مطب + پزشک از کاتالوگ</div> : null}
            {doctors.map((d) => {
              const tr = tests['doctor:' + d.id];
              const sec = sections.find((s) => s.id === d.sectionId);
              const off = offices.find((o) => o.id === d.officeId);
              const phy = physicians.find((p) => p.id === d.doctorId);
              return (
                <div key={d.id} style={{ display: 'flex', flexDirection: 'column', gap: 10, border: `1px solid ${C.line}`, borderRadius: 14, padding: 12, background: sel?.id === d.id ? C.tealSoft : '#fff' }}>
                  <div style={{ display: 'grid', gridTemplateColumns: '1.2fr 1fr 1fr 1fr', gap: 10 }}>
                    <label style={labelSt}>برچسب مقصد (مثل custom destination)
                      <input style={field} value={d.name} onChange={(e) => updDoc(d.id, { name: e.target.value })} placeholder="جراحی دکتر زمانی" />
                    </label>
                    <label style={labelSt}>بخش
                      <select style={field} value={d.sectionId} onChange={(e) => updDoc(d.id, { sectionId: e.target.value })}>
                        {!sections.length ? <option value="">— ابتدا بخش بسازید —</option> : null}
                        {sections.map((s) => <option key={s.id} value={s.id}>{s.label} (کد {s.apiId})</option>)}
                      </select>
                    </label>
                    <label style={labelSt}>مطب
                      <select style={field} value={d.officeId} onChange={(e) => updDoc(d.id, { officeId: e.target.value })}>
                        {!offices.length ? <option value="">— ابتدا مطب بسازید —</option> : null}
                        {offices.map((o) => <option key={o.id} value={o.id}>{o.label} (کد {o.apiId})</option>)}
                      </select>
                    </label>
                    <label style={labelSt}>پزشک (doctor_id)
                      <select style={field} value={d.doctorId} onChange={(e) => updDoc(d.id, { doctorId: e.target.value })}>
                        {!physicians.length ? <option value="">— ابتدا پزشک بسازید —</option> : null}
                        {physicians.map((p) => <option key={p.id} value={p.id}>{p.label} (کد {p.apiId})</option>)}
                      </select>
                    </label>
                  </div>
                  <button
                    type="button"
                    onClick={() => updDoc(d.id, { askNationalCode: d.askNationalCode === false })}
                    style={{
                      display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12,
                      width: '100%', textAlign: 'right', border: `1px solid ${d.askNationalCode === false ? C.line : '#B7DFDC'}`,
                      background: d.askNationalCode === false ? '#FAFBFC' : C.tealSoft, borderRadius: 12, padding: '10px 12px',
                      cursor: 'pointer', fontFamily: 'inherit',
                    }}
                  >
                    <span style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                      <span style={{ fontSize: 13, fontWeight: 650, color: C.navy }}>آیا می‌خواهید کد ملی پرسیده شود؟</span>
                      <span style={{ fontSize: 11, color: C.mute }}>گزینه AGI برای این مقصد؛ در IVR هم قابل تنظیم است</span>
                    </span>
                    <span style={{
                      width: 42, height: 24, borderRadius: 99, flexShrink: 0, padding: 3,
                      background: d.askNationalCode === false ? '#C9D3E3' : C.teal,
                      display: 'flex', justifyContent: d.askNationalCode === false ? 'flex-start' : 'flex-end', alignItems: 'center',
                    }}>
                      <span style={{ width: 18, height: 18, borderRadius: '50%', background: '#fff' }} />
                    </span>
                  </button>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                    <TestBtn busy={tr?.busy} onClick={() => runTest('doctor', d.id)} />
                    <button type="button" onClick={() => delDoc(d.id)} style={btnDanger}>حذف</button>
                    <span style={{ fontFamily: 'ui-monospace, monospace', direction: 'ltr', fontSize: 11, color: C.mute }}>book:{d.id}</span>
                    <span style={{ fontSize: 11, color: C.mute }}>→ API: پزشک={fa(phy?.apiId || '—')} · مطب={fa(off?.apiId || '—')} · بخش={fa(sec?.apiId || '—')}</span>
                    <TestBadge result={tr} />
                  </div>
                </div>
              );
            })}
          </div>
        ) : null}

        {tab === 'ivrs' ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <label style={{ ...labelSt, maxWidth: 320 }}>IVR ورودی نوبت‌دهی
              <select style={field} value={rootIvrId} onChange={(e) => patch({ rootIvrId: e.target.value })}>
                <option value="">— بدون گراف (شناسه‌های پیش‌فرض) —</option>
                {ivrs.map((iv) => <option key={iv.id} value={iv.id}>{iv.name}</option>)}
              </select>
            </label>
            {ivrs.map((iv) => (
              <div key={iv.id} style={{ border: `1px solid ${C.line}`, borderRadius: 14, padding: 12, background: sel?.id === iv.id ? C.blueSoft : '#fff', display: 'flex', flexDirection: 'column', gap: 10 }}>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr auto auto', gap: 10, alignItems: 'end' }}>
                  <label style={labelSt}>نام IVR
                    <input style={field} value={iv.name} onChange={(e) => updIvr(iv.id, { name: e.target.value })} />
                  </label>
                  <button type="button" onClick={() => patch({ rootIvrId: iv.id })} style={{ background: rootIvrId === iv.id ? C.navy : '#fff', color: rootIvrId === iv.id ? '#9FE3DD' : C.mute, border: `1px solid ${C.line}`, padding: '9px 12px', borderRadius: 10, fontSize: 12, fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit' }}>
                    {rootIvrId === iv.id ? 'ورودی' : 'ورودی کن'}
                  </button>
                  <button type="button" onClick={() => delIvr(iv.id)} style={btnDanger}>حذف</button>
                </div>
                <div style={{ fontSize: 11, color: C.mute }}>کلیدها → IVR دیگر یا پزشک</div>
                {(iv.opts || []).map((o, idx) => (
                  <div key={idx} style={{ display: 'grid', gridTemplateColumns: '70px 1fr 1.4fr auto', gap: 8, alignItems: 'end' }}>
                    <label style={labelSt}>کلید
                      <input style={{ ...field, direction: 'ltr', textAlign: 'center' }} maxLength={1} value={o.k} onChange={(e) => {
                        const opts = [...(iv.opts || [])];
                        opts[idx] = { ...o, k: e.target.value.slice(-1) };
                        updIvr(iv.id, { opts });
                      }} />
                    </label>
                    <label style={labelSt}>برچسب
                      <input style={field} value={o.label} onChange={(e) => {
                        const opts = [...(iv.opts || [])];
                        opts[idx] = { ...o, label: e.target.value };
                        updIvr(iv.id, { opts });
                      }} />
                    </label>
                    <label style={labelSt}>مقصد
                      <select style={field} value={o.dest} onChange={(e) => {
                        const opts = [...(iv.opts || [])];
                        opts[idx] = { ...o, dest: e.target.value };
                        updIvr(iv.id, { opts });
                      }}>
                        <option value="">— انتخاب —</option>
                        <optgroup label="IVR">
                          {ivrs.filter((x) => x.id !== iv.id).map((x) => <option key={x.id} value={'ivr:' + x.id}>{x.name}</option>)}
                        </optgroup>
                        <optgroup label="پزشک">
                          {doctors.map((d) => <option key={d.id} value={'doc:' + d.id}>{d.name}</option>)}
                        </optgroup>
                      </select>
                    </label>
                    <button type="button" onClick={() => updIvr(iv.id, { opts: (iv.opts || []).filter((_, i) => i !== idx) })} style={{ ...btnGhost, padding: '9px 10px' }}>×</button>
                  </div>
                ))}
                <button
                  type="button"
                  onClick={() => updIvr(iv.id, { opts: [...(iv.opts || []), { k: String(((iv.opts || []).length % 9) + 1), label: 'گزینه', dest: doctors[0] ? 'doc:' + doctors[0].id : '' }] })}
                  style={{ alignSelf: 'flex-start', background: '#fff', border: `1px dashed ${C.line}`, color: C.blue, padding: '8px 12px', borderRadius: 10, fontSize: 12, fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit' }}
                >
                  ＋ گزینه کلید
                </button>
              </div>
            ))}
          </div>
        ) : null}
      </Card>
    </div>
  );
}
