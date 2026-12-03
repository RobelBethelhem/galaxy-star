'use client';
// "Page text" (an approved addition to CrmWebsite, `data-qa-extra="page-text"`): every wording of the website, by
// page, with a field for English and one for Amharic. The left of each row is the text as the design has it; a
// wording published here replaces it wherever the website shows that text (src/lib/copy/runtime.ts), and an emptied
// field shows the design's text again. "Any other text" takes a text typed as the website shows it (a sentence put
// together from data, a text from the database). What is typed joins the page editor's draft (website-state.tsx), so
// the top bar's "Publish N changes" and this card's button send it with everything else.
import { useMemo, useState, type CSSProperties } from 'react';
import {
  COPY_LIMITS,
  KIND_NOTE,
  OTHER_PAGE,
  draftChanges,
  matches,
  otherTexts,
  pagesOf,
  type Draft,
  type PageTextData,
  type PageTextKind,
} from '@/lib/crm/page-text';
import { copyKey, isWording } from '@/lib/copy/text';
import { NoticeLine, useWebsite } from './website-state';

type Tone = 'ok' | 'warn' | 'err';
const TONE_COLOR: Record<Tone, string> = { ok: 'var(--k-4BE39A)', warn: 'var(--k-F7C25A)', err: 'var(--k-FF9C9C)' };
/** Rows shown at first, and added by "Show more" (a page has up to 200 texts). */
const STEP = 40;

const ROW: CSSProperties = {
  display: 'grid',
  gridTemplateColumns: 'repeat(auto-fit, minmax(230px, 1fr))',
  gap: '10px',
  padding: '12px',
  borderRadius: '12px',
  background: 'var(--k-0A1028)',
  border: '1px solid var(--k-18224A)',
  alignItems: 'start',
};
const BAR: CSSProperties = { display: 'flex', gap: '10px', alignItems: 'center', flexWrap: 'wrap' };

type Row = { text: string; kind: PageTextKind; group: string };

