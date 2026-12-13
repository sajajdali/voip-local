import React, { useEffect, useMemo, useState } from 'react';
import { api } from './api.js';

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
const word = (v) => String(v ?? '').trim().replace(/[^A-Za-z0-9_-]/g, '');
const labelOf = (v) => String(v ?? '').trim();

/** Same completeness rule as API bookingTripleStatus / clean* catalogs. */
export function catalogItemComplete(item) {
  return !!word(item?.apiId) && !!labelOf(item?.label);
}

export function listReadyBookingTriples({ sections = [], offices = [], physicians = [], doctors = [] }, opts = {}) {
  const readyOnly = opts.readyOnly !== false;
  const phyF = word(opts.physicianId);
  const secF = word(opts.sectionId);
  const offF = word(opts.officeId);
  const maxExtra = Math.max(0, Math.min(500, opts.maxExtra ?? 200));
  const seen = new Set();
  const out = [];

  const status = (physicianId, sectionId, officeId, dest) => {
    const phy = physicians.find((x) => x.id === physicianId);
    const sec = sections.find((x) => x.id === sectionId);
    const off = offices.find((x) => x.id === officeId);
    const reasons = [];
    if (!phy) reasons.push('پزشک در کاتالوگ نیست');
    else if (!word(phy.apiId)) reasons.push('کد API پزشک خالی است');
    else if (!labelOf(phy.label)) reasons.push('برچسب پزشک خالی است');
    if (!sec) reasons.push('بخش در کاتالوگ نیست');
    else if (!word(sec.apiId)) reasons.push('کد API بخش خالی است');
    else if (!labelOf(sec.label)) reasons.push('برچسب بخش خالی است');
    if (!off) reasons.push('مطب در کاتالوگ نیست');
    else if (!word(off.apiId)) reasons.push('کد API مطب خالی است');
    else if (!labelOf(off.label)) reasons.push('برچسب مطب خالی است');
    const apiDoctorId = word(phy?.apiId);
    const apiPlaceId = word(off?.apiId);
    const apiKind = word(sec?.apiId);
    const ready = reasons.length === 0 && !!apiDoctorId && !!apiPlaceId && !!apiKind;
    const physicianLabel = labelOf(phy?.label) || '—';
    const sectionLabel = labelOf(sec?.label) || '—';
    const officeLabel = labelOf(off?.label) || '—';
    const destId = word(dest?.id) || '';
    const destName = labelOf(dest?.name) || '';
    return {
      key: [physicianId, sectionId, officeId].join('|'),
      physicianId, sectionId, officeId,
      physicianLabel, sectionLabel, officeLabel,
      apiDoctorId, apiPlaceId, apiKind,
      ready, reasons, destId, destName,
      inPhoneBooking: !!destId,
      title: destName || (`دکتر ${physicianLabel} · بخش ${sectionLabel} · مطب ${officeLabel}`),
    };
  };

  for (const d of doctors) {
    const row = status(d.doctorId, d.sectionId, d.officeId, d);
    if (phyF && row.physicianId !== phyF) continue;
    if (secF && row.sectionId !== secF) continue;
    if (offF && row.officeId !== offF) continue;
    if (readyOnly && !row.ready) continue;
    seen.add(row.key);
    out.push(row);
  }

  const phys = physicians.filter((p) => !phyF || p.id === phyF);
  const secs = sections.filter((x) => !secF || x.id === secF);
  const offs = offices.filter((x) => !offF || x.id === offF);
  let extra = 0;
  for (const phy of phys) {
    for (const sec of secs) {
      for (const off of offs) {
        const key = [phy.id, sec.id, off.id].join('|');
        if (seen.has(key)) continue;
        const row = status(phy.id, sec.id, off.id, null);
        if (readyOnly && !row.ready) continue;
        if (!row.ready && !(phyF || secF || offF)) continue;
        if (extra >= maxExtra) return out;
        seen.add(key);
        out.push(row);
        extra += 1;
      }
    }
  }
  return out;
}

/** Opt-in groups for آماده/مقاصد lists. Empty groupBy → one flat bucket (default UI). */
export function groupCatalogRows(rows, groupBy, keyOf, labelOfRow) {
  const list = Array.isArray(rows) ? rows : [];
  if (!groupBy) return [{ key: 'flat', label: '', rows: list }];
  const map = new Map();
  for (const r of list) {
    const key = String(keyOf(r) || '_none');
    if (!map.has(key)) map.set(key, { key, label: labelOf(labelOfRow(r)) || '—', rows: [] });
    map.get(key).rows.push(r);
  }
  return [...map.values()].sort((a, b) => String(a.label).localeCompare(String(b.label), 'fa'));
}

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
const btnPrimary = { background: C.navy, border: 'none', color: '#9FE3DD', padding: '10px 16px', borderRadius: 12, fontSize: 13, fontWeight: 800, cursor: 'pointer', fontFamily: 'inherit' };

