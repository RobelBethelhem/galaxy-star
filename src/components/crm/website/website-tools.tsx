'use client';
// Home & pages: the tools beside the page editor (website-view.tsx puts them under it).
// - A photo place (`PhotoSlotBox`): one of the website's fixed photos, replaced by an upload or a pick from the media
//   library (published with "Publish N changes"); a part's editor shows its own, "All photos of this page" all of them.
// - "Contact details" and "Social links": saved and published at once (POST /api/crm/website/contact, /social).
// - "Search engines": Home's title and description with the search result preview (published with "Publish N changes").
// - "Check links": crawls the website and shows the last run (POST /api/crm/website/links-check).
import { getImageProps } from 'next/image';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { PHOTO_MAX_BYTES } from '@/lib/crm/listings';
import { PHOTO_SLOTS, type ContactDetails, type PhotoSlot, type SlotPhoto } from '@/lib/crm/website';
import { PAGES, type LayoutPage } from '@/lib/site/page-layout';
import { SOCIAL_NETWORKS } from '@/lib/site/social';
import { NoticeLine, send, useWebsite, type Tone } from './website-state';

const BROKEN_STYLE = {
  display: 'flex',
  justifyContent: 'space-between',
  gap: '8px',
  padding: '10px 12px',
  borderRadius: '10px',
  background: 'rgb(var(--r-255-156-156) / .08)',
  border: '1px solid rgb(var(--r-255-156-156) / .3)',
} as const;
const FIGURE = { display: 'flex', flexDirection: 'column', gap: '4px' } as const;
const FIG_VALUE = { fontSize: '20px', fontWeight: '400' } as const;

/** next/image's optimised src/srcSet for a media file (the website's photos, at the card's size). */
export function imgProps(photo: SlotPhoto | null | undefined, sizes: string) {
  if (!photo?.url) return {};
  const { props } = getImageProps({ src: photo.url, alt: '', fill: true, sizes, quality: 75 });
  return { src: props.src, srcSet: props.srcSet, sizes: props.sizes };
}

/** Asks the browser for a file (no element left in the page). */
export function chooseFile(accept: string, onFile: (file: File) => void) {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = accept;
  input.onchange = () => {
    const file = input.files?.[0];
    if (file) onFile(file);
  };
  input.click();
}

const SLOT_BOX = {
  display: 'flex',
  flexDirection: 'column',
  gap: '10px',
  padding: '12px',
  borderRadius: '12px',
  background: 'var(--k-0A1028)',
  border: '1px solid var(--k-18224A)',
  minWidth: '0',
} as const;

/** A photo the picker shows: a library photo, or one just uploaded (no name or uses yet). */
type PickerPhoto = SlotPhoto & { name?: string; uses?: string[] };

/**
 * "Browse photos": the media library as a panel at the side, each photo with its picture, description, file name and
 * where it is used; a click chooses it. (The dropdown stays for the keyboard; this is the one to look with.)
 */
