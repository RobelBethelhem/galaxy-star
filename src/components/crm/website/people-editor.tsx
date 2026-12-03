'use client';
// Home & pages › About us › Leadership: the people (at the owner's request, 10 Nov 2026). Each person has their own
// card here: photo (chosen in the media library by its picture, or uploaded; removed again), title, full name and a
// line of text, in the editing language; a person is added, removed, or moved up and down. It is a draft like
// everything else on the screen: the preview shows it at once, "Publish N changes" sends the whole list
// (POST /api/crm/website/people). The texts are each person's own: typing a name changes that person only.
import { useState } from 'react';
import { PHOTO_MAX_BYTES } from '@/lib/crm/listings';
import { NAME_PLACEHOLDER, PEOPLE_LIMITS, type PersonView } from '@/lib/crm/people';
import { PORTRAIT_MIN_WIDTH, type SlotPhoto } from '@/lib/crm/website';
import { NoticeLine, send, useWebsite } from './website-state';
import { MediaPicker, chooseFile, imgProps } from './website-tools';

const CARD = {
  display: 'flex',
  flexDirection: 'column',
  gap: '10px',
  padding: '12px',
  borderRadius: '12px',
  background: 'var(--k-0A1028)',
  border: '1px solid var(--k-18224A)',
  minWidth: '0',
} as const;
const ROW = { display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' } as const;
/** A portrait as the card shows it: a tall box, the face kept in view. */
const PORTRAIT = {
  width: '104px',
  aspectRatio: '4 / 5',
  flex: '0 0 auto',
  borderRadius: '12px',
  objectFit: 'cover',
  objectPosition: 'center 20%',
  border: '1px solid var(--k-18224A)',
} as const;
const SMALL = { minHeight: '36px', padding: '6px 12px', fontSize: '12.5px' } as const;

let made = 0;
const newPerson = (): PersonView => ({
  key: `new${Date.now().toString(36)}${made++}`,
  role: { en: '', am: '' },
  name: '',
  text: { en: '', am: '' },
  photo: null,
});

export function PeopleEditor() {
  const { s, set, edit } = useWebsite();
  const can = s.data.canEdit && !s.busy;
  const people = s.people ?? s.data.people;
  const lang = s.lang;
  const [choosing, setChoosing] = useState<string | null>(null);
  const [uploading, setUploading] = useState<string | null>(null);

  const change = (next: PersonView[]) => edit(() => ({ people: next }));
  const patch = (key: string, to: Partial<PersonView>) =>
    change(people.map((p) => (p.key === key ? { ...p, ...to } : p)));
  const move = (index: number, by: -1 | 1) => {
    const next = [...people];
    const [person] = next.splice(index, 1);
    next.splice(index + by, 0, person!);
    change(next);
  };
  const library = [...s.uploaded, ...s.data.library.filter((m) => !s.uploaded.some((u) => u.id === m.id))];
  // The portraits first: they are what is looked for here.
  const photos = [...library.filter((m) => m.portrait), ...library.filter((m) => !m.portrait)];

  const upload = (person: PersonView, index: number) => {
    const alt = (person.name.trim() || person.role.en.trim() || `Person ${index + 1}`).slice(0, 200);
    chooseFile('image/jpeg,image/webp,.jpg,.jpeg,.webp', async (file) => {
      const at = `person:${person.key}`;
      if (file.size > PHOTO_MAX_BYTES) {
        set({ notice: { at, tone: 'err', text: 'This photo is over 40 MB: upload a smaller one.' } });
        return;
      }
      setUploading(person.key);
      set({ notice: null });
      const form = new FormData();
      form.append('file', file);
      form.append('alt', alt);
      form.append('kind', 'portrait');
      const r = await send('/api/crm/website/photos', form);
      setUploading(null);
      if (!r.ok || !r.photo) {
        set({ notice: { at, tone: 'err', text: r.message ?? 'Not uploaded: try again.' } });
        return;
      }
      const uploaded: SlotPhoto = { ...r.photo, portrait: true };
      set((st) => ({
        uploaded: [uploaded, ...st.uploaded],
        people: (st.people ?? st.data.people).map((p) => (p.key === person.key ? { ...p, photo: uploaded } : p)),
        published: false,
        notice: { at, tone: 'ok', text: 'Photo uploaded: publish to show it on the website.' },
      }));
    });
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }} data-qa="people-editor">
      <strong className="sub" style={{ letterSpacing: '.04em' }}>
        The people ({people.length})
      </strong>
      <span className="sub" style={{ lineHeight: '1.5' }}>
        Each person has their own photo, title, name and text: what you type here changes that person only. The preview
        shows it at once; the website after you publish. A photo is shown large at the top of the person’s card (JPG or
        WebP, at least {PORTRAIT_MIN_WIDTH} px wide).
      </span>
      {people.map((p, i) => {
        const label = p.name.trim() || p.role.en.trim() || `Person ${i + 1}`;
        return (
          <div style={CARD} key={p.key} data-person={i} data-key={`person:${i}`} tabIndex={-1}>
            <div style={{ display: 'flex', gap: '12px', alignItems: 'flex-start' }}>
              {p.photo ? (
                // eslint-disable-next-line @next/next/no-img-element -- getImageProps gives next/image's optimised src/srcSet
                <img alt={p.photo.alt} {...imgProps(p.photo, '104px')} style={PORTRAIT} />
              ) : (
                <span className="sub" style={{ ...PORTRAIT, display: 'grid', placeItems: 'center' }}>
                  No photo
                </span>
              )}
              <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', minWidth: 0, flex: 1 }}>
                <strong style={{ fontSize: '13px', overflowWrap: 'anywhere' }}>
                  {i + 1}. {label}
                </strong>
                <div style={ROW}>
                  <button
                    type="button"
                    className="btn btn-ghost"
                    style={SMALL}
                    onClick={() => setChoosing(p.key)}
                    disabled={!can}
                  >
                    Browse photos
                  </button>
                  <button
                    type="button"
                    className="btn btn-ghost"
                    style={SMALL}
                    onClick={() => upload(p, i)}
                    disabled={!can || uploading !== null}
                    aria-busy={uploading === p.key || undefined}
                  >
                    {uploading === p.key ? 'Uploading…' : 'Upload photo…'}
                  </button>
                  {p.photo && (
                    <button
                      type="button"
                      className="btn btn-ghost"
                      style={SMALL}
                      onClick={() => patch(p.key, { photo: null })}
                      disabled={!can}
                    >
                      Remove photo
                    </button>
                  )}
                </div>
              </div>
            </div>
            <label className="lbl">
              Title · {lang === 'am' ? 'አማርኛ' : 'English'}
              <input
                className="inp"
                type="text"
                maxLength={PEOPLE_LIMITS.role}
                value={p.role[lang]}
                placeholder={lang === 'am' ? p.role.en || 'Head of Finance' : 'For example: Head of Finance'}
                onChange={(e) => patch(p.key, { role: { ...p.role, [lang]: e.target.value } })}
                disabled={!can}
              />
            </label>
            <label className="lbl">
              Full name
              <input
                className="inp"
                type="text"
                maxLength={PEOPLE_LIMITS.name}
                value={p.name}
                placeholder={NAME_PLACEHOLDER}
                onChange={(e) => patch(p.key, { name: e.target.value })}
                disabled={!can}
              />
            </label>
            <label className="lbl">
              What they look after · {lang === 'am' ? 'አማርኛ' : 'English'}
              <textarea
                className="inp"
                rows={2}
                maxLength={PEOPLE_LIMITS.text}
                value={p.text[lang]}
                placeholder={lang === 'am' ? p.text.en : ''}
                onChange={(e) => patch(p.key, { text: { ...p.text, [lang]: e.target.value } })}
                disabled={!can}
              />
            </label>
            <div style={{ ...ROW, justifyContent: 'space-between' }}>
              <div style={ROW}>
                <button
                  type="button"
                  className="btn btn-ghost"
                  style={SMALL}
                  onClick={() => move(i, -1)}
                  disabled={!can || i === 0}
                  aria-label={`Move ${label} up`}
                >
                  ↑ Up
                </button>
                <button
                  type="button"
                  className="btn btn-ghost"
                  style={SMALL}
                  onClick={() => move(i, 1)}
                  disabled={!can || i === people.length - 1}
                  aria-label={`Move ${label} down`}
                >
                  ↓ Down
                </button>
              </div>
              <button
                type="button"
                className="btn btn-ghost"
                style={{ ...SMALL, color: 'var(--k-FF9C9C)' }}
                onClick={() => change(people.filter((x) => x.key !== p.key))}
                disabled={!can || people.length <= 1}
                aria-label={`Remove ${label}`}
              >
                Remove this person
              </button>
            </div>
            <NoticeLine at={`person:${p.key}`} />
            {choosing === p.key && (
              <MediaPicker
                photos={photos}
                current={p.photo?.id ?? null}
                onClose={() => setChoosing(null)}
                onPick={(m) => {
                  patch(p.key, { photo: { id: m.id, url: m.url, alt: m.alt, width: m.width, height: m.height } });
                  setChoosing(null);
                }}
              />
            )}
          </div>
        );
      })}
      <button
        type="button"
        className="btn btn-ghost"
        onClick={() => change([...people, newPerson()])}
        disabled={!can || people.length >= PEOPLE_LIMITS.people}
      >
        + Add a person
      </button>
      {people.length <= 1 && (
        <span className="sub" style={{ lineHeight: '1.5' }}>
          The last person cannot be removed: to show no one, hide Leadership with its switch.
        </span>
      )}
    </div>
  );
}
