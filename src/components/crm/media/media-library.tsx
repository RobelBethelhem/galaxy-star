'use client';
// The media library (`/admin/media`; an addition at the owner's request, 10 Nov 2026, with the Home & pages
// stylesheet): the website's photos as pictures with their names. Each photo shows its description (the name it is
// found by, and its alt text on the website), its file and size, and where it is used; "Add a photo" uploads one (the
// same checks as everywhere: JPG or WebP, at least 1600 px wide, re-encoded) so it can be chosen later in Home &
// pages ("Browse photos") or in any photo picker. A photo's description is changed here, saved at once.
import { useRouter } from 'next/navigation';
import { useState, type CSSProperties } from 'react';
import { chooseFile, imgProps } from '@/components/crm/website/website-tools';
import { PHOTO_MAX_BYTES } from '@/lib/crm/listings';
import { PORTRAIT_MIN_WIDTH } from '@/lib/crm/website';
import type { LibraryItem, MediaLibraryData } from '@/server/media/library';

type Tone = 'ok' | 'warn' | 'err';
const TONE_COLOR: Record<Tone, string> = { ok: 'var(--k-4BE39A)', warn: 'var(--k-F7C25A)', err: 'var(--k-FF9C9C)' };
const ALT_MAX = 200;
const STEP = 48;

const TILE: CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  gap: '10px',
  padding: '12px',
  borderRadius: '12px',
  background: 'var(--k-0A1028)',
  border: '1px solid var(--k-18224A)',
  minWidth: 0,
};
const BAR: CSSProperties = { display: 'flex', gap: '10px', alignItems: 'flex-end', flexWrap: 'wrap' };

const sizeText = (m: LibraryItem) => {
  const kb = m.bytes / 1024;
  const weight = kb >= 1024 ? `${(kb / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(kb))} KB`;
  return m.width && m.height ? `${m.width} × ${m.height} px · ${weight}` : weight;
};

async function post(url: string, body: FormData | object): Promise<{ ok: boolean; message?: string }> {
  try {
    const form = body instanceof FormData;
    const res = await fetch(url, {
      method: 'POST',
      headers: form ? undefined : { 'content-type': 'application/json' },
      body: form ? body : JSON.stringify(body),
    });
    const json = (await res.json().catch(() => null)) as { ok: boolean; message?: string } | null;
    return json ?? { ok: false, message: `The server answered ${res.status}: try again.` };
  } catch {
    return { ok: false, message: 'The server could not be reached: check the connection and try again.' };
  }
}

