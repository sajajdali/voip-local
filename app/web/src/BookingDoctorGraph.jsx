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

/** Polished RTL graph: IVRs on the right → doctors on the left. */
function GraphCanvas({ sections, offices, doctors, ivrs, rootIvrId, sel, onSelect }) {
  const layout = useMemo(() => {
    const W = 860;
    const NODE_W_IVR = 210;
    const NODE_W_DOC = 230;
    const NODE_H = 92;
    const GAP_Y = 28;
    const TOP = 56;
    const xIvr = W - 40 - NODE_W_IVR; // right column
    const xDoc = 40; // left column

    const ivrNodes = (ivrs || []).map((ivr, i) => ({
      id: ivr.id,
      kind: 'ivr',
      name: ivr.name,
      root: ivr.id === rootIvrId,
      opts: ivr.opts || [],
      x: xIvr,
      y: TOP + i * (NODE_H + GAP_Y),
      w: NODE_W_IVR,
      h: NODE_H,
    }));

    const docNodes = (doctors || []).map((d, i) => {
      const sec = (sections || []).find((s) => s.id === d.sectionId);
      const off = (offices || []).find((o) => o.id === d.officeId);
      return {
        id: d.id,
        kind: 'doc',
        name: d.name,
        sectionLabel: sec?.label || '—',
        officeLabel: off?.label || '—',
        doctorId: d.doctorId,
        x: xDoc,
        y: TOP + i * (NODE_H + GAP_Y),
        w: NODE_W_DOC,
        h: NODE_H,
      };
    });

    const byId = Object.fromEntries([...ivrNodes, ...docNodes].map((n) => [n.id, n]));
    const edges = [];
    for (const ivr of ivrs || []) {
      for (const o of ivr.opts || []) {
        const m = /^(ivr|doc):([A-Za-z0-9_-]+)$/.exec(o.dest || '');
        if (!m || !byId[m[2]]) continue;
        edges.push({ from: ivr.id, to: m[2], key: o.k, label: o.label || o.k, toKind: m[1] });
      }
    }

    const height = Math.max(300, TOP + Math.max(ivrNodes.length, docNodes.length, 1) * (NODE_H + GAP_Y) + 24);
    return { nodes: [...ivrNodes, ...docNodes], edges, byId, width: W, height, NODE_H };
  }, [sections, offices, doctors, ivrs, rootIvrId]);

  const edgePath = (e) => {
    const a = layout.byId[e.from];
    const b = layout.byId[e.to];
    if (!a || !b) return null;
    // Exit left side of IVR (RTL flow toward doctors / other IVRs)
    const x1 = a.x;
    const y1 = a.y + a.h / 2;
    const x2 = b.kind === 'ivr' ? b.x + b.w : b.x + b.w;
    const y2 = b.y + b.h / 2;
    const dx = Math.max(48, Math.abs(x1 - x2) * 0.42);
    return {
      d: `M ${x1} ${y1} C ${x1 - dx} ${y1}, ${x2 + dx} ${y2}, ${x2} ${y2}`,
      mx: (x1 + x2) / 2,
      my: (y1 + y2) / 2,
      e,
    };
  };

  const empty = !layout.nodes.length;

  return (
    <div style={{ position: 'relative', overflow: 'auto', borderRadius: 18, border: `1px solid ${C.line}`, background: `linear-gradient(165deg, #FBFCFF 0%, ${C.blueSoft} 42%, ${C.tealSoft} 100%)`, minHeight: 300 }} dir="rtl">
      <div style={{ position: 'absolute', top: 12, right: 16, left: 16, display: 'flex', justifyContent: 'space-between', pointerEvents: 'none', zIndex: 2 }}>
        <div style={{ fontSize: 11, fontWeight: 800, color: C.tealDeep, background: 'rgba(255,255,255,.88)', border: `1px solid #C7E6E3`, padding: '4px 10px', borderRadius: 999 }}>پزشکان</div>
        <div style={{ fontSize: 11, fontWeight: 800, color: C.blue, background: 'rgba(255,255,255,.88)', border: `1px solid #C9D8EF`, padding: '4px 10px', borderRadius: 999 }}>منوهای IVR</div>
      </div>
      <svg width={layout.width} height={layout.height} viewBox={`0 0 ${layout.width} ${layout.height}`} style={{ display: 'block', minWidth: layout.width }}>
        <defs>
          <marker id="bkArr" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto">
            <path d="M 0 0 L 10 5 L 0 10 z" fill={C.teal} />
          </marker>
          <filter id="bkShadow" x="-20%" y="-20%" width="140%" height="140%">
            <feDropShadow dx="0" dy="6" stdDeviation="8" floodColor="rgba(11,37,69,.12)" />
          </filter>
          <linearGradient id="bkRail" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0%" stopColor={C.teal} stopOpacity="0.15" />
            <stop offset="100%" stopColor={C.blue} stopOpacity="0.15" />
          </linearGradient>
        </defs>

        {/* soft center rail */}
        <rect x="300" y="40" width="260" height={layout.height - 64} rx="24" fill="url(#bkRail)" />

        {layout.edges.map((e, i) => {
          const p = edgePath(e);
          if (!p) return null;
          return (
            <g key={`e${i}`}>
              <path d={p.d} fill="none" stroke="#9FCFCC" strokeWidth="3" strokeLinecap="round" opacity="0.55" />
              <path d={p.d} fill="none" stroke={C.teal} strokeWidth="1.75" strokeLinecap="round" markerEnd="url(#bkArr)" />
              <rect x={p.mx - 16} y={p.my - 12} width="32" height="24" rx="12" fill="#fff" stroke={C.teal} strokeWidth="1.5" />
              <text x={p.mx} y={p.my + 4} textAnchor="middle" fontSize="12" fontWeight="800" fill={C.tealDeep} fontFamily="Vazirmatn, Tahoma, sans-serif">{fa(e.key)}</text>
            </g>
          );
        })}

        {layout.nodes.map((n) => {
          const active = sel && sel.id === n.id && sel.kind === n.kind;
          const isIvr = n.kind === 'ivr';
          const accent = isIvr ? (n.root ? C.navy : C.blue) : C.tealDeep;
          const fill = active ? (isIvr ? C.blueSoft : C.tealSoft) : '#fff';
          return (
            <g key={n.kind + n.id} onClick={() => onSelect?.({ kind: n.kind, id: n.id })} style={{ cursor: 'pointer' }}>
              <rect x={n.x} y={n.y} width={n.w} height={n.h} rx="16" fill={fill} stroke={active ? accent : C.line} strokeWidth={active ? 2 : 1} filter="url(#bkShadow)" />
              <rect x={n.x} y={n.y + 12} width="5" height={n.h - 24} rx="3" fill={accent} />
              {n.root ? (
                <g>
                  <rect x={n.x + n.w - 64} y={n.y + 10} width="50" height="20" rx="10" fill={C.sand} stroke="#E8D7A8" />
                  <text x={n.x + n.w - 39} y={n.y + 24} textAnchor="middle" fontSize="10" fontWeight="800" fill={C.gold} fontFamily="Vazirmatn, Tahoma, sans-serif">ورودی</text>
                </g>
              ) : null}
              <text x={n.x + n.w - 16} y={n.y + 32} textAnchor="end" fontSize="14" fontWeight="800" fill={C.navy} fontFamily="'Noto Kufi Arabic', Vazirmatn, sans-serif">
                {n.name}
              </text>
              {isIvr ? (
                <text x={n.x + n.w - 16} y={n.y + 56} textAnchor="end" fontSize="11" fill={C.mute} fontFamily="Vazirmatn, Tahoma, sans-serif">
                  {fa((n.opts || []).length)} کلید · {n.root ? 'شروع تماس' : 'زیرمنو'}
                </text>
              ) : (
                <>
                  <text x={n.x + n.w - 16} y={n.y + 54} textAnchor="end" fontSize="11" fill={C.mute} fontFamily="Vazirmatn, Tahoma, sans-serif">
                    {n.sectionLabel} · {n.officeLabel}
                  </text>
                  <text x={n.x + n.w - 16} y={n.y + 74} textAnchor="end" fontSize="11" fontWeight="700" fill={C.tealDeep} fontFamily="Vazirmatn, Tahoma, sans-serif">
                    پزشک {fa(n.doctorId)}
                  </text>
                </>
              )}
              {isIvr && (n.opts || []).length ? (
                <text x={n.x + 18} y={n.y + 74} textAnchor="start" fontSize="10" fill={C.faint} fontFamily="Vazirmatn, Tahoma, sans-serif" direction="ltr">
                  {(n.opts || []).slice(0, 4).map((o) => fa(o.k)).join(' · ')}
                </text>
              ) : null}
            </g>
          );
        })}

        {empty ? (
          <text x={layout.width / 2} y={layout.height / 2} textAnchor="middle" fontSize="14" fill={C.mute} fontFamily="Vazirmatn, Tahoma, sans-serif">
            بخش، مطب، پزشک و IVR را اضافه کنید تا نقشه اتصال ساخته شود
          </text>
        ) : null}
      </svg>
      {!empty ? (
        <div style={{ position: 'absolute', bottom: 10, left: 16, right: 16, display: 'flex', justifyContent: 'center', pointerEvents: 'none' }}>
          <div style={{ fontSize: 11, color: C.mute, background: 'rgba(255,255,255,.9)', border: `1px solid ${C.line}`, padding: '5px 12px', borderRadius: 999 }}>
            جریان تماس از راست (IVR) به چپ (پزشک) — عدد روی خط همان کلید تلفن است
          </div>
        </div>
      ) : null}
    </div>
  );
}