export function MediaPicker({
  photos,
  current,
  onPick,
  onClose,
}: {
  photos: PickerPhoto[];
  current: string | null;
  onPick: (photo: PickerPhoto) => void;
  onClose: () => void;
}) {
  const [q, setQ] = useState('');
  const [shown, setShown] = useState(60);
  const query = q.trim().toLowerCase();
  const list = query
    ? photos.filter((m) => [m.alt, m.name, ...(m.uses ?? [])].some((v) => v?.toLowerCase().includes(query)))
    : photos;
  return (
    <div
      role="dialog"
      aria-label="Media library"
      data-qa="media-picker"
      onKeyDown={(e) => {
        if (e.key === 'Escape') onClose();
      }}
      style={{
        position: 'fixed',
        top: 0,
        right: 0,
        bottom: 0,
        width: 'min(480px, 100vw)',
        zIndex: 60,
        display: 'flex',
        flexDirection: 'column',
        gap: '12px',
        padding: '18px',
        background: 'var(--k-0E1631)',
        borderLeft: '1px solid var(--k-1C2850)',
        boxShadow: '-24px 0 60px rgb(0 0 0 / .45)',
      }}
    >
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: '10px', alignItems: 'center' }}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
          <strong style={{ fontSize: '15px' }}>Media library</strong>
          <span className="sub">Click a photo to use it here</span>
        </div>
        <button type="button" className="btn btn-ghost" onClick={onClose}>
          Close
        </button>
      </div>
      <input
        className="inp"
        type="search"
        aria-label="Find a photo"
        style={{ flex: '0 0 auto', minHeight: '44px' }}
        placeholder="Find by description, file name or where it is used"
        value={q}
        autoFocus
        onChange={(e) => {
          setQ(e.target.value);
          setShown(60);
        }}
      />
      <span className="sub" role="status">
        {list.length} {list.length === 1 ? 'photo' : 'photos'}
      </span>
      <div
        style={{
          flex: '1 1 auto',
          overflowY: 'auto',
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fill, minmax(180px, 1fr))',
          gap: '10px',
          alignContent: 'start',
          paddingRight: '2px',
        }}
      >
        {list.slice(0, shown).map((m) => (
          <button
            type="button"
            key={m.id}
            data-media={m.id}
            onClick={() => onPick(m)}
            aria-pressed={m.id === current}
            style={{
              display: 'flex',
              flexDirection: 'column',
              gap: '6px',
              padding: '8px',
              textAlign: 'left',
              borderRadius: '12px',
              cursor: 'pointer',
              color: 'inherit',
              font: 'inherit',
              background: 'var(--k-0A1028)',
              border: m.id === current ? '2px solid var(--k-D9AE5F)' : '1px solid var(--k-18224A)',
            }}
          >
            {/* eslint-disable-next-line @next/next/no-img-element -- getImageProps gives next/image's optimised src/srcSet */}
            <img
              alt=""
              loading="lazy"
              {...imgProps(m, '200px')}
              style={{ width: '100%', aspectRatio: '4 / 3', objectFit: 'cover', borderRadius: '8px' }}
            />
            <strong style={{ fontSize: '12.5px', lineHeight: 1.35, overflowWrap: 'anywhere' }}>
              {m.alt || m.name || 'No description yet'}
            </strong>
            {m.name && (
              <span className="sub" style={{ overflowWrap: 'anywhere' }}>
                {m.name}
              </span>
            )}
            <span className="sub" style={{ color: m.uses?.length ? 'var(--k-4BE39A)' : undefined, lineHeight: 1.4 }}>
              {m.uses?.length
                ? `Used: ${m.uses.slice(0, 2).join('; ')}${m.uses.length > 2 ? ` and ${m.uses.length - 2} more` : ''}`
                : 'Not used yet'}
            </span>
          </button>
        ))}
        {list.length === 0 && <span className="sub">No photo matches.</span>}
      </div>
      {list.length > shown && (
        <button type="button" className="btn btn-ghost" onClick={() => setShown((n) => n + 60)}>
          Show more photos
        </button>
      )}
      <a className="btn btn-ghost" href="/admin/media" target="_blank" rel="noopener">
        Open the media library ↗ (add or describe photos)
      </a>
    </div>
  );
}

/**
 * One of the website's fixed photo places: its photo, a pick from the media library, or an upload with its alt text.
 * The change joins the draft ("Publish N changes"). Used in a part's editor and under "All photos of this page".
 */