const IMPORT_META = {
  sections: { title: 'درج تمام بخش‌ها', noun: 'بخش', path: 'sections', prefix: 'sec_', formKey: 'sections' },
  offices: { title: 'درج تمام مطب‌ها', noun: 'مطب', path: 'offices', prefix: 'off_', formKey: 'offices' },
  physicians: { title: 'درج تمام پزشکان', noun: 'پزشک', path: 'physicians', prefix: 'phy_', formKey: 'physicians' },
};

/** Merge remote rows into a local catalog; skip apiId duplicates. Exported for tests. */
export function mergeCatalogImportLocal(existing, selected, prefix) {
  const used = new Set((existing || []).map((x) => word(x.apiId)).filter(Boolean));
  const next = [...(existing || [])];
  let added = 0;
  let skipped = 0;
  for (const item of selected || []) {
    const apiId = word(item?.apiId);
    if (!apiId) { skipped += 1; continue; }
    if (used.has(apiId)) { skipped += 1; continue; }
    if (next.length >= 100) { skipped += 1; continue; }
    used.add(apiId);
    next.push({ id: nid(prefix), label: labelOf(item?.label) || apiId, apiId });
    added += 1;
  }
  return { next, added, skipped };
}

function CatalogImportModal({ kind, existing, onClose, onConfirm }) {
  const meta = IMPORT_META[kind];
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  const [items, setItems] = useState([]);
  const [checked, setChecked] = useState(() => new Set());
  const [q, setQ] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let alive = true;
    (async () => {
      setBusy(true);
      setError('');
      try {
        const r = await api('/booking/catalog/remote/' + meta.path);
        if (!alive) return;
        if (!r?.ok) {
          setError(r?.error || 'دریافت فهرست از سامانه نوبت ناموفق بود');
          setItems([]);
          setChecked(new Set());
        } else {
          const list = Array.isArray(r.items) ? r.items : [];
          const have = new Set((existing || []).map((x) => word(x.apiId)).filter(Boolean));
          const normalized = list.map((it) => ({
            apiId: word(it.apiId),
            label: labelOf(it.label) || word(it.apiId),
            exists: !!it.exists || have.has(word(it.apiId)),
          })).filter((it) => it.apiId);
          setItems(normalized);
          // All pre-checked, including duplicates (duplicates are skipped on confirm).
          setChecked(new Set(normalized.map((it) => it.apiId)));
        }
      } catch (e) {
        if (!alive) return;
        setError(e?.message || String(e));
        setItems([]);
        setChecked(new Set());
      } finally {
        if (alive) setBusy(false);
      }
    })();
    return () => { alive = false; };
  }, [kind, meta.path]); // eslint-disable-line react-hooks/exhaustive-deps -- refresh when kind opens

  const filtered = useMemo(() => {
    const needle = q.trim().toLowerCase();
    if (!needle) return items;
    return items.filter((it) =>
      String(it.label || '').toLowerCase().includes(needle)
      || String(it.apiId || '').toLowerCase().includes(needle)
      || fa(it.apiId).includes(needle),
    );
  }, [items, q]);

  const selectedNew = useMemo(() => {
    const have = new Set((existing || []).map((x) => word(x.apiId)).filter(Boolean));
    return items.filter((it) => checked.has(it.apiId) && !have.has(it.apiId));
  }, [items, checked, existing]);

  const dupCount = useMemo(() => {
    const have = new Set((existing || []).map((x) => word(x.apiId)).filter(Boolean));
    return items.filter((it) => checked.has(it.apiId) && (it.exists || have.has(it.apiId))).length;
  }, [items, checked, existing]);

  const toggle = (apiId) => {
    setChecked((prev) => {
      const n = new Set(prev);
      if (n.has(apiId)) n.delete(apiId);
      else n.add(apiId);
      return n;
    });
  };

  const setAllFiltered = (on) => {
    setChecked((prev) => {
      const n = new Set(prev);
      for (const it of filtered) {
        if (on) n.add(it.apiId);
        else n.delete(it.apiId);
      }
      return n;
    });
  };

  const confirm = () => {
    setSaving(true);
    try {
      const picked = items.filter((it) => checked.has(it.apiId));
      onConfirm?.(picked);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      style={{ position: 'fixed', inset: 0, background: 'rgba(11,37,69,.55)', zIndex: 70, display: 'grid', placeItems: 'center', padding: 20 }}
      onClick={onClose}
    >
      <div
        dir="rtl"
        onClick={(e) => e.stopPropagation()}
        style={{
          width: 'min(640px, 100%)',
          maxHeight: 'min(840px, calc(100vh - 40px))',
          background: '#fff',
          borderRadius: 20,
          boxShadow: '0 30px 70px rgba(11,37,69,.35)',
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
        }}
      >
        <div style={{ padding: '18px 20px 12px', borderBottom: `1px solid ${C.line}`, display: 'flex', flexDirection: 'column', gap: 8 }}>
          <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12 }}>
            <div>
              <div style={{ fontSize: 16, fontWeight: 800, color: C.navy }}>{meta.title}</div>
              <div style={{ fontSize: 12, color: C.mute, lineHeight: 1.8, marginTop: 4 }}>
                فهرست از اتصال نرم‌افزار نوبت (آدرس پایهٔ همین مستأجر). موارد تکراری با همان کد API درج نمی‌شوند.
              </div>
            </div>
            <button type="button" onClick={onClose} style={{ ...btnGhost, padding: '6px 10px' }} aria-label="بستن">✕</button>
          </div>
          <input
            style={{ ...field, background: C.soft }}
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder={`جستجو در ${meta.noun}‌ها (نام یا کد)…`}
            disabled={busy}
          />
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center', fontSize: 12, color: C.mute }}>
            <button type="button" onClick={() => setAllFiltered(true)} style={btnGhost} disabled={busy || !filtered.length}>انتخاب همهٔ فیلتر</button>
            <button type="button" onClick={() => setAllFiltered(false)} style={btnGhost} disabled={busy || !filtered.length}>لغو همهٔ فیلتر</button>
            <span style={{ marginInlineStart: 'auto' }}>
              {busy ? 'در حال دریافت…' : `${fa(filtered.length)} از ${fa(items.length)} · انتخاب جدید: ${fa(selectedNew.length)}${dupCount ? ` · تکراری: ${fa(dupCount)}` : ''}`}
            </span>
          </div>
        </div>

        <div style={{ flex: 1, overflow: 'auto', padding: '8px 12px', background: C.soft }}>
          {busy ? (
            <div style={{ padding: 28, textAlign: 'center', color: C.mute, fontSize: 13 }}>در حال دریافت فهرست از سامانه نوبت…</div>
          ) : error ? (
            <div style={{ margin: 8, padding: '14px 16px', borderRadius: 14, background: '#fdeceb', border: '1px solid #f5c2bd', color: C.danger, fontSize: 13, lineHeight: 1.8 }}>
              {error}
            </div>
          ) : !filtered.length ? (
            <div style={{ padding: 28, textAlign: 'center', color: C.mute, fontSize: 13 }}>
              {items.length ? 'با این جستجو موردی پیدا نشد.' : `هیچ ${meta.noun}ی از سامانه برنگشت.`}
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              {filtered.map((it) => {
                const on = checked.has(it.apiId);
                return (
                  <label
                    key={it.apiId}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 12,
                      padding: '10px 12px',
                      borderRadius: 12,
                      background: on ? '#fff' : '#F3F5F8',
                      border: `1px solid ${on ? '#C7E6E3' : C.line}`,
                      cursor: 'pointer',
                      opacity: it.exists ? 0.78 : 1,
                    }}
                  >
                    <input
                      type="checkbox"
                      checked={on}
                      onChange={() => toggle(it.apiId)}
                      style={{ width: 16, height: 16, accentColor: C.teal }}
                    />
                    <span style={{ flex: 1, minWidth: 0 }}>
                      <span style={{ display: 'block', fontSize: 13, fontWeight: 700, color: C.ink, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                        {it.label}
                      </span>
                      <span style={{ display: 'block', fontSize: 11, color: C.faint, direction: 'ltr', textAlign: 'right', marginTop: 2 }}>
                        apiId={it.apiId}
                      </span>
                    </span>
                    {it.exists ? (
                      <span style={{ fontSize: 10, fontWeight: 800, padding: '3px 8px', borderRadius: 999, background: C.sand, color: C.gold, whiteSpace: 'nowrap' }}>
                        در کاتالوگ هست
                      </span>
                    ) : null}
                  </label>
                );
              })}
            </div>
          )}
        </div>

        <div style={{ padding: '14px 20px', borderTop: `1px solid ${C.line}`, display: 'flex', flexWrap: 'wrap', gap: 10, justifyContent: 'flex-end', alignItems: 'center' }}>
          <span style={{ flex: 1, fontSize: 12, color: C.mute, lineHeight: 1.7 }}>
            {selectedNew.length
              ? `${fa(selectedNew.length)} ${meta.noun} جدید درج می‌شود.`
              : 'مورد جدیدی برای درج انتخاب نشده است.'}
          </span>
          <button type="button" onClick={onClose} style={btnGhost}>انصراف</button>
          <button
            type="button"
            onClick={confirm}
            disabled={busy || !!error || saving || !selectedNew.length}
            style={{
              ...btnPrimary,
              opacity: busy || !!error || saving || !selectedNew.length ? 0.45 : 1,
              cursor: busy || !!error || saving || !selectedNew.length ? 'not-allowed' : 'pointer',
            }}
          >
            {saving ? 'در حال درج…' : `تأیید درج (${fa(selectedNew.length)})`}
          </button>
        </div>
      </div>
    </div>
  );
}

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
                  <div key={idx} className="cc-bkg-ivr-key" style={{ borderTop: `1px solid ${C.line}`, padding: '16px 18px', background: idx % 2 ? C.soft : '#fff' }}>
                    <div className="cc-bkg-ivr-row" style={{ display: 'flex', gap: 14, alignItems: 'stretch' }}>
                      <div className="cc-bkg-ivr-digit" style={{
                        flex: '0 0 52px', width: 52, minHeight: 52, borderRadius: 16,
                        display: 'flex', alignItems: 'center', justifyContent: 'center',
                        background: C.tealSoft, border: `1.5px solid #B7DED9`, color: C.tealDeep,
                        fontWeight: 900, fontSize: 22, fontFamily: 'Vazirmatn, Tahoma, sans-serif',
                      }}>
                        {fa(o.k || '؟')}
                      </div>
                      <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 10, minWidth: 0 }}>
                        <div className="cc-bkg-ivr-fields" style={{ display: 'flex', gap: 10, alignItems: 'end', flexWrap: 'wrap' }}>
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

