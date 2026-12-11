import React, { useMemo, useState } from 'react';

const C = {
  navy: '#0B2545',
  teal: '#0E7C7B',
  tealDeep: '#0A5C5B',
  blue: '#1D4E89',
  ink: '#16213A',
  mute: '#5B6B82',
  line: '#E3E8EF',
  soft: '#F7F9FC',
  tealSoft: '#E3F2F1',
  blueSoft: '#E2ECFA',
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

function GraphCanvas({ sections, doctors, ivrs, rootIvrId, sel, onSelect }) {
  const layout = useMemo(() => {
    const ivrNodes = (ivrs || []).map((ivr, i) => ({
      id: ivr.id, kind: 'ivr', name: ivr.name, root: ivr.id === rootIvrId,
      x: 70, y: 36 + i * 108,
    }));
    const docNodes = (doctors || []).map((d, i) => {
      const sec = (sections || []).find((s) => s.id === d.sectionId);
      return {
        id: d.id, kind: 'doc', name: d.name,
        meta: `${sec?.label || 'بخش'} · api ${sec?.apiId || '—'} · مطب ${d.officeId} · پزشک ${d.doctorId}`,
        x: 390, y: 36 + i * 100,
      };
    });
    const edges = [];
    for (const ivr of ivrs || []) {
      for (const o of ivr.opts || []) {
        const m = /^(ivr|doc):([A-Za-z0-9_-]+)$/.exec(o.dest || '');
        if (!m) continue;
        edges.push({ from: ivr.id, to: m[2], key: o.k, label: o.label || o.k });
      }
    }
    const height = Math.max(220, 48 + Math.max(ivrNodes.length, docNodes.length, 1) * 108);
    return { nodes: [...ivrNodes, ...docNodes], edges, height };
  }, [sections, doctors, ivrs, rootIvrId]);

  const byId = Object.fromEntries(layout.nodes.map((n) => [n.id, n]));
  const path = (e) => {
    const a = byId[e.from], b = byId[e.to];
    if (!a || !b) return null;
    const x1 = a.x + 150, y1 = a.y + 32, x2 = b.x, y2 = b.y + 32;
    const mx = (x1 + x2) / 2;
    return { d: `M ${x1} ${y1} C ${mx} ${y1}, ${mx} ${y2}, ${x2} ${y2}`, midX: mx, midY: (y1 + y2) / 2, e };
  };

  return (
    <div style={{ position: 'relative', overflow: 'auto', borderRadius: 16, border: `1px solid ${C.line}`, background: `linear-gradient(135deg, #FFFFFF 0%, ${C.tealSoft} 48%, ${C.blueSoft} 100%)`, minHeight: 220 }} dir="rtl">
      <svg width="640" height={layout.height} viewBox={`0 0 640 ${layout.height}`} style={{ display: 'block', minWidth: 640, direction: 'relative', zIndex: 1 }}>
        <defs>
          <marker id="bkArrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
            <path d="M 0 0 L 10 5 L 0 10 z" fill={C.teal} />
          </marker>
        </defs>
        {layout.edges.map((e, i) => {
          const p = path(e);
          if (!p) return null;
          return (
            <g key={i}>
              <path d={p.d} fill="none" stroke={C.teal} strokeWidth="2" strokeOpacity="0.55" markerEnd="url(#bkArrow)">
                <animate attributeName="stroke-opacity" values="0.35;0.75;0.35" dur="2.8s" repeatCount="indefinite" />
              </path>
              <circle cx={p.midX} cy={p.midY} r="11" fill="#fff" stroke={C.teal} strokeWidth="1.5" />
              <text x={p.midX} y={p.midY + 4} textAnchor="middle" fontSize="11" fontWeight="800" fill={C.tealDeep} fontFamily="Vazirmatn, Tahoma, sans-serif">{fa(e.key)}</text>
            </g>
          );
        })}
        {layout.nodes.map((n) => {
          const active = sel && sel.id === n.id && sel.kind === n.kind;
          const fill = n.kind === 'ivr' ? (n.root ? C.navy : C.blue) : C.tealDeep;
          const soft = n.kind === 'ivr' ? C.blueSoft : C.tealSoft;
          return (
            <g key={n.kind + n.id} onClick={() => onSelect?.({ kind: n.kind, id: n.id })} style={{ cursor: 'pointer' }}>
              <rect x={n.x} y={n.y} width="160" height="64" rx="14" fill={active ? soft : '#fff'} stroke={active ? fill : C.line} strokeWidth={active ? 2 : 1} filter="drop-shadow(0 8px 16px rgba(11,37,69,.08))" />
              <rect x={n.x} y={n.y} width="6" height="64" rx="3" fill={fill} />
              <text x={n.x + 150} y={n.y + 22} textAnchor="end" fontSize="12" fontWeight="800" fill={C.navy} fontFamily="'Noto Kufi Arabic', Vazirmatn, sans-serif">{n.name}</text>
              <text x={n.x + 150} y={n.y + 42} textAnchor="end" fontSize="10" fill={C.mute} fontFamily="Vazirmatn, Tahoma, sans-serif">
                {n.kind === 'ivr' ? (n.root ? 'IVR ورودی' : 'IVR نام‌دار') : (n.meta || 'پزشک')}
              </text>
              {n.root ? <circle cx={n.x + 18} cy={n.y + 14} r="4" fill="#F2B134"><animate attributeName="r" values="3;5;3" dur="1.6s" repeatCount="indefinite" /></circle> : null}
            </g>
          );
        })}
        {!layout.nodes.length ? (
          <text x="320" y="110" textAnchor="middle" fontSize="13" fill={C.mute} fontFamily="Vazirmatn, Tahoma, sans-serif">هنوز بخش، پزشک یا IVR نوبت‌دهی تعریف نشده است</text>
        ) : null}
      </svg>
    </div>
  );
}

/**
 * Per-tenant doctors / sections / named booking IVRs + RTL connection graph.
 * Persist via onChange → parent booking form (tenantConfig.booking).
 */
export default function BookingDoctorGraph({ value, onChange, onTestDoctor }) {
  const sections = value?.sections || [];
  const doctors = value?.doctors || [];
  const ivrs = value?.bookingIvrs || [];
  const rootIvrId = value?.rootIvrId || '';
  const [sel, setSel] = useState(null);
  const [tab, setTab] = useState('graph');

  const patch = (p) => onChange?.({ sections, doctors, bookingIvrs: ivrs, rootIvrId, ...p });

  const addSection = () => {
    const id = nid('sec_');
    patch({ sections: [...sections, { id, label: 'بخش جدید', apiId: String(sections.length + 1) }] });
    setSel({ kind: 'sec', id });
    setTab('sections');
  };
  const addDoctor = () => {
    if (!sections.length) { addSection(); return; }
    const id = nid('doc_');
    patch({
      doctors: [...doctors, { id, name: 'دکتر جدید', sectionId: sections[0].id, officeId: '1', doctorId: String(doctors.length + 1) }],
    });
    setSel({ kind: 'doc', id });
    setTab('doctors');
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
    { id: 'graph', label: 'نمای اتصال' },
    { id: 'sections', label: `بخش‌ها (${fa(sections.length)})` },
    { id: 'doctors', label: `پزشکان (${fa(doctors.length)})` },
    { id: 'ivrs', label: `IVRها (${fa(ivrs.length)})` },
  ];

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }} dir="rtl">
      <Card
        title="پزشکان، بخش‌ها و گراف IVR نوبت‌دهی"
        sub="پیکربندی فقط برای همین مستأجر ذخیره می‌شود. در تماس، از IVR ورودی تا گره پزشک می‌رود و سه شناسه (بخش / مطب / پزشک) همان گره به API نوبت فرستاده می‌شود."
        right={(
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button type="button" onClick={addSection} style={{ background: '#fff', border: `1px solid ${C.line}`, color: C.mute, padding: '8px 12px', borderRadius: 10, fontSize: 12, fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit' }}>＋ بخش</button>
            <button type="button" onClick={addDoctor} style={{ background: '#fff', border: `1px solid ${C.line}`, color: C.mute, padding: '8px 12px', borderRadius: 10, fontSize: 12, fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit' }}>＋ پزشک</button>
            <button type="button" onClick={addIvr} style={{ background: C.tealSoft, border: '1px solid #C7E6E3', color: C.tealDeep, padding: '8px 12px', borderRadius: 10, fontSize: 12, fontWeight: 800, cursor: 'pointer', fontFamily: 'inherit' }}>＋ IVR نام‌دار</button>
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
            doctors={doctors}
            ivrs={ivrs}
            rootIvrId={rootIvrId}
            sel={sel}
            onSelect={(x) => { setSel(x); setTab(x.kind === 'doc' ? 'doctors' : 'ivrs'); }}
          />
        ) : null}

        {tab === 'sections' ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {!sections.length ? <div style={{ fontSize: 12, color: C.mute }}>هنوز بخشی نیست. مثال: برچسب «جراحی»، شناسه API بخش = ۱</div> : null}
            {sections.map((s) => (
              <div key={s.id} style={{ display: 'grid', gridTemplateColumns: '1.4fr 1fr auto', gap: 10, alignItems: 'end', border: `1px solid ${C.line}`, borderRadius: 14, padding: 12, background: sel?.id === s.id ? C.soft : '#fff' }}>
                <label style={labelSt}>برچسب بخش
                  <input style={field} value={s.label} onChange={(e) => updSec(s.id, { label: e.target.value })} placeholder="جراحی" />
                </label>
                <label style={labelSt}>شناسه بخش برای API (kind)
                  <input style={{ ...field, direction: 'ltr', textAlign: 'left' }} value={s.apiId} onChange={(e) => updSec(s.id, { apiId: e.target.value })} placeholder="1" />
                </label>
                <button type="button" onClick={() => delSec(s.id)} style={{ background: '#fdeceb', border: '1px solid #f5c2bd', color: C.danger, padding: '9px 12px', borderRadius: 10, fontSize: 12, fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit' }}>حذف</button>
              </div>
            ))}
          </div>
        ) : null}

        {tab === 'doctors' ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {!doctors.length ? <div style={{ fontSize: 12, color: C.mute }}>مثال: دکتر زمانی — بخش ۱، مطب ۲، پزشک ۶</div> : null}
            {doctors.map((d) => (
              <div key={d.id} style={{ display: 'flex', flexDirection: 'column', gap: 10, border: `1px solid ${C.line}`, borderRadius: 14, padding: 12, background: sel?.id === d.id ? C.tealSoft : '#fff' }}>
                <div style={{ display: 'grid', gridTemplateColumns: '1.4fr 1.2fr', gap: 10 }}>
                  <label style={labelSt}>نام نمایشی
                    <input style={field} value={d.name} onChange={(e) => updDoc(d.id, { name: e.target.value })} placeholder="دکتر زمانی" />
                  </label>
                  <label style={labelSt}>بخش
                    <select style={field} value={d.sectionId} onChange={(e) => updDoc(d.id, { sectionId: e.target.value })}>
                      {sections.map((s) => <option key={s.id} value={s.id}>{s.label} (api {s.apiId})</option>)}
                    </select>
                  </label>
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr auto auto', gap: 10, alignItems: 'end' }}>
                  <label style={labelSt}>مطب id
                    <input style={{ ...field, direction: 'ltr', textAlign: 'left' }} value={d.officeId} onChange={(e) => updDoc(d.id, { officeId: e.target.value })} placeholder="2" />
                  </label>
                  <label style={labelSt}>شماره پزشک (doctor_id)
                    <input style={{ ...field, direction: 'ltr', textAlign: 'left' }} value={d.doctorId} onChange={(e) => updDoc(d.id, { doctorId: e.target.value })} placeholder="6" />
                  </label>
                  <button type="button" onClick={() => onTestDoctor?.(d.id)} style={{ background: '#fff', border: `1px solid ${C.line}`, color: C.blue, padding: '9px 12px', borderRadius: 10, fontSize: 12, fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit' }}>تست API</button>
                  <button type="button" onClick={() => delDoc(d.id)} style={{ background: '#fdeceb', border: '1px solid #f5c2bd', color: C.danger, padding: '9px 12px', borderRadius: 10, fontSize: 12, fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit' }}>حذف</button>
                </div>
              </div>
            ))}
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
                  <button type="button" onClick={() => delIvr(iv.id)} style={{ background: '#fdeceb', border: '1px solid #f5c2bd', color: C.danger, padding: '9px 12px', borderRadius: 10, fontSize: 12, fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit' }}>حذف</button>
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
                    <button type="button" onClick={() => updIvr(iv.id, { opts: (iv.opts || []).filter((_, i) => i !== idx) })} style={{ background: '#fff', border: `1px solid ${C.line}`, color: C.mute, padding: '9px 10px', borderRadius: 10, fontSize: 12, cursor: 'pointer', fontFamily: 'inherit' }}>×</button>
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