export function PhotoSlotBox({ slot, label }: { slot: PhotoSlot; label: string }) {
  const { s, set } = useWebsite();
  const can = s.data.canEdit && !s.busy;
  // Not the people's portraits: they may be small files, meant for the Leadership cards.
  const library = [...s.uploaded, ...s.data.library.filter((m) => !s.uploaded.some((u) => u.id === m.id))].filter(
    (m) => !m.portrait,
  );
  const named = new Map(s.data.library.map((m) => [m.id, m.name]));
  const optionLabel = (m: SlotPhoto) => {
    const text = [named.get(m.id), m.alt].filter(Boolean).join(' · ') || m.url.split('/').at(-1) || m.id;
    return text.length > 90 ? text.slice(0, 89) + '…' : text;
  };
  const photo = s.photos[slot];
  const changed = (photo?.id ?? null) !== (s.data.photos[slot]?.id ?? null);
  const [browsing, setBrowsing] = useState(false);
  const options = photo && !library.some((m) => m.id === photo.id) ? [photo, ...library] : library;
  const pick = (e: { target: { value: string } }) => {
    const next = e.target.value ? (library.find((m) => m.id === e.target.value) ?? s.photos[slot]) : null;
    set((st) => ({ photos: { ...st.photos, [slot]: next }, published: false, notice: null }));
  };
  const upload = () => {
    const alt = (s.alts[slot] ?? '').trim();
    if (!alt) {
      set({
        notice: {
          at: `photo:${slot}`,
          tone: 'err',
          text: 'Write the alt text first: it describes the photo to people who can’t see it.',
        },
      });
      return;
    }
    chooseFile('image/jpeg,image/webp,.jpg,.jpeg,.webp', async (file) => {
      if (file.size > PHOTO_MAX_BYTES) {
        set({ notice: { at: `photo:${slot}`, tone: 'err', text: 'This photo is over 40 MB: upload a smaller one.' } });
        return;
      }
      set({ uploading: slot, notice: null });
      const form = new FormData();
      form.append('file', file);
      form.append('alt', alt);
      const r = await send('/api/crm/website/photos', form);
      if (!r.ok || !r.photo) {
        set({
          uploading: null,
          notice: { at: `photo:${slot}`, tone: 'err', text: r.message ?? 'Not uploaded: try again.' },
        });
        return;
      }
      const uploaded = r.photo;
      set((st) => ({
        uploading: null,
        uploaded: [uploaded, ...st.uploaded],
        photos: { ...st.photos, [slot]: uploaded },
        alts: { ...st.alts, [slot]: '' },
        published: false,
        notice: { at: `photo:${slot}`, tone: 'ok', text: r.message ?? 'Photo uploaded.' },
      }));
    });
  };
  return (
    <div style={SLOT_BOX} data-photo={slot} data-key={`photo:${slot}`} tabIndex={-1}>
      {photo ? (
        // eslint-disable-next-line @next/next/no-img-element -- getImageProps gives next/image's optimised src/srcSet
        <img
          alt={photo.alt}
          {...imgProps(photo, '260px')}
          style={{ width: '100%', aspectRatio: '16 / 9', objectFit: 'cover', borderRadius: '10px' }}
        />
      ) : (
        <span className="sub" style={{ aspectRatio: '16 / 9', display: 'grid', placeItems: 'center' }}>
          {slot === 'seo.image' ? 'No share image: links show the site’s default' : 'No photo'}
        </span>
      )}
      <strong style={{ fontSize: '13px' }}>
        {label}
        {changed && (
          <span className="sub" style={{ color: 'var(--k-F7C25A)', fontWeight: 800 }}>
            {' '}
            · changed, not yet published
          </span>
        )}
      </strong>
      <label className="lbl">
        From the media library
        <select className="sel" value={photo?.id ?? ''} onChange={pick} disabled={!can}>
          {(slot === 'seo.image' || !photo) && <option value="">{slot === 'seo.image' ? 'None' : '—'}</option>}
          {options.map((m) => (
            <option value={m.id} key={m.id}>
              {optionLabel(m)}
            </option>
          ))}
        </select>
      </label>
      <button type="button" className="btn btn-ghost" onClick={() => setBrowsing(true)} disabled={!can}>
        Browse photos
      </button>
      {browsing && (
        <MediaPicker
          photos={library}
          current={photo?.id ?? null}
          onClose={() => setBrowsing(false)}
          onPick={(m) => {
            set((st) => ({ photos: { ...st.photos, [slot]: m }, published: false, notice: null }));
            setBrowsing(false);
          }}
        />
      )}
      <label className="lbl">
        Alt text for a new photo
        <input
          className="inp"
          type="text"
          maxLength={200}
          value={s.alts[slot] ?? ''}
          onChange={(e) => set((st) => ({ alts: { ...st.alts, [slot]: e.target.value } }))}
          disabled={!can}
        />
      </label>
      <button
        type="button"
        className="btn btn-ghost"
        onClick={upload}
        disabled={!can || s.uploading !== null}
        aria-busy={s.uploading === slot || undefined}
      >
        {s.uploading === slot ? 'Uploading…' : 'Upload photo…'}
      </button>
      <NoticeLine at={`photo:${slot}`} />
    </div>
  );
}