/**
 * Per-tenant doctors / sections / offices / named booking IVRs + RTL connection graph.
 */
export default function BookingDoctorGraph({ value, onChange, onTestDoctor }) {
  const sections = value?.sections || [];
  const offices = value?.offices || [];
  const doctors = value?.doctors || [];
  const ivrs = value?.bookingIvrs || [];
  const rootIvrId = value?.rootIvrId || '';
  const [sel, setSel] = useState(null);
  const [tab, setTab] = useState('graph');

  const patch = (p) => onChange?.({ sections, offices, doctors, bookingIvrs: ivrs, rootIvrId, ...p });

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
  const addDoctor = () => {
    if (!sections.length) { addSection(); return; }
    if (!offices.length) { addOffice(); return; }
    const id = nid('doc_');
    patch({
      doctors: [...doctors, { id, name: 'دکتر جدید', sectionId: sections[0].id, officeId: offices[0].id, doctorId: String(doctors.length + 1) }],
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
  const updOff = (id, o) => patch({ offices: offices.map((x) => (x.id === id ? { ...x, ...o } : x)) });
  const delOff = (id) => patch({
    offices: offices.filter((x) => x.id !== id),
    doctors: doctors.filter((d) => d.officeId !== id),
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
    { id: 'offices', label: `مطب‌ها (${fa(offices.length)})` },
    { id: 'doctors', label: `پزشکان (${fa(doctors.length)})` },
    { id: 'ivrs', label: `IVRها (${fa(ivrs.length)})` },
  ];

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }} dir="rtl">
      <Card
        title="پزشکان، بخش‌ها، مطب‌ها و گراف IVR نوبت‌دهی"
        sub="پیکربندی فقط برای همین مستأجر ذخیره می‌شود. بخش و مطب را مثل کاتالوگ تعریف کنید؛ پزشک به آن‌ها وصل می‌شود و در تماس سه شناسه API از همان گره خوانده می‌شود."
        right={(
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button type="button" onClick={addSection} style={btnGhost}>＋ بخش</button>
            <button type="button" onClick={addOffice} style={btnGhost}>＋ مطب</button>
            <button type="button" onClick={addDoctor} style={btnGhost}>＋ پزشک</button>
            <button type="button" onClick={addIvr} style={btnTeal}>＋ IVR نام‌دار</button>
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
            doctors={doctors}
            ivrs={ivrs}
            rootIvrId={rootIvrId}
            sel={sel}
            onSelect={(x) => { setSel(x); setTab(x.kind === 'doc' ? 'doctors' : 'ivrs'); }}
          />
        ) : null}

        {tab === 'sections' ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {!sections.length ? <div style={{ fontSize: 12, color: C.mute }}>مثال: برچسب «جراحی»، کد API بخش = ۱</div> : null}
            {sections.map((s) => (
              <div key={s.id} style={{ display: 'grid', gridTemplateColumns: '1.4fr 1fr auto', gap: 10, alignItems: 'end', border: `1px solid ${C.line}`, borderRadius: 14, padding: 12, background: sel?.id === s.id ? C.soft : '#fff' }}>
                <label style={labelSt}>برچسب بخش
                  <input style={field} value={s.label} onChange={(e) => updSec(s.id, { label: e.target.value })} placeholder="جراحی" />
                </label>
                <label style={labelSt}>کد بخش برای API (kind)
                  <input style={{ ...field, direction: 'ltr', textAlign: 'left' }} value={s.apiId} onChange={(e) => updSec(s.id, { apiId: e.target.value })} placeholder="1" />
                </label>
                <button type="button" onClick={() => delSec(s.id)} style={btnDanger}>حذف</button>
              </div>
            ))}
          </div>
        ) : null}

        {tab === 'offices' ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {!offices.length ? <div style={{ fontSize: 12, color: C.mute }}>مثال: برچسب «مطب اصلی»، کد API مطب = ۱</div> : null}
            {offices.map((o) => (
              <div key={o.id} style={{ display: 'grid', gridTemplateColumns: '1.4fr 1fr auto', gap: 10, alignItems: 'end', border: `1px solid ${C.line}`, borderRadius: 14, padding: 12, background: sel?.id === o.id ? C.tealSoft : '#fff' }}>
                <label style={labelSt}>برچسب مطب
                  <input style={field} value={o.label} onChange={(e) => updOff(o.id, { label: e.target.value })} placeholder="مطب اصلی" />
                </label>
                <label style={labelSt}>کد مطب برای API (place_id)
                  <input style={{ ...field, direction: 'ltr', textAlign: 'left' }} value={o.apiId} onChange={(e) => updOff(o.id, { apiId: e.target.value })} placeholder="1" />
                </label>
                <button type="button" onClick={() => delOff(o.id)} style={btnDanger}>حذف</button>
              </div>
            ))}
          </div>
        ) : null}

        {tab === 'doctors' ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {!doctors.length ? <div style={{ fontSize: 12, color: C.mute }}>مثال: دکتر زمانی — بخش جراحی، مطب اصلی، شماره پزشک ۶</div> : null}
            {doctors.map((d) => (
              <div key={d.id} style={{ display: 'flex', flexDirection: 'column', gap: 10, border: `1px solid ${C.line}`, borderRadius: 14, padding: 12, background: sel?.id === d.id ? C.tealSoft : '#fff' }}>
                <div style={{ display: 'grid', gridTemplateColumns: '1.3fr 1fr 1fr', gap: 10 }}>
                  <label style={labelSt}>نام نمایشی
                    <input style={field} value={d.name} onChange={(e) => updDoc(d.id, { name: e.target.value })} placeholder="دکتر زمانی" />
                  </label>
                  <label style={labelSt}>بخش
                    <select style={field} value={d.sectionId} onChange={(e) => updDoc(d.id, { sectionId: e.target.value })}>
                      {sections.map((s) => <option key={s.id} value={s.id}>{s.label} (کد {s.apiId})</option>)}
                    </select>
                  </label>
                  <label style={labelSt}>مطب
                    <select style={field} value={d.officeId} onChange={(e) => updDoc(d.id, { officeId: e.target.value })}>
                      {offices.map((o) => <option key={o.id} value={o.id}>{o.label} (کد {o.apiId})</option>)}
                    </select>
                  </label>
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr auto auto', gap: 10, alignItems: 'end' }}>
                  <label style={labelSt}>شماره پزشک (doctor_id)
                    <input style={{ ...field, direction: 'ltr', textAlign: 'left' }} value={d.doctorId} onChange={(e) => updDoc(d.id, { doctorId: e.target.value })} placeholder="6" />
                  </label>
                  <button type="button" onClick={() => onTestDoctor?.(d.id)} style={{ ...btnGhost, color: C.blue }}>تست API</button>
                  <button type="button" onClick={() => delDoc(d.id)} style={btnDanger}>حذف</button>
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
