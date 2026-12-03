'use client';
// Home & pages: a card group of a part (src/lib/site/content-lists.ts; at the owner's request, 11 Nov 2026): the
// steps of "How we work", the value cards, Home's reasons, a page's questions… Each item has its own card here with
// its fields (in the editing language where a field has a wording per language); an item is added, removed, or moved
// up and down. It is a draft like everything else on the screen: the preview shows it at once, and "Publish N
// changes" sends the group (POST /api/crm/website/lists).
import { useState } from 'react';
import { PHOTO_MAX_BYTES } from '@/lib/crm/listings';
import { listChanged, type ListItemView } from '@/lib/crm/lists';
import {
  itemName,
  type ContentList,
  type ListField,
  type ListKey,
  type ListText,
  type ListValue,
} from '@/lib/site/content-lists';
import { SITE_ICON_KEYS, iconLabel, iconMarkup } from '@/lib/site/icons';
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
const SMALL = { minHeight: '36px', padding: '6px 12px', fontSize: '12.5px' } as const;
const ICON_BUTTON = {
  width: '44px',
  height: '44px',
  display: 'grid',
  placeItems: 'center',
  borderRadius: '10px',
  background: 'var(--k-0E1631)',
  border: '1px solid var(--k-1C2850)',
  color: 'inherit',
  cursor: 'pointer',
  padding: '0',
} as const;
const NOTE = { lineHeight: '1.5' } as const;

/** One of the website's card icons, drawn as the cards draw it. */
function Icon({ name }: { name: string }) {
  return (
    <svg
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      dangerouslySetInnerHTML={{ __html: iconMarkup(name) }}
    />
  );
}

let made = 0;