export function MediaLibrary({ data }: { data: MediaLibraryData }) {
  const router = useRouter();
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState<'all' | 'used' | 'unused'>('all');
  const [shown, setShown] = useState(STEP);
  const [alt, setAlt] = useState('');
  const [portrait, setPortrait] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [typed, setTyped] = useState<Record<string, string>>({});
  const [notice, setNotice] = useState<{ at: string; tone: Tone; text: string } | null>(null);
  const can = data.canEdit && busy === null;

  const used = data.items.filter((m) => m.uses.length > 0).length;
  const query = q.trim().toLowerCase();
  const list = data.items.filter(
    (m) =>
      (filter === 'all' || (filter === 'used') === m.uses.length > 0) &&
      (!query || [m.alt, m.name, ...m.uses.map((u) => u.label)].some((v) => v.toLowerCase().includes(query))),
  );

  const upload = () => {
    const text = alt.trim();
    if (!text) {
      setNotice({
        at: 'add',
        tone: 'err',
        text: 'Describe the photo first: it is its name here and its alt text on the website.',
      });
      return;
    }
    chooseFile('image/jpeg,image/webp,.jpg,.jpeg,.webp', async (file) => {
      if (file.size > PHOTO_MAX_BYTES) {
        setNotice({ at: 'add', tone: 'err', text: 'This photo is over 40 MB: upload a smaller one.' });
        return;
      }
      setBusy('add');
      setNotice(null);
      const form = new FormData();
      form.append('file', file);
      form.append('alt', text);
      if (portrait) form.append('kind', 'portrait');
      const r = await post('/api/crm/website/photos', form);
      setBusy(null);
      setNotice({
        at: 'add',
        tone: r.ok ? 'ok' : 'err',
        text: r.ok
          ? portrait
            ? 'Added. Choose it in Home & pages › About us › Leadership with “Browse photos”.'
            : 'Added. Choose it in Home & pages with “Browse photos”.'
          : (r.message ?? 'Not uploaded: try again.'),
      });
      if (r.ok) {
        setAlt('');
        setPortrait(false);
        setFilter('all');
        setQ('');
        router.refresh();
      }
    });
  };

  const describe = async (m: LibraryItem) => {
    const text = (typed[m.id] ?? m.alt).trim();
    setBusy(m.id);
    const r = await post('/api/crm/website/media', { id: m.id, alt: text });
    setBusy(null);
    setNotice({ at: m.id, tone: r.ok ? 'ok' : 'err', text: r.message ?? (r.ok ? 'Saved.' : 'Not saved: try again.') });
    if (r.ok) {
      setTyped((t) => {
        const { [m.id]: _done, ...rest } = t;
        return rest;
      });
      router.refresh();
    }
  };

  return (
    <main className="content">
      <section className="card" aria-labelledby="ml-add" data-qa="media-add">
        <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
          <h2 id="ml-add" className="ct">
            Add a photo
          </h2>
          <span className="sub">
            JPG or WebP, at least 1600 px wide, up to 40 MB. It is stored once and can then be chosen anywhere a page
            asks for a photo.
          </span>
        </div>
        <div style={BAR}>
          <label className="lbl" style={{ flex: '1 1 320px' }}>
            What the photo shows (its name here, and its alt text on the website)
            <input
              className="inp"
              type="text"
              value={alt}
              maxLength={ALT_MAX}
              placeholder="For example: Summit Park towers at sunset, seen from the ring road"
              onChange={(e) => setAlt(e.target.value)}
              disabled={!can}
            />
          </label>
          <button
            type="button"
            className="btn btn-gold"
            onClick={upload}
            disabled={!can}
            aria-busy={busy === 'add' || undefined}
          >
            {busy === 'add' ? 'Uploading…' : 'Upload photo…'}
          </button>
        </div>
        <label className="sub" style={{ display: 'flex', gap: '8px', alignItems: 'center', minHeight: '28px' }}>
          <input type="checkbox" checked={portrait} onChange={(e) => setPortrait(e.target.checked)} disabled={!can} />
          It is a person’s portrait for About us › Leadership (it may be smaller: at least {PORTRAIT_MIN_WIDTH} px wide)
        </label>
        {notice?.at === 'add' && (
          <span role="status" className="sub" style={{ color: TONE_COLOR[notice.tone], fontWeight: 800 }}>
            {notice.text}
          </span>
        )}
        {!data.canEdit && <span className="sub">Your role can look at the photos but not add or describe them.</span>}
      </section>

      <div style={BAR}>
        <label className="lbl" style={{ flex: '1 1 300px' }}>
          Find a photo
          <input
            className="inp"
            type="search"
            value={q}
            placeholder="By description, file name or where it is used"
            onChange={(e) => {
              setQ(e.target.value);
              setShown(STEP);
            }}
          />
        </label>
        <div className="seg" role="group" aria-label="Which photos">
          {(
            [
              ['all', `All (${data.items.length})`],
              ['used', `In use (${used})`],
              ['unused', `Not used (${data.items.length - used})`],
            ] as const
          ).map(([key, label]) => (
            <button
              type="button"
              className={filter === key ? 'on' : ''}
              onClick={() => {
                setFilter(key);
                setShown(STEP);
              }}
              key={key}
            >
              {label}
            </button>
          ))}
        </div>
      </div>
      <span className="sub" role="status" data-qa="media-count">
        {list.length} {list.length === 1 ? 'photo' : 'photos'}
        {list.length > shown ? `, showing the first ${shown}` : ''}
      </span>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))', gap: '12px' }}>
        {list.slice(0, shown).map((m) => {
          const value = typed[m.id] ?? m.alt;
          const changed = value.trim() !== m.alt;
          return (
            <div style={TILE} key={m.id} data-media={m.id}>
              <a href={m.url} target="_blank" rel="noopener" aria-label={`Open ${m.name} in full size`}>
                {/* eslint-disable-next-line @next/next/no-img-element -- getImageProps gives next/image's optimised src/srcSet */}
                <img
                  alt={m.alt}
                  loading="lazy"
                  {...imgProps(m, '300px')}
                  style={{
                    width: '100%',
                    aspectRatio: '4 / 3',
                    objectFit: 'cover',
                    borderRadius: '10px',
                    display: 'block',
                  }}
                />
              </a>
              <label className="lbl">
                Description
                <input
                  className="inp"
                  type="text"
                  value={value}
                  maxLength={ALT_MAX}
                  placeholder="What the photo shows"
                  onChange={(e) => setTyped((t) => ({ ...t, [m.id]: e.target.value }))}
                  disabled={!can}
                />
              </label>
              {changed && (
                <button
                  type="button"
                  className="btn btn-gold"
                  onClick={() => void describe(m)}
                  disabled={!can || !value.trim()}
                  aria-busy={busy === m.id || undefined}
                >
                  {busy === m.id ? 'Saving…' : 'Save description'}
                </button>
              )}
              {notice?.at === m.id && (
                <span role="status" className="sub" style={{ color: TONE_COLOR[notice.tone], fontWeight: 800 }}>
                  {notice.text}
                </span>
              )}
              <span className="sub" style={{ overflowWrap: 'anywhere', lineHeight: 1.5 }}>
                {m.name} · {sizeText(m)}
                {m.folder === 'people' ? ' · portrait' : ''}
              </span>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }} data-qa="media-uses">
                <strong className="sub" style={{ color: m.uses.length ? 'var(--k-4BE39A)' : undefined }}>
                  {m.uses.length
                    ? `Used in ${m.uses.length} ${m.uses.length === 1 ? 'place' : 'places'}`
                    : 'Not used yet'}
                </strong>
                {m.uses.slice(0, 6).map((u) => (
                  <a className="sub" href={u.href} key={u.label} style={{ lineHeight: 1.45 }}>
                    {u.label}
                  </a>
                ))}
                {m.uses.length > 6 && <span className="sub">and {m.uses.length - 6} more</span>}
              </div>
            </div>
          );
        })}
      </div>
      {list.length === 0 && <span className="sub">No photo matches.</span>}
      {list.length > shown && (
        <button type="button" className="btn btn-ghost" onClick={() => setShown((n) => n + STEP)}>
          Show {Math.min(STEP, list.length - shown)} more
        </button>
      )}
    </main>
  );
}
