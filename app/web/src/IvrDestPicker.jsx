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

function Toggle({ on, onClick, label, hint }) {
  return (
    <button
      type="button"
      onClick={onClick}
      style={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 14,
        width: '100%',
        textAlign: 'right',
        border: '1px solid ' + (on ? '#B7DFDC' : '#E3E8EF'),
        background: on ? '#F2FAF9' : '#FAFBFC',
        borderRadius: 12,
        padding: '11px 12px',
        cursor: 'pointer',
        fontFamily: 'inherit',
      }}
    >
      <span style={{ display: 'flex', flexDirection: 'column', gap: 3, minWidth: 0 }}>
        <span style={{ fontSize: 13, fontWeight: 650, color: '#0B2545', lineHeight: 1.45 }}>{label}</span>
        {hint ? <span style={{ fontSize: 11, color: '#5B6B82', lineHeight: 1.55 }}>{hint}</span> : null}
      </span>
      <span
        aria-hidden
        style={{
          width: 42,
          height: 24,
          borderRadius: 99,
          background: on ? '#0E7C7B' : '#C9D3E3',
          display: 'flex',
          justifyContent: on ? 'flex-end' : 'flex-start',
          alignItems: 'center',
          padding: 3,
          flexShrink: 0,
          transition: 'background .15s ease',
        }}
      >
        <span style={{ width: 18, height: 18, borderRadius: '50%', background: '#fff', boxShadow: '0 1px 2px rgba(11,37,69,.18)' }} />
      </span>
    </button>
  );
}

/**
 * Two-step IVR destination picker:
 * 1) choose action type including clear «اتصال به نوبت‌دهی»
 * 2) if booking — pick a named destination + AGI options (e.g. ask national code)
 */
export default function IvrDestPicker({
  value,
  onChange,
  generalDests,
  bookDests,
  askNationalCode = true,
  onAskNationalCode,
}) {
  const v = value || 'hang';
  const isBook = v === 'book' || String(v).startsWith('book:');
  const step1 = isBook ? BOOK_KIND : v;

  const setKind = (e) => {
    const next = e.target.value;
    if (next === BOOK_KIND) {
      const first = (bookDests || [])[0];
      onChange?.(first ? 'book:' + first.id : 'book');
      return;
    }
    onChange?.(next);
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10, minWidth: 0 }} dir="rtl">
      <select value={step1} onChange={setKind} style={selStyle} aria-label="نوع مقصد">
        {(generalDests || []).map((d) => (
          <option key={d.id || 'x'} value={d.id}>{d.label}</option>
        ))}
        <option value={BOOK_KIND}>اتصال به نوبت‌دهی</option>
      </select>

      {isBook ? (
        <div
          style={{
            border: '1px solid #C9E4E1',
            borderRadius: 14,
            background: '#F7FCFB',
            overflow: 'hidden',
            boxShadow: '0 1px 0 rgba(14,124,123,.04)',
          }}
        >
          <div
            style={{
              padding: '11px 14px 10px',
              borderBottom: '1px solid #D5EBE8',
              background: 'linear-gradient(180deg, #EEF8F7 0%, #F7FCFB 100%)',
            }}
          >
            <div style={{ fontSize: 12, fontWeight: 800, color: '#0A5C5B' }}>اتصال به نوبت‌دهی</div>
            <div style={{ fontSize: 11, color: '#5B6B82', marginTop: 3, lineHeight: 1.55 }}>
              مقصد نام‌دار و گزینه‌های سناریوی AGI برای همین کلید
            </div>
          </div>

          <div style={{ padding: 14, display: 'flex', flexDirection: 'column', gap: 14 }}>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 6, minWidth: 0 }}>
              <span style={{ fontSize: 11, fontWeight: 700, color: '#3A4A63' }}>مقصد نوبت‌دهی</span>
              {(bookDests || []).length === 0 ? (
                <div style={{ fontSize: 12, color: '#5B6B82', lineHeight: 1.65, background: '#fff', border: '1px dashed #C9D3E3', borderRadius: 10, padding: '10px 12px' }}>
                  هنوز مقصد نوبت تعریف نشده. در «نوبت‌دهی → مقاصد نوبت‌دهی» بسازید، یا فعلاً شناسه‌های پیش‌فرض را استفاده کنید.
                </div>
              ) : null}
              <select
                value={v}
                onChange={(e) => onChange?.(e.target.value)}
                style={{ ...selStyle, background: '#fff' }}
                aria-label="مقصد نوبت‌دهی"
              >
                <option value="book">شناسه‌های پیش‌فرض تنظیمات نوبت‌دهی</option>
                {(bookDests || []).map((d) => (
                  <option key={d.id} value={'book:' + d.id}>{d.name || d.id}</option>
                ))}
              </select>
            </label>

            <div style={{ height: 1, background: '#D5EBE8' }} />

            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <div style={{ fontSize: 11, fontWeight: 800, color: '#0B2545' }}>گزینه‌های AGI</div>
              <Toggle
                on={askNationalCode !== false}
                onClick={() => onAskNationalCode?.(askNationalCode === false)}
                label="آیا می‌خواهید کد ملی پرسیده شود؟"
                hint={askNationalCode !== false
                  ? 'در طول تماس، AGI کد ملی را می‌پرسد و اعتبارسنجی می‌کند.'
                  : 'پرسش کد ملی رد می‌شود؛ ثبت نوبت بدون کد ملی ادامه می‌یابد.'}
              />
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
