import React from 'react';

const selStyle = {
  border: '1px solid #E3E8EF',
  borderRadius: 10,
  padding: '9px 12px',
  background: '#F7F9FC',
  fontSize: 13,
  color: '#16213A',
  outline: 'none',
  fontFamily: 'inherit',
  width: '100%',
  minWidth: 0,
};

const BOOK_KIND = '__book__';

/**
 * Two-step IVR destination picker:
 * 1) choose action type including clear «اتصال به نوبت‌دهی»
 * 2) if booking — pick a named destination (or default ids)
 */
export default function IvrDestPicker({ value, onChange, generalDests, bookDests }) {
  const v = value || 'hang';
  const isBook = v === 'book' || v.startsWith('book:');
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
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8, minWidth: 0 }} dir="rtl">
      <select value={step1} onChange={setKind} style={selStyle} aria-label="نوع مقصد">
        {(generalDests || []).map((d) => (
          <option key={d.id || 'x'} value={d.id}>{d.label}</option>
        ))}
        <option value={BOOK_KIND}>اتصال به نوبت‌دهی</option>
      </select>

      {isBook ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6, background: '#E3F2F1', border: '1px solid #C7E6E3', borderRadius: 12, padding: 10 }}>
          <div style={{ fontSize: 11, fontWeight: 800, color: '#0A5C5B' }}>مقصد نوبت‌دهی را انتخاب کنید</div>
          {(bookDests || []).length === 0 ? (
            <div style={{ fontSize: 12, color: '#5B6B82', lineHeight: 1.6 }}>
              هنوز مقصد نوبت تعریف نشده. در «نوبت‌دهی تلفنی → مقاصد نوبت‌دهی» بسازید، یا فعلاً شناسه‌های پیش‌فرض را استفاده کنید.
            </div>
          ) : null}
          <select value={v} onChange={(e) => onChange?.(e.target.value)} style={{ ...selStyle, background: '#fff' }} aria-label="مقصد نوبت‌دهی">
            <option value="book">شناسه‌های پیش‌فرض تنظیمات نوبت‌دهی</option>
            {(bookDests || []).map((d) => (
              <option key={d.id} value={'book:' + d.id}>{d.name || d.id}</option>
            ))}
          </select>
        </div>
      ) : null}
    </div>
  );
}
