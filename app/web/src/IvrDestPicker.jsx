import React from 'react';

const selStyle = {
  border: '1px solid #D7E2EC',
  borderRadius: 10,
  padding: '10px 12px',
  background: '#fff',
  fontSize: 13,
  color: '#16213A',
  outline: 'none',
  fontFamily: 'inherit',
  width: '100%',
  minWidth: 0,
};

const BOOK_KIND = '__book__';
const EXT_KIND = '__ext__';

/**
 * Two-step IVR destination picker:
 * 1) choose action type including «اتصال به داخلی» / «اتصال به نوبت‌دهی»
 * 2) if extension — pick which داخلی; if booking — pick a named destination
 * AGI options (e.g. کد ملی) live under global نوبت‌دهی settings, not per IVR key.
 */
export default function IvrDestPicker({
  value,
  onChange,
  generalDests,
  bookDests,
  extDests,
}) {
  const v = value || 'hang';
  const isBook = v === 'book' || String(v).startsWith('book:');
  const isExt = String(v).startsWith('e:');
  const step1 = isBook ? BOOK_KIND : isExt ? EXT_KIND : v;

  const setKind = (e) => {
    const next = e.target.value;
    if (next === BOOK_KIND) {
      const first = (bookDests || [])[0];
      onChange?.(first ? 'book:' + first.id : 'book');
      return;
    }
    if (next === EXT_KIND) {
      const first = (extDests || [])[0];
      onChange?.(first ? first.id : 'hang');
      return;
    }
    onChange?.(next);
  };

  return (
    <div className="cc-ivr-picker" style={{ display: 'flex', flexDirection: 'column', gap: 10, minWidth: 0 }} dir="rtl">
      <select value={step1} onChange={setKind} style={selStyle} aria-label="نوع مقصد" className="cc-ivr-picker-sel">
        {(generalDests || []).map((d) => (
          <option key={d.id || 'x'} value={d.id}>{d.label}</option>
        ))}
        <option value={EXT_KIND}>اتصال به داخلی</option>
        <option value={BOOK_KIND}>اتصال به نوبت‌دهی</option>
      </select>

      {isExt ? (
        <div
          className="cc-ivr-ext"
          style={{
            border: '1px solid #D5DEE9',
            borderRadius: 14,
            background: '#F7F9FC',
            overflow: 'hidden',
            boxShadow: '0 1px 0 rgba(11,37,69,.04)',
          }}
        >
          <div
            className="cc-ivr-ext-head"
            style={{
              padding: '11px 14px 10px',
              borderBottom: '1px solid #E3E8EF',
              background: 'linear-gradient(180deg, #EEF2F7 0%, #F7F9FC 100%)',
            }}
          >
            <div className="cc-ivr-ext-title" style={{ fontSize: 12, fontWeight: 800, color: '#0B2545' }}>اتصال به داخلی</div>
            <div className="cc-ivr-ext-sub" style={{ fontSize: 11, color: '#5B6B82', marginTop: 3, lineHeight: 1.55 }}>
              داخلی مقصد این کلید را انتخاب کنید
            </div>
          </div>

          <div className="cc-ivr-ext-body" style={{ padding: 14, display: 'flex', flexDirection: 'column', gap: 8 }}>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 6, minWidth: 0 }}>
              <span className="cc-ivr-ext-lab" style={{ fontSize: 11, fontWeight: 700, color: '#3A4A63' }}>داخلی</span>
              {(extDests || []).length === 0 ? (
                <div className="cc-ivr-ext-empty" style={{ fontSize: 12, color: '#5B6B82', lineHeight: 1.65, background: '#fff', border: '1px dashed #C9D3E3', borderRadius: 10, padding: '10px 12px' }}>
                  هنوز داخلی تعریف نشده. در «داخلی‌ها» بسازید.
                </div>
              ) : (
                <select
                  value={v}
                  onChange={(e) => onChange?.(e.target.value)}
                  style={{ ...selStyle, background: '#fff' }}
                  aria-label="انتخاب داخلی"
                  className="cc-ivr-picker-sel"
                >
                  {(extDests || []).map((d) => (
                    <option key={d.id} value={d.id}>{d.label || d.name || d.id}</option>
                  ))}
                </select>
              )}
            </label>
          </div>
        </div>
      ) : null}

      {isBook ? (
        <div
          className="cc-ivr-book"
          style={{
            border: '1px solid #C9E4E1',
            borderRadius: 14,
            background: '#F7FCFB',
            overflow: 'hidden',
            boxShadow: '0 1px 0 rgba(14,124,123,.04)',
          }}
        >
          <div
            className="cc-ivr-book-head"
            style={{
              padding: '11px 14px 10px',
              borderBottom: '1px solid #D5EBE8',
              background: 'linear-gradient(180deg, #EEF8F7 0%, #F7FCFB 100%)',
            }}
          >
            <div className="cc-ivr-book-title" style={{ fontSize: 12, fontWeight: 800, color: '#0A5C5B' }}>اتصال به نوبت‌دهی</div>
            <div className="cc-ivr-book-sub" style={{ fontSize: 11, color: '#5B6B82', marginTop: 3, lineHeight: 1.55 }}>
              مقصد نام‌دار برای این کلید · گزینه‌های AGI در تنظیمات نوبت‌دهی
            </div>
          </div>

          <div className="cc-ivr-book-body" style={{ padding: 14, display: 'flex', flexDirection: 'column', gap: 8 }}>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 6, minWidth: 0 }}>
              <span className="cc-ivr-book-lab" style={{ fontSize: 11, fontWeight: 700, color: '#3A4A63' }}>مقصد نوبت‌دهی</span>
              {(bookDests || []).length === 0 ? (
                <div className="cc-ivr-book-empty" style={{ fontSize: 12, color: '#5B6B82', lineHeight: 1.65, background: '#fff', border: '1px dashed #C9D3E3', borderRadius: 10, padding: '10px 12px' }}>
                  هنوز مقصد نوبت تعریف نشده. در «نوبت‌دهی → مقاصد نوبت‌دهی» بسازید، یا فعلاً شناسه‌های پیش‌فرض را استفاده کنید.
                </div>
              ) : null}
              <select
                value={v}
                onChange={(e) => onChange?.(e.target.value)}
                style={{ ...selStyle, background: '#fff' }}
                aria-label="مقصد نوبت‌دهی"
                className="cc-ivr-picker-sel"
              >
                <option value="book">شناسه‌های پیش‌فرض تنظیمات نوبت‌دهی</option>
                {(bookDests || []).map((d) => (
                  <option key={d.id} value={'book:' + d.id}>{d.name || d.id}</option>
                ))}
              </select>
            </label>
          </div>
        </div>
      ) : null}
    </div>
  );
}