export function ListEditor({ def, collapsible }: { def: ContentList; collapsible: boolean }) {
  const { s, set, edit } = useWebsite();
  const key = def.key as ListKey;
  const can = s.data.canEdit && !s.busy;
  const published = s.data.lists[key] ?? [];
  const items = s.lists[key] ?? published;
  const lang = s.lang;
  const langName = lang === 'am' ? 'አማርኛ' : 'English';
  const [open, setOpen] = useState(true);
  const [icons, setIcons] = useState<string | null>(null);
  const [choosing, setChoosing] = useState<{ item: string; field: string } | null>(null);
  const [uploading, setUploading] = useState<string | null>(null);
  const changed = !!s.lists[key] && listChanged(key, items, published);

  const change = (next: ListItemView[]) => edit((st) => ({ lists: { ...st.lists, [key]: next } }));
  const patch = (itemKey: string, to: (item: ListItemView) => ListItemView) =>
    change(items.map((it) => (it.key === itemKey ? to(it) : it)));
  const setValue = (itemKey: string, field: string, value: ListValue) =>
    patch(itemKey, (it) => ({ ...it, values: { ...it.values, [field]: value } }));
  const move = (index: number, by: -1 | 1) => {
    const next = [...items];
    const [item] = next.splice(index, 1);
    next.splice(index + by, 0, item!);
    change(next);
  };
  const add = () => {
    const values = Object.fromEntries(
      def.fields.map((f): [string, ListValue] => [
        f.key,
        f.kind === 'photo' ? null : f.kind === 'icon' ? 'sparkle' : f.l10n ? { en: '', am: '' } : '',
      ]),
    );
    change([...items, { key: `${key}:new${Date.now().toString(36)}${made++}`, from: null, values, photos: {} }]);
    setOpen(true);
  };
  const library = [...s.uploaded, ...s.data.library.filter((m) => !s.uploaded.some((u) => u.id === m.id))].filter(
    (m) => !m.portrait,
  );

  const upload = (item: ListItemView, field: ListField, index: number) => {
    const alt = (itemName(def, item.values) || `${def.title}: ${def.item} ${index + 1}`).slice(0, 200);
    const at = `list:${item.key}`;
    chooseFile('image/jpeg,image/webp,.jpg,.jpeg,.webp', async (file) => {
      if (file.size > PHOTO_MAX_BYTES) {
        set({ notice: { at, tone: 'err', text: 'This photo is over 40 MB: upload a smaller one.' } });
        return;
      }
      setUploading(item.key);
      set({ notice: null });
      const form = new FormData();
      form.append('file', file);
      form.append('alt', alt);
      const r = await send('/api/crm/website/photos', form);
      setUploading(null);
      if (!r.ok || !r.photo) {
        set({ notice: { at, tone: 'err', text: r.message ?? 'Not uploaded: try again.' } });
        return;
      }
      const photo = r.photo;
      set((st) => ({
        uploaded: [photo, ...st.uploaded],
        lists: {
          ...st.lists,
          [key]: (st.lists[key] ?? st.data.lists[key] ?? []).map((it) =>
            it.key === item.key
              ? {
                  ...it,
                  values: { ...it.values, [field.key]: photo.id },
                  photos: { ...it.photos, [field.key]: photo },
                }
              : it,
          ),
        },
        published: false,
        notice: { at, tone: 'ok', text: 'Photo uploaded: publish to show it on the website.' },
      }));
    });
  };

  const fieldOf = (item: ListItemView, f: ListField, index: number) => {
    const value = item.values[f.key];
    const label = f.l10n ? `${f.label} · ${langName}` : f.label;
    if (f.kind === 'icon') {
      const name = typeof value === 'string' ? value : '';
      return (
        <div key={f.key} style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
          <div style={ROW}>
            <span style={{ ...ICON_BUTTON, cursor: 'default', color: 'var(--k-F3D48C)' }}>
              <Icon name={name} />
            </span>
            <button
              type="button"
              className="btn btn-ghost"
              style={SMALL}
              aria-expanded={icons === item.key}
              onClick={() => setIcons(icons === item.key ? null : item.key)}
              disabled={!can}
            >
              {icons === item.key ? 'Close the icons' : 'Change the icon'}
            </button>
          </div>
          {icons === item.key && (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }} role="group" aria-label="Icons">
              {SITE_ICON_KEYS.map((k) => (
                <button
                  type="button"
                  key={k}
                  title={iconLabel(k)}
                  aria-label={iconLabel(k)}
                  aria-pressed={k === name}
                  style={{
                    ...ICON_BUTTON,
                    ...(k === name && { borderColor: 'var(--k-F3D48C)', color: 'var(--k-F3D48C)' }),
                  }}
                  onClick={() => {
                    setValue(item.key, f.key, k);
                    setIcons(null);
                  }}
                  disabled={!can}
                >
                  <Icon name={k} />
                </button>
              ))}
            </div>
          )}
        </div>
      );
    }
    if (f.kind === 'photo') {
      const photo = item.photos[f.key] ?? null;
      return (
        <div key={f.key} style={{ display: 'flex', gap: '12px', alignItems: 'flex-start' }}>
          {photo ? (
            // eslint-disable-next-line @next/next/no-img-element -- getImageProps gives next/image's optimised src/srcSet
            <img
              alt={photo.alt}
              {...imgProps(photo, '132px')}
              style={{
                width: '132px',
                aspectRatio: '4 / 3',
                objectFit: 'cover',
                borderRadius: '10px',
                flex: '0 0 auto',
              }}
            />
          ) : (
            <span
              className="sub"
              style={{
                width: '132px',
                aspectRatio: '4 / 3',
                display: 'grid',
                placeItems: 'center',
                borderRadius: '10px',
                border: '1px solid var(--k-18224A)',
                flex: '0 0 auto',
              }}
            >
              No photo
            </span>
          )}
          <div style={ROW}>
            <button
              type="button"
              className="btn btn-ghost"
              style={SMALL}
              onClick={() => setChoosing({ item: item.key, field: f.key })}
              disabled={!can}
            >
              Browse photos
            </button>
            <button
              type="button"
              className="btn btn-ghost"
              style={SMALL}
              onClick={() => upload(item, f, index)}
              disabled={!can || uploading !== null}
              aria-busy={uploading === item.key || undefined}
            >
              {uploading === item.key ? 'Uploading…' : 'Upload photo…'}
            </button>
            {photo && !f.required && (
              <button
                type="button"
                className="btn btn-ghost"
                style={SMALL}
                onClick={() =>
                  patch(item.key, (it) => ({
                    ...it,
                    values: { ...it.values, [f.key]: null },
                    photos: { ...it.photos, [f.key]: null },
                  }))
                }
                disabled={!can}
              >
                Remove photo
              </button>
            )}
          </div>
          {choosing?.item === item.key && choosing.field === f.key && (
            <MediaPicker
              photos={library}
              current={photo?.id ?? null}
              onClose={() => setChoosing(null)}
              onPick={(m) => {
                patch(item.key, (it) => ({
                  ...it,
                  values: { ...it.values, [f.key]: m.id },
                  photos: {
                    ...it.photos,
                    [f.key]: { id: m.id, url: m.url, alt: m.alt, width: m.width, height: m.height },
                  },
                }));
                setChoosing(null);
              }}
            />
          )}
        </div>
      );
    }
    const text = f.l10n ? ((value as ListText | undefined)?.[lang] ?? '') : typeof value === 'string' ? value : '';
    const english = f.l10n && lang === 'am' ? ((value as ListText | undefined)?.en ?? '') : '';
    const onText = (typed: string) =>
      setValue(
        item.key,
        f.key,
        f.l10n ? { ...((value as ListText | undefined) ?? { en: '', am: '' }), [lang]: typed } : typed,
      );
    const long = f.kind === 'text' || f.kind === 'lines';
    return (
      <label className="lbl" key={f.key}>
        {label}
        {long ? (
          <textarea
            className="inp"
            rows={f.kind === 'lines' ? 3 : 2}
            maxLength={f.kind === 'lines' ? f.max * 9 : f.max}
            value={text}
            placeholder={english}
            onChange={(e) => onText(e.target.value)}
            disabled={!can}
          />
        ) : (
          <input
            className="inp"
            type="text"
            maxLength={f.max}
            value={text}
            placeholder={english || (f.kind === 'link' ? '/projects' : '')}
            onChange={(e) => onText(e.target.value)}
            disabled={!can}
          />
        )}
        {f.hint && (
          <span className="sub" style={{ ...NOTE, textTransform: 'none', letterSpacing: '0', fontWeight: 500 }}>
            {f.hint}
          </span>
        )}
      </label>
    );
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }} data-list={key} data-qa="list-editor">
      <div style={{ ...ROW, justifyContent: 'space-between' }}>
        <strong className="sub" style={{ letterSpacing: '.04em' }}>
          {def.title} ({items.length})
          {changed && <span style={{ color: 'var(--k-F7C25A)', fontWeight: 800 }}> · changed, not yet published</span>}
        </strong>
        {collapsible && (
          <button
            type="button"
            className="btn btn-ghost"
            style={SMALL}
            aria-expanded={open}
            onClick={() => setOpen(!open)}
          >
            {open ? 'Close' : `Edit the ${def.items}`}
          </button>
        )}
      </div>
      {open && (
        <>
          <span className="sub" style={NOTE}>
            Each {def.item} is its own card: change it, move it, remove it, or add another. The preview shows it at
            once; the website after you publish.{def.note ? ` ${def.note}` : ''}
          </span>
          {items.map((item, i) => {
            const name =
              itemName(def, item.values) || `${def.item.charAt(0).toUpperCase() + def.item.slice(1)} ${i + 1}`;
            return (
              <div style={CARD} key={item.key} data-item={i} data-key={`list:${key}:${i}`} tabIndex={-1}>
                <strong style={{ fontSize: '13px', overflowWrap: 'anywhere' }}>
                  {i + 1}. {name}
                </strong>
                {def.fields.map((f) => fieldOf(item, f, i))}
                <div style={{ ...ROW, justifyContent: 'space-between' }}>
                  <div style={ROW}>
                    <button
                      type="button"
                      className="btn btn-ghost"
                      style={SMALL}
                      onClick={() => move(i, -1)}
                      disabled={!can || i === 0}
                      aria-label={`Move ${name} up`}
                    >
                      ↑ Up
                    </button>
                    <button
                      type="button"
                      className="btn btn-ghost"
                      style={SMALL}
                      onClick={() => move(i, 1)}
                      disabled={!can || i === items.length - 1}
                      aria-label={`Move ${name} down`}
                    >
                      ↓ Down
                    </button>
                  </div>
                  <button
                    type="button"
                    className="btn btn-ghost"
                    style={{ ...SMALL, color: 'var(--k-FF9C9C)' }}
                    onClick={() => change(items.filter((x) => x.key !== item.key))}
                    disabled={!can || items.length <= def.min}
                    aria-label={`Remove ${name}`}
                  >
                    Remove this {def.item}
                  </button>
                </div>
                <NoticeLine at={`list:${item.key}`} />
              </div>
            );
          })}
          <button
            type="button"
            className="btn btn-ghost"
            onClick={add}
            disabled={!can || items.length >= def.max}
            data-qa="list-add"
          >
            + Add a {def.item}
          </button>
          {items.length >= def.max && (
            <span className="sub" style={NOTE}>
              {def.title} can have {def.max} {def.items} at most.
            </span>
          )}
        </>
      )}
    </div>
  );
}