/** "All photos of this page": every fixed photo place of the page (and Home's link preview), in one grid. */
export function PagePhotos({ page }: { page: LayoutPage }) {
  const parts = new Map(PAGES[page].parts.map((p) => [p.key, p.label]));
  const slots = PHOTO_SLOTS.filter((x) => x.page === page);
  return (
    <section className="card" aria-labelledby="ph-h" data-qa-extra="home-photos">
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          gap: '10px',
          alignItems: 'center',
          flexWrap: 'wrap',
        }}
      >
        <h2 id="ph-h" className="ct">
          Photos of {PAGES[page].label}
        </h2>
        <span className="sub">
          Upload a JPG or WebP at least 1600 px wide, or choose one from the media library · shown on the website once
          published
        </span>
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(240px, 1fr))', gap: '12px' }}>
        {slots.map((x) => (
          <PhotoSlotBox
            slot={x.key}
            label={x.part ? `${parts.get(x.part) ?? x.part} · ${x.label}` : x.label}
            key={x.key}
          />
        ))}
      </div>
    </section>
  );
}

/** "WhatsApp & phone numbers" (an approved addition): the contact details the website shows, saved and published. */
export function ContactEditor() {
  const router = useRouter();
  const { s, set } = useWebsite();
  const [saving, setSaving] = useState(false);
  const can = s.data.canEdit && !saving;
  const field = (k: keyof ContactDetails, label: string, type = 'text') => (
    <label className="lbl">
      {label}
      <input
        className="inp"
        type={type}
        value={s.contact[k]}
        onChange={(e) => set((st) => ({ contact: { ...st.contact, [k]: e.target.value } }))}
        disabled={!can}
      />
    </label>
  );
  const save = async () => {
    setSaving(true);
    const r = await send('/api/crm/website/contact', s.contact);
    setSaving(false);
    set({
      notice: {
        at: 'contact',
        tone: r.ok ? 'ok' : 'err',
        text: r.message ?? (r.ok ? 'Saved.' : 'Not saved: try again.'),
      },
    });
    if (r.ok) router.refresh();
  };
  return (
    <div
      data-qa-extra="contact-editor"
      style={{ display: 'flex', flexDirection: 'column', gap: '10px', padding: '6px 10px' }}
    >
      <span className="sub" style={{ lineHeight: '1.5' }}>
        Shown in the phone menu, Home&apos;s and About&apos;s contact sections, the Diaspora desk and the project pages.
      </span>
      {field('phone', 'Phone', 'tel')}
      {field('whatsapp', 'WhatsApp', 'tel')}
      {field('address', 'Sales gallery address')}
      {field('hours', 'Opening hours')}
      <button
        type="button"
        className="btn btn-gold"
        onClick={() => void save()}
        disabled={!can}
        aria-busy={saving || undefined}
      >
        {saving ? 'Publishing…' : 'Save & publish'}
      </button>
      <NoticeLine at="contact" />
    </div>
  );
}

/** "Footer & social links" (an approved addition): the accounts behind Home's footer icons, saved and published. */
export function SocialEditor() {
  const router = useRouter();
  const { s, set } = useWebsite();
  const [saving, setSaving] = useState(false);
  const can = s.data.canEdit && !saving;
  const save = async () => {
    setSaving(true);
    const r = await send('/api/crm/website/social', s.social);
    setSaving(false);
    set({
      notice: {
        at: 'social',
        tone: r.ok ? 'ok' : 'err',
        text: r.message ?? (r.ok ? 'Saved.' : 'Not saved: try again.'),
      },
    });
    if (r.ok) router.refresh();
  };
  return (
    <div
      data-qa-extra="social-editor"
      style={{ display: 'flex', flexDirection: 'column', gap: '10px', padding: '6px 10px' }}
    >
      <span className="sub" style={{ lineHeight: '1.5' }}>
        The icons in Home&apos;s footer. Leave one empty to keep it on the contact section.
      </span>
      {SOCIAL_NETWORKS.map(([k, label]) => (
        <label className="lbl" key={k}>
          {label}
          <input
            className="inp"
            type="url"
            placeholder="https://"
            value={s.social[k]}
            onChange={(e) => set((st) => ({ social: { ...st.social, [k]: e.target.value } }))}
            disabled={!can}
          />
        </label>
      ))}
      <button
        type="button"
        className="btn btn-gold"
        onClick={() => void save()}
        disabled={!can}
        aria-busy={saving || undefined}
      >
        {saving ? 'Publishing…' : 'Save & publish'}
      </button>
      <NoticeLine at="social" />
    </div>
  );
}

