'use client';
/** @jsxImportSource @/lib/copy */
// The results (Projects.dc.html `#results`): the summary, the active-filter chips with "Clear all", the grid or map
// view (the design's illustrative map: area labels and a pin per project at its map position; hovering a card
// highlights its pin and the other way round), "Show more projects", and the empty state.
import { ChromeLink } from '@/components/site/chrome/chrome-link';
import { localizeHref } from '@/lib/site/l10n';
import { projectHref } from '@/lib/site/project-query';
import { PROJECT_STATUS_TEXT, projectsSummary } from '@/lib/site/project-search';
import { StreetMap } from '@/components/site/street-map';
import { APPROX_NOTE } from '@/lib/site/geo';
import { ProjectCard } from './project-card';
import { useProjects } from './state';

export function Results() {
  const p = useProjects();
  const { filters: f, results } = p;
  const isMap = f.view === 'map';
  const shown = isMap ? results : results.slice(0, p.shown);
  const pinned = isMap ? results.filter((r) => r.map) : [];
  const noneSaved = !Object.keys(p.saved).some((k) => p.saved[k]);
  return (
    <section id="results" className="sec" style={{ paddingTop: '32px' }}>
      <div className="wrap wide" style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            gap: '12px 20px',
            alignItems: 'center',
            justifyContent: 'space-between',
          }}
        >
          <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
            <h2
              className="disp"
              style={{ margin: '0', fontSize: 'clamp(22px, 2.2vw, 30px)', fontWeight: '400' }}
              aria-live="polite"
            >
              {projectsSummary(results.length, f.status)}
            </h2>
            <span className="mini">{`${p.criteria} · tick “Compare” on up to 3 projects`}</span>
          </div>
          <a className="lnk" href="#record" style={{ fontSize: '14px' }}>
            See our delivery record →
          </a>
        </div>
        {p.chips.length > 0 && (
          <div className="fchips" aria-label="Active filters">
            {p.chips.map((c) => (
              <span key={c.key} className="fchip">
                {c.label}
                <button type="button" onClick={() => p.clearChip(c)} aria-label={`Remove filter ${c.label}`}>
                  <svg
                    width="12"
                    height="12"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="3"
                    strokeLinecap="round"
                    aria-hidden="true"
                  >
                    <path d="M6 6l12 12M18 6L6 18" />
                  </svg>
                </button>
              </span>
            ))}
            <button
              type="button"
              className="lnk"
              onClick={p.clearAll}
              style={{ background: 'none', border: '0', cursor: 'pointer', fontSize: '13px' }}
            >
              Clear all
            </button>
          </div>
        )}
        {results.length > 0 && (
          <>
            <div className={isMap ? 'mapv' : undefined}>
              {isMap && (
                <StreetMap
                  className="mapbox"
                  label="Map of projects"
                  role="region"
                  points={pinned.map((r) => ({ id: r.id, lat: r.map!.lat, lng: r.map!.lng }))}
                  note={pinned.some((r) => r.map!.approx) ? APPROX_NOTE : undefined}
                  renderPin={(id) => {
                    const r = pinned.find((x) => x.id === id);
                    if (!r) return null;
                    return (
                      <ChromeLink
                        href={localizeHref(projectHref(r.slug), p.locale)}
                        className={`ppin${p.hover === r.id ? ' on' : ''}${r.status === 'sold_out' ? ' rs' : ''}`}
                        onMouseEnter={() => p.setHover(r.id)}
                        onMouseLeave={() => {
                          if (p.hover) p.setHover('');
                        }}
                        aria-label={`${r.name}, ${PROJECT_STATUS_TEXT[r.status][0]}`}
                      >
                        {r.map!.label}
                      </ChromeLink>
                    );
                  }}
                />
              )}
              <div className={f.view === 'list' ? 'res-list' : 'res-grid'}>
                {shown.map((r) => (
                  <ProjectCard key={r.id} project={r} />
                ))}
              </div>
            </div>
            {!isMap && results.length > p.shown && (
              <div
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  gap: '10px',
                  paddingTop: '8px',
                }}
              >
                <span className="mini">{`Showing ${shown.length} of ${results.length}`}</span>
                <button type="button" className="btn btn-ghost" onClick={p.loadMore}>
                  Show more projects
                </button>
              </div>
            )}
          </>
        )}
        {results.length === 0 && (
          <div className="empty">
            <span className="ico">
              <svg
                width="24"
                height="24"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
                aria-hidden="true"
              >
                <circle cx="11" cy="11" r="7" />
                <path d="M20 20l-4-4M8 11h6" />
              </svg>
            </span>
            <h3 className="h3" style={{ fontSize: '22px' }}>
              {p.savedOnly && noneSaved
                ? 'You have not saved any projects yet.'
                : 'No current project matches all of that.'}
            </h3>
            <p className="t-body" style={{ margin: '0', maxWidth: '520px', lineHeight: '1.7' }}>
              {p.savedOnly && noneSaved
                ? 'Tap the heart on any project to keep it here. Saved projects stay on this device, and you can ask for monthly construction updates on each one.'
                : 'New projects launch every year. Join the launch list with these preferences and you will hear first when one fits.'}
            </p>
            <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap', justifyContent: 'center' }}>
              <a className="btn btn-gold" href="#launch">
                Join the launch list
              </a>
              <button type="button" className="btn btn-ghost" onClick={p.clearAll}>
                Clear filters
              </button>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
