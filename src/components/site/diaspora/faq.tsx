'use client';
/** @jsxImportSource @/lib/copy */
// "Buying from abroad, answered." (Diaspora.dc.html `faqs`): an accordion with the first question open; a question's
// button opens it (closing the open one) or closes it, and only the open answer is in the page, as in the design.
// Real buttons with aria-expanded, so the keyboard (Tab, Enter, Space) works as for any button.
import { useState } from 'react';

export function FaqList({ items }: { items: { question: string; answer: string }[] }) {
  const [open, setOpen] = useState(0);
  return (
    <div style={{ flex: '2 1 560px', minWidth: '0' }}>
      {items.map((f, i) => (
        <div key={f.question} className={i === open ? 'faq open' : 'faq'}>
          <button
            type="button"
            id={`faq-q-${i + 1}`}
            aria-expanded={i === open}
            aria-controls={i === open ? `faq-a-${i + 1}` : undefined}
            onClick={() => setOpen(open === i ? -1 : i)}
          >
            {f.question}
            <span className="pm" aria-hidden="true">
              <svg
                width="14"
                height="14"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.4"
                strokeLinecap="round"
              >
                <path d="M12 5v14M5 12h14" />
              </svg>
            </span>
          </button>
          {i === open && (
            <p id={`faq-a-${i + 1}`} role="region" aria-labelledby={`faq-q-${i + 1}`}>
              {f.answer}
            </p>
          )}
        </div>
      ))}
    </div>
  );
}
