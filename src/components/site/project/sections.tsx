/** @jsxImportSource @/lib/copy */
// The server-rendered parts of the project view (Projects.dc.html `.pv`): the hero, the Overview, Construction,
// Location and Brochure panes (their forms are islands), "You might also like" and the sales-gallery panel. Each is
// the design's markup filled from MySQL (src/server/queries/project.ts); a section a project has no data for is left
// out.
import type { CSSProperties } from 'react';
import { ChromeLink } from '@/components/site/chrome/chrome-link';
import { ProjectLocationMap } from '@/components/site/location-map';
import { MediaImage } from '@/components/site/media-image';
import { localizeHref, type Locale } from '@/lib/site/l10n';
import { projectHref } from '@/lib/site/project-query';
import {
  fromText,
  handoverKey,
  PROJECT_STATUS_TEXT,
  PROJECT_TYPE_LABEL,
  unitsLeftText,
} from '@/lib/site/project-search';
import { constructionView, NEARBY, paneProps, projectFacts, type ProjectPageData } from '@/lib/site/project-page';
import type { ContactSettings } from '@/server/queries/menu';
import { BrochureForm, FollowUpdates } from './contact-forms';

const H2_STYLE: CSSProperties = { fontSize: 'clamp(22px, 2.3vw, 32px)' };
const HEAD_STYLE: CSSProperties = { display: 'flex', flexDirection: 'column', gap: '10px' };
const NOTE_STYLE: CSSProperties = { margin: '0', lineHeight: '1.75', maxWidth: '720px' };
/** A site update's photos (posted in CrmProjects): not in the design, shown only when an update has some. */
const UPDATE_PHOTOS: CSSProperties = {
  display: 'flex',
  flexWrap: 'wrap',
  gap: '8px',
  gridColumn: '2',
  paddingTop: '6px',
};
const UPDATE_PHOTO: CSSProperties = {
  width: '160px',
  maxWidth: '100%',
  aspectRatio: '3 / 2',
  objectFit: 'cover',
  borderRadius: '12px',
  display: 'block',
};

function Check({ size = 14, width = 2.6 }: { size?: number; width?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={width}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M5 12l5 5L20 7" />
    </svg>
  );
}

/** `.pv-hero`: the cover photo (the page's LCP image), status, area and type, the name and the four facts. */
export function Hero({ data }: { data: ProjectPageData }) {
  const p = data.project;
  const [status, statusCls] = PROJECT_STATUS_TEXT[p.status];
  return (
    <section className="pv-hero">
      <div className="bgimg" aria-hidden="true">
        {p.image && <MediaImage media={p.image} alt="" sizes="100vw" priority />}
      </div>
      <div className="veil" aria-hidden="true" />
      <div className="fade" aria-hidden="true" />
      <div className="wrap wide" style={{ width: '100%', display: 'flex', flexDirection: 'column', gap: '20px' }}>
        <span className={statusCls} style={{ alignSelf: 'flex-start' }}>
          {status}
        </span>
        <span className="kicker">
          <span className="dot" />
          {`${p.area}, Addis Ababa · ${PROJECT_TYPE_LABEL[p.type]}`}
        </span>
        <h1
          className="disp rise"
          style={{
            margin: '0',
            fontSize: 'clamp(36px, 5vw, 72px)',
            fontWeight: '400',
            lineHeight: '1.02',
            letterSpacing: '-.03em',
            maxWidth: '920px',
          }}
        >
          {p.name}
        </h1>
        {/* A project made in the CRM may have no tagline yet: no lone full stop then. */}
        {p.tagline ? <p className="lead rise d1">{`${p.tagline}.`}</p> : null}
        <div className="pj-stats rise d2">
          <div>
            <span>From</span>
            <b>{fromText(p)}</b>
          </div>
          <div>
            <span>{handoverKey(p)}</span>
            <b>{p.handover || '—'}</b>
          </div>
          <div>
            <span>Units left</span>
            <b>{unitsLeftText(p)}</b>
          </div>
          <div>
            <span>Progress</span>
            <b>{`${p.progress}%`}</b>
          </div>
        </div>
      </div>
    </section>
  );
}

