'use client';
// Sites & locations (an addition at the owner's request, 12 Nov 2026; no design: built from crm-ui.css's classes and
// the Projects editor's map): the places the company builds or sells in. The list on the left; on the right the site
// chosen (or a new one): its name and its point on the map (click the map or drag the pin, or type the GPS location).
// "Save site" sends it (POST /api/crm/sites); a site no project is at can be removed. A project is linked to its site
// in Projects › Overview › "Site", and is shown at the site's point until it has an exact location of its own.
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { GeoPicker } from '@/components/crm/geo-picker';
import { GPS_HINT, gpsHref, parseGpsPair, validGps, type Gps } from '@/lib/crm/gps';
import { SITE_LIMITS, type SiteAnswer, type SiteBody, type SitesData } from '@/lib/crm/sites';

const ERR = {
  color: 'var(--k-FF9C9C)',
  fontSize: '12px',
  fontWeight: 700,
  textTransform: 'none',
  letterSpacing: 0,
} as const;
const NEW = '+new';
type Draft = { id: string; name?: string; lat?: string; lng?: string };

export function SitesView({ data }: { data: SitesData }) {
  const router = useRouter();
  const [, startTransition] = useTransition();
  const [draft, setDraft] = useState<Draft>({ id: data.sites[0]?.id ?? NEW });
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [status, setStatus] = useState<{ ok: boolean; text: string } | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const ro = !data.canEdit;

  const cur = data.sites.find((s) => s.id === draft.id) ?? null;
  const isNew = !cur;
  const name = draft.name ?? cur?.name ?? '';
  const latStr = draft.lat ?? (cur ? String(cur.lat) : '');
  const lngStr = draft.lng ?? (cur ? String(cur.lng) : '');
  const typed: Gps | null = latStr.trim() && lngStr.trim() ? { lat: Number(latStr), lng: Number(lngStr) } : null;
  const gps = typed && validGps(typed) ? typed : null;
  const dirty = draft.name !== undefined || draft.lat !== undefined || draft.lng !== undefined;

  const open = (id: string) => {
    if (dirty && !window.confirm('Discard what you changed on this site?')) return;
    setDraft({ id });
    setErrors({});
    setStatus(null);
    setConfirm(false);
  };
  const gpsInput = (k: 'lat' | 'lng', v: string) => {
    const pair = parseGpsPair(v);
    setDraft(pair ? { ...draft, lat: String(pair.lat), lng: String(pair.lng) } : { ...draft, [k]: v });
  };

  async function send(body: SiteBody): Promise<SiteAnswer> {
    try {
      const res = await fetch('/api/crm/sites', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
      return (
        ((await res.json().catch(() => null)) as SiteAnswer | null) ?? {
          ok: false,
          error: 'http',
          message: 'Not saved: try again.',
        }
      );
    } catch {
      return { ok: false, error: 'network', message: 'The server could not be reached: nothing was saved.' };
    }
  }
  async function save() {
    if (ro || busy) return;
    const problems: Record<string, string> = {};
    if (!name.trim()) problems.name = 'Give the site a name (for example “Ayat”).';
    if (!latStr.trim() && !lngStr.trim()) problems.gps = 'Click the map where the site is, or type its GPS location.';
    else if (!gps) problems.gps = GPS_HINT;
    if (Object.keys(problems).length) {
      setErrors(problems);
      setStatus({ ok: false, text: Object.values(problems)[0]! });
      return;
    }
    setBusy(true);
    setErrors({});
    const answer = await send({ ...(cur && { id: cur.id }), name: name.trim(), lat: gps!.lat, lng: gps!.lng });
    setBusy(false);
    setStatus({ ok: answer.ok, text: answer.message });
    if (!answer.ok) {
      setErrors(answer.errors ?? {});
      return;
    }
    setDraft({ id: answer.id ?? draft.id });
    startTransition(() => router.refresh());
  }
  async function remove() {
    if (ro || busy || !cur) return;
    setBusy(true);
    const answer = await send({ id: cur.id, remove: true });
    setBusy(false);
    setConfirm(false);
    setStatus({ ok: answer.ok, text: answer.message });
    if (!answer.ok) return;
    setDraft({ id: data.sites.find((s) => s.id !== cur.id)?.id ?? NEW });
    startTransition(() => router.refresh());
  }

  return (
    <main className="content">
      <p className="note2" style={{ margin: 0 }}>
        A site is a place you build or sell in, with its point on the map. Choose a project’s site in Projects ›
        Overview: the project takes the site’s name as its area and is shown there on the website’s maps, until you set
        the project’s own exact location.
      </p>
      <div style={{ display: 'flex', gap: '20px', flexWrap: 'wrap', alignItems: 'flex-start' }}>
        <section className="card" style={{ flex: '1 1 320px' }} aria-labelledby="st-h">
          <div className="ch">
            <h2 id="st-h" className="ct">
              Sites ({data.sites.length})
            </h2>
            {!ro && (
              <button type="button" className="btn btn-ghost" onClick={() => open(NEW)} aria-pressed={isNew}>
                + Add a site
              </button>
            )}
          </div>
          {data.sites.length ? (
            <div className="tw">
              <table className="tbl">
                <thead>
                  <tr>
                    <th scope="col">Site</th>
                    <th scope="col">Projects</th>
                  </tr>
                </thead>
                <tbody>
                  {data.sites.map((s) => (
                    <tr key={s.id} className={s.id === draft.id ? 'on' : undefined} data-site={s.id}>
                      <td>
                        <button
                          type="button"
                          onClick={() => open(s.id)}
                          aria-pressed={s.id === draft.id}
                          style={{
                            all: 'unset',
                            cursor: 'pointer',
                            fontWeight: 800,
                            color: s.id === draft.id ? 'var(--k-D9AE5F)' : 'inherit',
                          }}
                        >
                          {s.name}
                        </button>
                      </td>
                      <td className="sub" style={{ whiteSpace: 'normal' }}>
                        {s.projects.length ? s.projects.join(', ') : 'none yet'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="empty2">No site yet: add the first one.</div>
          )}
        </section>

        <section className="card" style={{ flex: '2 1 480px' }} aria-labelledby="se-h">
          <div className="ch">
            <h2 id="se-h" className="ct">
              {isNew ? 'A new site' : cur.name}
            </h2>
            <span className="sub">
              {isNew
                ? 'Its name, then its place on the map'
                : cur.projects.length
                  ? `${cur.projects.length} project${cur.projects.length === 1 ? '' : 's'} here`
                  : 'No project here yet'}
            </span>
          </div>
          <div className="fg">
            <label className="f" style={{ gridColumn: '1 / -1' }}>
              Site name
              <input
                type="text"
                value={name}
                maxLength={SITE_LIMITS.name}
                placeholder="e.g. Ayat"
                readOnly={ro}
                aria-invalid={errors.name ? 'true' : undefined}
                onChange={(e) => setDraft({ ...draft, name: e.currentTarget.value })}
              />
              {errors.name && (
                <span role="alert" style={ERR}>
                  {errors.name}
                </span>
              )}
            </label>
          </div>
          <span className="sub">
            Click the map where the site is, or drag the pin. Zoom with the mouse wheel or a pinch. You can also paste
            the GPS numbers from Google Maps (“9.0108, 38.7613”) into Latitude.
          </span>
          <GeoPicker
            key={draft.id}
            value={gps}
            centre={null}
            label={name.trim() || 'New site'}
            others={data.sites
              .filter((s) => s.id !== draft.id)
              .map((s) => ({ id: s.id, label: s.name, lat: s.lat, lng: s.lng }))}
            onPick={(g) => setDraft({ ...draft, lat: String(g.lat), lng: String(g.lng) })}
            disabled={ro}
          />
          <div className="fg">
            <label className="f">
              Latitude (GPS)
              <input
                type="text"
                inputMode="decimal"
                value={latStr}
                placeholder="9.0108"
                readOnly={ro}
                aria-invalid={errors.gps ? 'true' : undefined}
                onChange={(e) => gpsInput('lat', e.currentTarget.value)}
              />
            </label>
            <label className="f">
              Longitude (GPS)
              <input
                type="text"
                inputMode="decimal"
                value={lngStr}
                placeholder="38.7613"
                readOnly={ro}
                aria-invalid={errors.gps ? 'true' : undefined}
                onChange={(e) => gpsInput('lng', e.currentTarget.value)}
              />
            </label>
          </div>
          {errors.gps && (
            <span role="alert" style={ERR}>
              {errors.gps}
            </span>
          )}
          <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap', alignItems: 'center' }}>
            {!ro && (
              <button
                type="button"
                className="btn btn-gold"
                onClick={save}
                disabled={busy || (!isNew && !dirty)}
                aria-busy={busy ? 'true' : undefined}
              >
                {isNew ? 'Add site' : 'Save site'}
              </button>
            )}
            {gps && (
              <a className="btn btn-ghost" href={gpsHref(gps)} target="_blank" rel="noopener noreferrer">
                Check on Google Maps ↗
              </a>
            )}
            {!ro && !isNew && !confirm && (
              <button type="button" className="btn btn-ghost" onClick={() => setConfirm(true)} disabled={busy}>
                Remove site
              </button>
            )}
            {!ro && !isNew && confirm && (
              <>
                <span className="sub">Remove {cur.name}?</span>
                <button type="button" className="btn btn-gold" onClick={remove} disabled={busy}>
                  Remove
                </button>
                <button type="button" className="btn btn-ghost" onClick={() => setConfirm(false)}>
                  Cancel
                </button>
              </>
            )}
            {ro && <span className="sub">Your role can look at the sites but not change them.</span>}
          </div>
          {status && (
            <span
              role={status.ok ? 'status' : 'alert'}
              data-qa="sites-status"
              style={{ fontSize: '13px', fontWeight: 800, color: status.ok ? 'var(--k-4BE39A)' : 'var(--k-FF9C9C)' }}
            >
              {status.text}
            </span>
          )}
        </section>
      </div>
    </main>
  );
}