/** "Search engines": Home's title and description as search results show them. */
export function SeoCard() {
  const { s, edit } = useWebsite();
  const seo = s.seo[s.lang];
  const langShort = s.lang;
  const setSeo = (i: 0 | 1) => (e: { target: { value: string } }) =>
    edit((st) => {
      const v = st.seo[st.lang].slice() as [string, string];
      v[i] = e.target.value;
      return { seo: { ...st.seo, [st.lang]: v } };
    });
  return (
    <section className="card" aria-labelledby="seo-h">
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: '10px', alignItems: 'center' }}>
        <h2 id="seo-h" className="ct">
          SEO · Home ({langShort})
        </h2>
        <span className="sub">{langShort === 'am' ? '/am' : '/'}</span>
      </div>
      <label className="lbl">
        Page title{' '}
        <span className="cnt" style={{ color: seo[0].length > 60 ? 'var(--k-FF9C9C)' : 'var(--k-4BE39A)' }}>
          {seo[0].length}/60
        </span>
        <input className="inp" type="text" value={seo[0]} onChange={setSeo(0)} />
      </label>
      <label className="lbl">
        Meta description{' '}
        <span className="cnt" style={{ color: seo[1].length > 160 ? 'var(--k-FF9C9C)' : 'var(--k-4BE39A)' }}>
          {seo[1].length}/160
        </span>
        <textarea className="inp" value={seo[1]} onChange={setSeo(1)}></textarea>
      </label>
      <div className="serp" aria-label="Search result preview">
        <span className="u">{langShort === 'am' ? 'galaxystar.et › am' : 'galaxystar.et'}</span>
        <span className="t">{seo[0]}</span>
        <span className="d">{seo[1]}</span>
      </div>
    </section>
  );
}

/** "Check links": every link of the website, and the forms that reach the CRM. */
export function LinksCard() {
  const { s, set } = useWebsite();
  const ck = s.check;
  const brokenRows = (ck?.broken ?? [])
    .slice(0, 8)
    .map((b) => ({ key: `${b.from} ${b.href}`, text: `${b.from} › ${b.href} → ${b.reason}`, href: b.from }));
  const runCheck = async () => {
    if (s.checking) return;
    set({ checking: true, notice: { at: 'check', tone: 'warn', text: 'Checking every link on the website…' } });
    const r = await send('/api/crm/website/links-check', {});
    const tone: Tone = !r.ok ? 'err' : r.check?.broken.length ? 'warn' : 'ok';
    set({
      checking: false,
      ...(r.ok && r.check && { check: r.check }),
      notice: { at: 'check', tone, text: r.message ?? (r.ok ? 'Checked.' : 'Not run: try again.') },
    });
  };
  return (
    <section className="card" aria-labelledby="lk-h">
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: '10px', alignItems: 'center' }}>
        <h2 id="lk-h" className="ct">
          Check links
        </h2>
        <button
          type="button"
          className="btn btn-ghost"
          onClick={() => void runCheck()}
          aria-busy={s.checking || undefined}
        >
          Run check now
        </button>
      </div>
      <div className="prog" aria-hidden="true">
        <span style={{ width: '100%' }}></span>
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: '10px' }}>
        <div style={FIGURE}>
          <span className="sub">Links checked</span>
          <strong className="disp" style={FIG_VALUE}>
            {ck ? ck.links.toLocaleString('en-US') : '—'}
          </strong>
        </div>
        <div style={FIGURE}>
          <span className="sub">Broken</span>
          <strong className="disp" style={{ ...FIG_VALUE, color: 'var(--k-FF9C9C)' }}>
            {ck ? ck.broken.length : '—'}
          </strong>
        </div>
        <div style={FIGURE}>
          <span className="sub">CTAs → CRM</span>
          <strong className="disp" style={{ ...FIG_VALUE, color: 'var(--k-4BE39A)' }}>
            {ck ? `${ck.ctas[0]} / ${ck.ctas[1]}` : '—'}
          </strong>
        </div>
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', fontSize: '12px' }}>
        {brokenRows.map((b) => (
          <span style={BROKEN_STYLE} key={b.key}>
            <span>{b.text}</span>
            <a href={b.href} style={{ fontWeight: '800' }}>
              Fix
            </a>
          </span>
        ))}
      </div>
      <span className="sub">
        {ck
          ? 'The figures are the last run’s. Run it again after changing links.'
          : 'Not run yet: “Run check now” opens every link of the website (about half a minute).'}
      </span>
      <NoticeLine at="check" />
    </section>
  );
}