function ReadyTriplesPanel({ sections, offices, physicians, doctors, onAddToPhone, onOpenDest, onApplyDefaults }) {
  const [phyF, setPhyF] = useState('');
  const [secF, setSecF] = useState('');
  const [offF, setOffF] = useState('');
  const [readyOnly, setReadyOnly] = useState(true);
  const [groupBy, setGroupBy] = useState(''); // '' | section | physician | office — default flat

  const rows = useMemo(
    () => listReadyBookingTriples(
      { sections, offices, physicians, doctors },
      { readyOnly, physicianId: phyF, sectionId: secF, officeId: offF },
    ),
    [sections, offices, physicians, doctors, readyOnly, phyF, secF, offF],
  );

  const readyCount = useMemo(
    () => listReadyBookingTriples({ sections, offices, physicians, doctors }, { readyOnly: true }).filter((r) => r.ready).length,
    [sections, offices, physicians, doctors],
  );

  const groups = useMemo(() => groupCatalogRows(
    rows,
    groupBy,
    (r) => (groupBy === 'section' ? r.sectionId : groupBy === 'physician' ? r.physicianId : r.officeId),
    (r) => (groupBy === 'section' ? r.sectionLabel : groupBy === 'physician' ? r.physicianLabel : r.officeLabel),
  ), [rows, groupBy]);

  const sel = { border: `1px solid ${C.line}`, borderRadius: 10, padding: '9px 11px', fontSize: 13, outline: 'none', background: '#fff', color: C.ink, fontFamily: 'inherit', width: '100%' };

  const renderRow = (r) => (
    <div
      key={r.key}
      style={{
        display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap',
        border: `1px solid ${r.ready ? '#C7E6E3' : C.line}`,
        background: r.ready ? '#fff' : C.soft,
        borderRadius: 12, padding: '10px 12px',
      }}
    >
      <div style={{ flex: '1 1 240px', minWidth: 0 }}>
        <div style={{ fontSize: 13, fontWeight: 800, color: C.navy }}>{r.title}</div>
        <div style={{ fontSize: 11, color: C.mute, marginTop: 2, direction: 'ltr', textAlign: 'right' }}>
          d={fa(r.apiDoctorId || '—')} · o={fa(r.apiPlaceId || '—')} · s={fa(r.apiKind || '—')}
        </div>
      </div>
      <span style={{
        fontSize: 11, fontWeight: 800, padding: '3px 10px', borderRadius: 999, whiteSpace: 'nowrap',
        background: r.ready ? '#eaf4dc' : '#fdeceb',
        color: r.ready ? '#3d6a0c' : C.danger,
        border: `1px solid ${r.ready ? '#cfe3b0' : '#f5c2bd'}`,
      }}>
        {r.ready ? (r.inPhoneBooking ? 'آماده · در مقاصد' : 'آماده') : 'ناقص'}
      </span>
      {!r.ready && r.reasons.length ? (
        <span style={{ fontSize: 11, color: C.danger, flex: '1 1 160px' }}>{r.reasons.join(' · ')}</span>
      ) : null}
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        {r.ready && !r.inPhoneBooking ? (
          <button type="button" style={btnTeal} onClick={() => onAddToPhone?.(r)}>افزودن به مقاصد نوبت‌دهی</button>
        ) : null}
        {r.inPhoneBooking ? (
          <button type="button" style={btnGhost} onClick={() => onOpenDest?.(r.destId)}>رفتن به مقصد</button>
        ) : null}
        {r.ready ? (
          <button type="button" style={btnGhost} onClick={() => onApplyDefaults?.(r)} title="شناسه‌های پیش‌فرض اتصال به نرم‌افزار">اعمال روی شناسه‌های پیش‌فرض</button>
        ) : null}
      </div>
    </div>
  );

  return (
    <div id="bkg-ready-triples" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div style={{ fontSize: 12, color: C.mute, lineHeight: 1.8, background: C.tealSoft, border: '1px solid #C7E6E3', borderRadius: 12, padding: '10px 12px' }}>
        فقط ترکیب‌هایی که <b>پزشک + بخش + مطب</b> هر سه برچسب و کد API دارند «آماده»‌اند و می‌شود یک‌کلیک به مقاصد نوبت‌دهی تلفنی اضافه کرد — بدون تایپ دستی شناسه اشتباه.
        {' '}الان {fa(readyCount)} ترکیب آماده است.
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(140px,1fr))', gap: 10, alignItems: 'end' }}>
        <label style={labelSt}>پزشک
          <select style={sel} value={phyF} onChange={(e) => setPhyF(e.target.value)}>
            <option value="">همه پزشک‌ها</option>
            {physicians.map((p) => <option key={p.id} value={p.id}>{p.label || '—'}{catalogItemComplete(p) ? '' : ' (ناقص)'}</option>)}
          </select>
        </label>
        <label style={labelSt}>بخش
          <select style={sel} value={secF} onChange={(e) => setSecF(e.target.value)}>
            <option value="">همه بخش‌ها</option>
            {sections.map((s) => <option key={s.id} value={s.id}>{s.label || '—'}{catalogItemComplete(s) ? '' : ' (ناقص)'}</option>)}
          </select>
        </label>
        <label style={labelSt}>مطب
          <select style={sel} value={offF} onChange={(e) => setOffF(e.target.value)}>
            <option value="">همه مطب‌ها</option>
            {offices.map((o) => <option key={o.id} value={o.id}>{o.label || '—'}{catalogItemComplete(o) ? '' : ' (ناقص)'}</option>)}
          </select>
        </label>
        <label style={labelSt}>گروه‌بندی (اختیاری)
          <select style={sel} value={groupBy} onChange={(e) => setGroupBy(e.target.value)} title="پیش‌فرض: لیست تخت">
            <option value="">بدون گروه</option>
            <option value="section">بر اساس بخش</option>
            <option value="physician">بر اساس پزشک</option>
            <option value="office">بر اساس مطب</option>
          </select>
        </label>
        <label style={{ ...labelSt, justifyContent: 'flex-end' }}>نمایش
          <button
            type="button"
            onClick={() => setReadyOnly((v) => !v)}
            style={{ ...btnGhost, justifyContent: 'center', color: readyOnly ? C.tealDeep : C.mute, borderColor: readyOnly ? '#C7E6E3' : C.line, background: readyOnly ? C.tealSoft : '#fff' }}
          >
            {readyOnly ? 'فقط آماده‌ها' : 'آماده‌ها و ناقص‌ها'}
          </button>
        </label>
      </div>

      {!physicians.length || !sections.length || !offices.length ? (
        <div style={{ fontSize: 12, color: C.mute, padding: '8px 0' }}>
          ابتدا در تب‌های پزشک‌ها / بخش‌ها / مطب‌ها کاتالوگ بسازید (برچسب + کد API)، بعد اینجا ترکیب آماده را به مقاصد اضافه کنید.
        </div>
      ) : null}

      {!rows.length ? (
        <div style={{ fontSize: 12, color: C.mute, padding: '12px 0' }}>
          {readyOnly ? 'ترکیب آماده‌ای با این فیلتر نیست. کد API خالی را در کاتالوگ پر کنید، یا نمایش ناقص‌ها را روشن کنید.' : 'ردیفی با این فیلتر نیست.'}
        </div>
      ) : !groupBy ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          {rows.map(renderRow)}
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          {groups.map((g) => {
            const readyN = g.rows.filter((r) => r.ready).length;
            return (
              <details
                key={g.key}
                open
                style={{ border: `1px solid ${C.line}`, borderRadius: 14, background: '#fff', overflow: 'hidden' }}
              >
                <summary style={{
                  cursor: 'pointer', listStyle: 'none', padding: '12px 14px',
                  display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10,
                  background: C.soft, fontWeight: 800, fontSize: 13, color: C.navy,
                }}>
                  <span>{g.label}</span>
                  <span style={{ fontSize: 11, fontWeight: 700, color: C.mute }}>{fa(readyN)}/{fa(g.rows.length)} آماده</span>
                </summary>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8, padding: 10 }}>
                  {g.rows.map(renderRow)}
                </div>
              </details>
            );
          })}
        </div>
      )}
    </div>
  );
}