export function PageText({ data, canEdit, page: first }: { data: PageTextData; canEdit: boolean; page?: string }) {
  const { s, edit, publish } = useWebsite();
  const draft: Draft = s.texts;
  const saving = s.busy;
  const [page, setPage] = useState(first ?? data.pages[0]?.id ?? OTHER_PAGE);
  const [query, setQuery] = useState('');
  const [onlyReworded, setOnlyReworded] = useState(false);
  const [added, setAdded] = useState<string[]>([]);
  const [newText, setNewText] = useState('');
  const [limit, setLimit] = useState(STEP);
  const [notice, setNotice] = useState<{ tone: Tone; text: string } | null>(null);

  const { store } = data;
  const where = useMemo(() => pagesOf(data), [data]);
  const others = useMemo(() => {
    const published = otherTexts(data);
    return [...added.filter((x) => !published.includes(x) && !where.has(x)), ...published];
  }, [data, added, where]);
  const changes = draftChanges(store, draft);
  const can = canEdit && !saving;

  // The rows: the page's texts, or every page's when searching; then the search and "only reworded".
  const searching = query.trim() !== '';
  const rows: Row[] = [];
  const seen = new Set<string>();
  const push = (r: Row) => {
    if (seen.has(r.text)) return;
    seen.add(r.text);
    if (!matches(query, r.text, store, draft)) return;
    if (onlyReworded && !store.en?.[r.text] && !store.am?.[r.text] && !draft[r.text]) return;
    rows.push(r);
  };
  for (const p of data.pages) {
    if (!searching && p.id !== page) continue;
    for (const g of p.groups) {
      for (const x of g.texts) push({ ...x, group: searching ? `${p.label} › ${g.name}` : g.name });
    }
  }
  if (searching || page === OTHER_PAGE)
    for (const text of others) push({ text, kind: 'text', group: 'Any other text' });
  const shown = rows.slice(0, limit);

  const reset = () => setLimit(STEP);
  const type = (text: string, locale: 'en' | 'am', value: string) => {
    edit((st) => ({ texts: { ...st.texts, [text]: { ...st.texts[text], [locale]: value } } }));
    setNotice(null);
  };
  const valueOf = (text: string, locale: 'en' | 'am') => draft[text]?.[locale] ?? store[locale]?.[text] ?? '';

  const add = () => {
    const text = copyKey(newText);
    if (!text || !isWording(text)) {
      setNotice({ tone: 'err', text: 'Type the text as the website shows it (it needs at least one letter).' });
      return;
    }
    if (text.length > COPY_LIMITS.text) {
      setNotice({ tone: 'err', text: `A text can have ${COPY_LIMITS.text} characters at most.` });
      return;
    }
    const listed = where.get(text);
    setNewText('');
    if (listed) {
      setNotice({ tone: 'warn', text: `That text is already listed under ${listed.join(', ')}: it is shown below.` });
      setQuery(text);
    } else {
      if (!others.includes(text)) setAdded((a) => [text, ...a]);
      setNotice(null);
    }
    reset();
  };

  const field = (text: string, locale: 'en' | 'am', label: string) => {
    const value = valueOf(text, locale);
    const changed = changes.some((c) => c.text === text && c[locale] !== undefined);
    const props = {
      className: 'inp',
      value,
      maxLength: COPY_LIMITS.wording,
      lang: locale,
      disabled: !can,
      placeholder: locale === 'en' ? text : 'Shows the English text until you write the Amharic',
      onChange: (e: { target: { value: string } }) => type(text, locale, e.target.value),
    };
    return (
      <label className="lbl">
        <span>
          {label}
          {changed && <span style={{ color: TONE_COLOR.warn, fontWeight: 800 }}> · changed, not yet published</span>}
          {!changed && store[locale]?.[text] && (
            <span style={{ color: TONE_COLOR.ok, fontWeight: 800 }}> · reworded</span>
          )}
        </span>
        {text.length > 70 || value.length > 70 ? (
          <textarea {...props} rows={3}></textarea>
        ) : (
          <input type="text" {...props} />
        )}
      </label>
    );
  };

  let lastGroup = '';
  return (
    <section className="card" aria-labelledby="pt-h" data-qa-extra="page-text">
      <div style={{ ...BAR, justifyContent: 'space-between' }}>
        <h2 id="pt-h" className="ct">
          Page text
        </h2>
        <span className="sub">
          Every wording on the website, in English and Amharic · published at once · an empty field shows the original
          text
        </span>
      </div>

      <div style={BAR}>
        <label className="lbl" style={{ flex: '1 1 200px' }}>
          Page
          <select
            className="sel"
            value={page}
            onChange={(e) => {
              setPage(e.target.value);
              reset();
            }}
          >
            {data.pages.map((p) => (
              <option value={p.id} key={p.id}>
                {p.label} ({p.groups.reduce((n, g) => n + g.texts.length, 0)})
              </option>
            ))}
            <option value={OTHER_PAGE}>Any other text ({others.length})</option>
          </select>
        </label>
        <label className="lbl" style={{ flex: '2 1 260px' }}>
          Find a text on any page
          <input
            className="inp"
            type="search"
            value={query}
            placeholder="Type the words you see on the website"
            onChange={(e) => {
              setQuery(e.target.value);
              reset();
            }}
          />
        </label>
        <label className="sub" style={{ display: 'flex', gap: '8px', alignItems: 'center', minHeight: '44px' }}>
          <input
            type="checkbox"
            checked={onlyReworded}
            onChange={(e) => {
              setOnlyReworded(e.target.checked);
              reset();
            }}
          />
          Only reworded texts
        </label>
      </div>

      {(page === OTHER_PAGE || searching) && (
        <div style={BAR}>
          <label className="lbl" style={{ flex: '1 1 320px' }}>
            A text that is not listed: type it exactly as the website shows it
            <input
              className="inp"
              type="text"
              value={newText}
              maxLength={COPY_LIMITS.text}
              disabled={!can}
              placeholder="For example a sentence with a number in it, or a text that comes from the database"
              onChange={(e) => setNewText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') add();
              }}
            />
          </label>
          <button type="button" className="btn btn-ghost" onClick={add} disabled={!can}>
            Add this text
          </button>
        </div>
      )}

      <span className="sub" role="status">
        {rows.length === 0
          ? searching
            ? 'No text matches. If the website shows it, add it under “Any other text”.'
            : page === OTHER_PAGE
              ? 'No other texts yet.'
              : 'No texts.'
          : `${rows.length} ${rows.length === 1 ? 'text' : 'texts'}${rows.length > shown.length ? `, showing the first ${shown.length}` : ''}`}
      </span>

      <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
        {shown.map((r) => {
          const heading = r.group !== lastGroup ? r.group : null;
          lastGroup = r.group;
          const also = (where.get(r.text) ?? []).filter(
            (label) => searching || label !== data.pages.find((p) => p.id === page)?.label,
          );
          return (
            <div key={r.text} style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
              {heading && (
                <strong className="sub" style={{ marginTop: '6px', letterSpacing: '.04em' }}>
                  {heading}
                </strong>
              )}
              <div style={ROW} data-text={r.text}>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', minWidth: 0 }}>
                  <span className="sub">On the website{KIND_NOTE[r.kind] && ` · ${KIND_NOTE[r.kind]}`}</span>
                  <span style={{ fontSize: '13.5px', lineHeight: 1.5, overflowWrap: 'anywhere' }}>{r.text}</span>
                  {!searching && also.length > 0 && <span className="sub">Also on: {also.join(', ')}</span>}
                </div>
                {field(r.text, 'en', 'English')}
                {field(r.text, 'am', 'Amharic')}
              </div>
            </div>
          );
        })}
      </div>

      {rows.length > shown.length && (
        <button type="button" className="btn btn-ghost" onClick={() => setLimit((n) => n + STEP)}>
          Show {Math.min(STEP, rows.length - shown.length)} more
        </button>
      )}

      <div style={BAR}>
        <button
          type="button"
          className="btn btn-gold"
          onClick={() => void publish()}
          disabled={!can || !changes.length}
          aria-busy={saving || undefined}
        >
          {saving
            ? 'Publishing…'
            : changes.length
              ? `Publish ${changes.length} ${changes.length === 1 ? 'text' : 'texts'}`
              : 'Publish texts'}
        </button>
        {changes.length > 0 && (
          <button
            type="button"
            className="btn btn-ghost"
            onClick={() => {
              edit(() => ({ texts: {} }));
              setNotice(null);
            }}
            disabled={saving}
          >
            Discard changes
          </button>
        )}
        {!canEdit && <span className="sub">Your role can read the texts but not change them.</span>}
        <NoticeLine at="top" />
        {notice && (
          <span
            role="status"
            data-qa-extra="status"
            className="sub"
            style={{ color: TONE_COLOR[notice.tone], fontWeight: 800, lineHeight: 1.5 }}
          >
            {notice.text}
          </span>
        )}
      </div>
    </section>
  );
}