/** Overview: headline and paragraph, gallery, highlights, facts, amenities. */
export function OverviewPane({ data }: { data: ProjectPageData }) {
  const amenities = data.project.amenities;
  return (
    <div {...paneProps('over')}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
        <span className="kicker">Overview</span>
        <h2 className="h3" style={H2_STYLE}>
          {data.headline}
        </h2>
        <p className="t-ink2" style={{ margin: '0', fontSize: '16px', lineHeight: '1.85', maxWidth: '760px' }}>
          {data.description}
        </p>
      </div>
      {data.gallery.length > 0 && (
        <div className="pj-gal">
          {data.gallery.map((g, i) => (
            <div key={`${g.url}-${i}`} className="g">
              <MediaImage
                media={g}
                alt={g.alt}
                // 4 columns beside the enquiry panel (the first spans 2), the panel below from 1080 px, 2 columns
                // below 700 px.
                sizes={
                  i === 0
                    ? '(max-width: 700px) 100vw, (max-width: 1080px) 50vw, 460px'
                    : '(max-width: 700px) 50vw, (max-width: 1080px) 25vw, 230px'
                }
                loading="lazy"
              />
            </div>
          ))}
        </div>
      )}
      {data.highlights.length > 0 && (
        <div className="hl-list">
          {data.highlights.map((h) => (
            <div key={h}>
              <span className="tick">✓</span>
              <span>{h}</span>
            </div>
          ))}
        </div>
      )}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: '10px' }}>
        {projectFacts(data).map(([k, v]) => (
          <div key={k} className="kf">
            <span className="k">{k}</span>
            <span className="v">{v}</span>
          </div>
        ))}
      </div>
      {amenities.length > 0 && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
          <h3 className="h3" style={{ fontSize: '20px' }}>
            Amenities
          </h3>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
            {amenities.map((a) => (
              <span key={a} className="amen-chip">
                <Check />
                {a}
              </span>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

/** Construction: the building graphic filled floor by floor, progress, the seven milestones, site updates, follow. */
export function ConstructionPane({ data }: { data: ProjectPageData }) {
  const p = data.project;
  const c = constructionView(data);
  return (
    <div {...paneProps('cons')}>
      <div style={HEAD_STYLE}>
        <span className="kicker">Construction</span>
        <h2 className="h3" style={H2_STYLE}>
          {c.title}
        </h2>
        <p className="t-body" style={NOTE_STYLE}>
          {c.note}
        </p>
      </div>
      <div className="cons">
        <div className="bld" aria-hidden="true">
          {c.floors.map((f, i) => (
            <span key={i} className={f.cls} style={{ animationDelay: `${f.delay}s` }} />
          ))}
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: '12px', paddingBottom: '6px' }}>
          <div className="prow" style={{ fontSize: '14px' }}>
            <span>Overall progress</span>
            <b>{`${p.progress}%`}</b>
          </div>
          <div
            className={p.progress === 100 ? 'pbar ok' : 'pbar'}
            style={{ '--p': `${p.progress}%`, height: '12px' } as CSSProperties}
            role="progressbar"
            aria-valuenow={p.progress}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-label="Overall construction progress"
          >
            <i />
          </div>
          <span className="mini">{c.floorText}</span>
        </div>
      </div>
      {c.milestones.length > 0 && (
        <ol className="mile">
          {c.milestones.map((m) => (
            <li key={m.label} className={m.cls || undefined}>
              <span className="dt">{m.icon}</span>
              <span className="mt">
                <b>{m.label}</b>
                <span>{m.description}</span>
              </span>
              <span className="md">{m.date}</span>
            </li>
          ))}
        </ol>
      )}
      {data.updates.length > 0 && (
        <section className="panel" aria-labelledby="upd-h" style={{ gap: '6px' }}>
          <h3 id="upd-h" className="h3" style={{ fontSize: '20px' }}>
            Site updates
          </h3>
          <div>
            {data.updates.map((u, i) => (
              <div key={i} className="upd">
                <span className="ud">{u.date}</span>
                <span className="t-ink2" style={{ fontSize: '15px', lineHeight: '1.6' }}>
                  {u.text}
                </span>
                {u.photos && (
                  <span data-qa-extra="update-photos" style={UPDATE_PHOTOS}>
                    {u.photos.map((p, k) => (
                      <MediaImage key={k} media={p} alt={p.alt} sizes="160px" loading="lazy" style={UPDATE_PHOTO} />
                    ))}
                  </span>
                )}
              </div>
            ))}
          </div>
        </section>
      )}
      <FollowUpdates />
    </div>
  );
}

/** Location: the street map at the project's place (src/components/site/location-map.tsx) and the typical drive times. */
export function LocationPane({ data }: { data: ProjectPageData }) {
  const p = data.project;
  const nearby = NEARBY.flatMap(([key, label, icon]) => {
    const minutes = data.nearby[key];
    return minutes === undefined ? [] : [{ label, icon, minutes }];
  });
  return (
    <div {...paneProps('loc')}>
      <div style={HEAD_STYLE}>
        <span className="kicker">Location</span>
        <h2 className="h3" style={H2_STYLE}>
          {`${p.area}, Addis Ababa`}
        </h2>
        <p className="t-body" style={{ margin: '0', lineHeight: '1.75' }}>
          The exact plot location is shared when you book a site visit. Drive times are typical off-peak estimates.
        </p>
      </div>
      {p.map && <ProjectLocationMap name={p.name} area={p.area} place={p.map} />}
      {nearby.length > 0 && (
        <div className="nearby">
          {nearby.map((n) => (
            <div key={n.label}>
              <span className="ic">
                <svg
                  width="18"
                  height="18"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.8"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <path d={n.icon} />
                </svg>
              </span>
              <span>
                <b>{`${n.minutes} min`}</b>
                <span>{n.label}</span>
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/** Brochure: the cover, what is inside, and the form gated by WhatsApp or email. */
export function BrochurePane({ data }: { data: ProjectPageData }) {
  const p = data.project;
  const row: CSSProperties = { display: 'flex', gap: '10px', alignItems: 'center' };
  return (
    <div {...paneProps('bro')}>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '40px', alignItems: 'center' }}>
        <div className="brc" style={{ flex: '0 1 280px' }}>
          {p.image && <MediaImage media={p.image} alt="" sizes="300px" loading="lazy" />}
          <div className="bt">
            <span>Galaxy Star · Brochure 2027</span>
            <b>{p.name}</b>
          </div>
        </div>
        <div style={{ flex: '1 1 320px', minWidth: '0', display: 'flex', flexDirection: 'column', gap: '16px' }}>
          <span className="kicker">Brochure</span>
          <h2 className="h3" style={H2_STYLE}>
            {`Everything about ${p.name} in one PDF.`}
          </h2>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
            <span style={row}>
              <span className="tick">✓</span>
              {`Floor plans for all ${data.units.length} unit types`}
            </span>
            <span style={row}>
              <span className="tick">✓</span>
              Specifications, finishes and site plan
            </span>
            <span style={row}>
              <span className="tick">✓</span>
              Payment plans in ETB and USD
            </span>
            <span style={row}>
              <span className="tick">✓</span>
              Construction timeline and handover terms
            </span>
          </div>
          <BrochureForm />
          <span className="mini">PDF · 24 pages · sent instantly</span>
        </div>
      </div>
    </div>
  );
}

/** "You might also like": three other projects that are not sold out, the same type first. */
export function Similar({ data, locale }: { data: ProjectPageData; locale: Locale }) {
  if (!data.similar.length) return null;
  return (
    <section
      style={{ display: 'flex', flexDirection: 'column', gap: '16px', marginTop: '56px' }}
      aria-labelledby="sim-h"
    >
      <h2 id="sim-h" className="h3" style={{ fontSize: '20px' }}>
        You might also like
      </h2>
      <div className="sim">
        {data.similar.map((m) => {
          const [status, statusCls] = PROJECT_STATUS_TEXT[m.status];
          return (
            <ChromeLink key={m.slug} className="simc" href={localizeHref(projectHref(m.slug), locale)}>
              {m.image && <MediaImage media={m.image} alt="" sizes="(max-width: 700px) 100vw, 320px" loading="lazy" />}
              <span className={statusCls}>{status}</span>
              <b>{m.name}</b>
              <span className="sub">{`${m.area} · ${m.from}`}</span>
            </ChromeLink>
          );
        })}
      </div>
    </section>
  );
}

/** The panel under the enquiry form: the sales gallery's address and hours (placeholders until the client's). */
export function SalesGallery({ contact }: { contact: ContactSettings }) {
  return (
    <div className="panel" style={{ marginTop: '14px', padding: '18px', gap: '8px' }}>
      <strong style={{ fontSize: '14px' }}>Sales gallery</strong>
      <span className="t-muted" style={{ fontSize: '13px', lineHeight: '1.6' }}>
        {`${contact.address}, Addis Ababa · ${contact.hours}`}
        <br />
        Show apartments and material samples on site.
      </span>
    </div>
  );
}