/**
 * Per-tenant doctors / sections / offices / named booking IVRs + RTL connection graph.
 */
export default function BookingDoctorGraph({ value, onChange, onTest, onApplyDefaults, focusTab, focusNonce, onTabChange }) {
  const sections = value?.sections || [];
  const offices = value?.offices || [];
  const physicians = value?.physicians || [];
  const doctors = value?.doctors || [];
  const ivrs = value?.bookingIvrs || [];
  const rootIvrId = value?.rootIvrId || '';
  const [sel, setSel] = useState(null);
  const [tab, setTab] = useState(focusTab || 'ready');
  const [tests, setTests] = useState({});
  const [importKind, setImportKind] = useState(null);
  const [importFlash, setImportFlash] = useState('');
  const [destGroupBy, setDestGroupBy] = useState(''); // '' | section | physician | office — default flat
  const selectTab = (t) => { setTab(t); onTabChange?.(t); };

  useEffect(() => {
    if (focusTab) setTab(focusTab);
  }, [focusTab, focusNonce]);

  useEffect(() => {
    if (!importFlash) return undefined;
    const t = setTimeout(() => setImportFlash(''), 5000);
    return () => clearTimeout(t);
  }, [importFlash]);

  const patch = (p) => onChange?.({ sections, offices, physicians, doctors, bookingIvrs: ivrs, rootIvrId, ...p });

  const openImport = (kind) => setImportKind(kind);

  const confirmImport = (picked) => {
    const meta = IMPORT_META[importKind];
    if (!meta) return;
    const current =
      importKind === 'sections' ? sections
      : importKind === 'offices' ? offices
      : physicians;
    const { next, added, skipped } = mergeCatalogImportLocal(current, picked, meta.prefix);
    patch({ [meta.formKey]: next });
    setImportKind(null);
    selectTab(importKind === 'physicians' ? 'physicians' : importKind);
    setImportFlash(
      added
        ? `${fa(added)} ${meta.noun} جدید اضافه شد` + (skipped ? `؛ ${fa(skipped)} مورد تکراری/رد شد` : '') + ' — ذخیره تنظیمات را فراموش نکنید.'
        : `مورد جدیدی اضافه نشد` + (skipped ? ` (${fa(skipped)} تکراری یا نامعتبر)` : '') + '.',
    );
  };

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
    selectTab('sections');
  };
  const addOffice = () => {
    const id = nid('off_');
    patch({ offices: [...offices, { id, label: offices.length ? 'مطب جدید' : 'مطب اصلی', apiId: String(offices.length + 1) }] });
    setSel({ kind: 'off', id });
    selectTab('offices');
  };
  const addPhysician = () => {
    const id = nid('phy_');
    // Prefer 6 for the first physician (common Mata/Selak id); later ones get the next free numeric apiId.
    const used = new Set(physicians.map((p) => String(p.apiId || '').trim()).filter(Boolean));
    let apiId = physicians.length ? '' : '6';
    if (!apiId || used.has(apiId)) {
      let n = 1;
      while (used.has(String(n))) n += 1;
      apiId = String(n);
    }
    patch({ physicians: [...physicians, { id, label: physicians.length ? 'پزشک جدید' : 'دکتر زمانی', apiId }] });
    setSel({ kind: 'phy', id });
    selectTab('physicians');
  };
  const addDoctor = () => {
    if (!sections.length) { addSection(); return; }
    if (!offices.length) { addOffice(); return; }
    if (!physicians.length) { addPhysician(); return; }
    const id = nid('doc_');
    patch({
      doctors: [...doctors, { id, name: 'مقصد نوبت جدید', sectionId: sections[0].id, officeId: offices[0].id, doctorId: physicians[0].id }],
    });
    setSel({ kind: 'doc', id });
    selectTab('dests');
  };
  const addIvr = () => {
    const id = nid('bivr_');
    const next = [...ivrs, { id, name: 'منوی نوبت', opts: [] }];
    patch({ bookingIvrs: next, rootIvrId: rootIvrId || id });
    setSel({ kind: 'ivr', id });
    selectTab('ivrs');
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

  const readyN = useMemo(
    () => listReadyBookingTriples({ sections, offices, physicians, doctors }, { readyOnly: true }).filter((r) => r.ready).length,
    [sections, offices, physicians, doctors],
  );

  const addFromTriple = (r) => {
    if (!r?.ready) return;
    const existing = doctors.find((d) => d.doctorId === r.physicianId && d.sectionId === r.sectionId && d.officeId === r.officeId);
    if (existing) {
      setSel({ kind: 'doc', id: existing.id });
      selectTab('dests');
      return existing.id;
    }
    const id = nid('doc_');
    const name = r.title || (`دکتر ${r.physicianLabel} · بخش ${r.sectionLabel} · مطب ${r.officeLabel}`);
    patch({
      doctors: [...doctors, { id, name, sectionId: r.sectionId, officeId: r.officeId, doctorId: r.physicianId }],
    });
    setSel({ kind: 'doc', id });
    selectTab('dests');
    return id;
  };

  const tabs = [
    { id: 'ready', label: `آماده برای تلفن (${fa(readyN)})` },
    { id: 'dests', label: `مقاصد نوبت‌دهی (${fa(doctors.length)})` },
    { id: 'sections', label: `بخش‌ها (${fa(sections.length)})` },
    { id: 'offices', label: `مطب‌ها (${fa(offices.length)})` },
    { id: 'physicians', label: `پزشک‌ها (${fa(physicians.length)})` },
    { id: 'graph', label: 'درخت کمکی (اختیاری)' },
    { id: 'ivrs', label: `IVR تودرتو (${fa(ivrs.length)})` },
  ];

  return (
    <div id="bkg-booking-graph" style={{ display: 'flex', flexDirection: 'column', gap: 16 }} dir="rtl">
      <Card
        title="مقاصد نوبت‌دهی و ترکیب‌های آماده"
        sub="بخش، مطب و پزشک را با کد API تعریف کنید؛ از تب «آماده برای تلفن» ترکیب کامل را یک‌کلیک به مقاصد اضافه کنید. در IVR کلید را روی «اتصال به نوبت‌دهی: …» بگذارید."
        right={(
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button type="button" onClick={() => selectTab('ready')} style={btnTeal}>ترکیب‌های آماده</button>
            <button type="button" onClick={addSection} style={btnGhost}>＋ بخش</button>
            <button type="button" onClick={addOffice} style={btnGhost}>＋ مطب</button>
            <button type="button" onClick={addPhysician} style={btnGhost}>＋ پزشک</button>
            <button type="button" onClick={addDoctor} style={btnGhost}>＋ مقصد نوبت</button>
          </div>
        )}
      >
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', borderBottom: `1px solid ${C.line}`, paddingBottom: 10 }}>
          {tabs.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => selectTab(t.id)}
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

        {tab === 'ready' ? (
          <ReadyTriplesPanel
            sections={sections}
            offices={offices}
            physicians={physicians}
            doctors={doctors}
            onAddToPhone={(r) => addFromTriple(r)}
            onOpenDest={(id) => { setSel({ kind: 'doc', id }); selectTab('dests'); }}
            onApplyDefaults={(r) => onApplyDefaults?.(r)}
          />
        ) : null}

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

        {importFlash ? (
          <div style={{ fontSize: 12, color: C.tealDeep, background: C.tealSoft, border: '1px solid #C7E6E3', borderRadius: 12, padding: '10px 12px', lineHeight: 1.7 }}>
            {importFlash}
          </div>
        ) : null}

        {tab === 'sections' ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center', justifyContent: 'space-between' }}>
              <div style={{ fontSize: 12, color: C.mute, lineHeight: 1.7 }}>
                {!sections.length ? 'مثال: برچسب «جراحی»، کد API بخش = ۱ — سپس پزشک را به این بخش وصل کنید' : `${fa(sections.length)} بخش در کاتالوگ`}
              </div>
              <button type="button" onClick={() => openImport('sections')} style={btnTeal}>درج تمام بخش‌ها</button>
            </div>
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
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center', justifyContent: 'space-between' }}>
              <div style={{ fontSize: 12, color: C.mute, lineHeight: 1.7 }}>
                {!offices.length ? 'مثال: برچسب «مطب اصلی»، کد API مطب = ۱' : `${fa(offices.length)} مطب در کاتالوگ`}
              </div>
              <button type="button" onClick={() => openImport('offices')} style={btnTeal}>درج تمام مطب‌ها</button>
            </div>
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
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center', justifyContent: 'space-between' }}>
              <div style={{ fontSize: 12, color: C.mute, lineHeight: 1.7 }}>
                {!physicians.length ? 'مثال: برچسب «دکتر زمانی»، کد API پزشک = ۶ — سپس در مقصد نوبت از لیست انتخاب کنید' : `${fa(physicians.length)} پزشک در کاتالوگ`}
              </div>
              <button type="button" onClick={() => openImport('physicians')} style={btnTeal}>درج تمام پزشکان</button>
            </div>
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
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center', justifyContent: 'space-between' }}>
              <div style={{ fontSize: 12, color: C.mute, lineHeight: 1.7, background: C.blueSoft, border: '1px solid #C9D8EF', borderRadius: 12, padding: '10px 12px', flex: '1 1 280px' }}>
                بعد از ذخیره، در <b>تنظیمات → IVR</b> برای کلید موردنظر (مثلاً ۲) مقصد را بگذارید روی
                {' '}<b>اتصال به نوبت‌دهی: …</b>. تماس مستقیم به AGI نوبت می‌رود با همان سه شناسه.
              </div>
              <label style={{ ...labelSt, minWidth: 180 }}>گروه‌بندی (اختیاری)
                <select style={field} value={destGroupBy} onChange={(e) => setDestGroupBy(e.target.value)} title="پیش‌فرض: لیست تخت">
                  <option value="">بدون گروه</option>
                  <option value="section">بر اساس بخش</option>
                  <option value="physician">بر اساس پزشک</option>
                  <option value="office">بر اساس مطب</option>
                </select>
              </label>
            </div>
            {!doctors.length ? <div style={{ fontSize: 12, color: C.mute }}>مثال: «جراحی دکتر زمانی» — بخش + مطب + پزشک از کاتالوگ</div> : null}
            {(() => {
              const renderDest = (d) => {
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
                    <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                      <TestBtn busy={tr?.busy} onClick={() => runTest('doctor', d.id)} />
                      <button type="button" onClick={() => delDoc(d.id)} style={btnDanger}>حذف</button>
                      <span style={{ fontFamily: 'ui-monospace, monospace', direction: 'ltr', fontSize: 11, color: C.mute }}>book:{d.id}</span>
                      <span style={{ fontSize: 11, color: C.mute }}>→ API: پزشک={fa(phy?.apiId || '—')} · مطب={fa(off?.apiId || '—')} · بخش={fa(sec?.apiId || '—')}</span>
                      <TestBadge result={tr} />
                    </div>
                  </div>
                );
              };
              if (!destGroupBy) return doctors.map(renderDest);
              const destGroups = groupCatalogRows(
                doctors,
                destGroupBy,
                (d) => (destGroupBy === 'section' ? d.sectionId : destGroupBy === 'physician' ? d.doctorId : d.officeId),
                (d) => {
                  if (destGroupBy === 'section') return sections.find((s) => s.id === d.sectionId)?.label;
                  if (destGroupBy === 'physician') return physicians.find((p) => p.id === d.doctorId)?.label;
                  return offices.find((o) => o.id === d.officeId)?.label;
                },
              );
              return destGroups.map((g) => (
                <details
                  key={g.key}
                  open
                  style={{ border: `1px solid ${C.line}`, borderRadius: 14, background: '#fff', overflow: 'hidden' }}
                >
                  <summary style={{
                    cursor: 'pointer', listStyle: 'none', padding: '12px 14px',
                    display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10,
                    background: C.soft, fontWeight: 800, fontSize: 13, color: C.navy,
                  }}>
                    <span>{g.label}</span>
                    <span style={{ fontSize: 11, fontWeight: 700, color: C.mute }}>{fa(g.rows.length)} مقصد</span>
                  </summary>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 10, padding: 10 }}>
                    {g.rows.map(renderDest)}
                  </div>
                </details>
              ));
            })()}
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

      {importKind ? (
        <CatalogImportModal
          kind={importKind}
          existing={
            importKind === 'sections' ? sections
            : importKind === 'offices' ? offices
            : physicians
          }
          onClose={() => setImportKind(null)}
          onConfirm={confirmImport}
        />
      ) : null}
    </div>
  );
}
