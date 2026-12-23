import { useEffect, useState } from 'react';

// Date field that reports 'YYYY-MM-DD' or null. While a year is being typed the
// browser emits values such as 0002-01-01; those are not reported.
const DateInput = ({ value, onChange, ...props }) => {
  const [draft, setDraft] = useState(value || '');
  useEffect(() => setDraft(value || ''), [value]);

  return (
    <input
      {...props}
      type="date"
      value={draft}
      onChange={(e) => {
        const next = e.target.value;
        setDraft(next);
        if (!next || next >= '1000') onChange(next || null);
      }}
    />
  );
};

export default DateInput;
