'use client';
/** @jsxImportSource @/lib/copy */
// Compare up to three projects (Projects.dc.html `.cmp-tray` and the "Compare projects" dialog): location, type,
// starting price, handover, progress, units left, unit types, payment plan, parking and highlights, with ★ on the best
// value of a row (`cmpRows`, src/lib/site/project-search.ts). Its buttons open the projects' pages.
import { useRef } from 'react';
import { ChromeLink } from '@/components/site/chrome/chrome-link';
import { MediaImage } from '@/components/site/media-image';
import { useDialog } from '@/components/site/properties/use-dialog';
import { localizeHref } from '@/lib/site/l10n';
import { projectHref, projectSectionHref } from '@/lib/site/project-query';
import {
  projectCompareRows,
  projectCtaText,
  PROJECT_STATUS_TEXT,
  type ProjectSummary,
} from '@/lib/site/project-search';
import { useProjects } from './state';

function useCompared(): ProjectSummary[] {
  const p = useProjects();
  return p.compare.flatMap((id) => p.data.projects.filter((x) => x.id === id));
}

export function CompareTray() {
  const p = useProjects();
  const list = useCompared();
  if (!list.length) return null;
  return (
    <div className="cmp-tray" role="region" aria-label="Projects to compare">
      <span className="ths">
        {list.map((x) => (x.image ? <MediaImage key={x.id} media={x.image} alt={x.name} sizes="40px" /> : null))}
      </span>
      <span style={{ fontWeight: '800', fontSize: '14px', whiteSpace: 'nowrap' }}>{`${list.length} of 3`}</span>
      <button type="button" className="btn btn-gold btn-sm" onClick={p.openCompare}>
        {list.length < 2 ? 'Add one more' : 'Compare now'}
      </button>
      <button type="button" className="icon-btn" onClick={p.clearCompare} aria-label="Clear comparison">
        <svg
          width="16"
          height="16"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          aria-hidden="true"
        >
          <path d="M6 6l12 12M18 6L6 18" />
        </svg>
      </button>
    </div>
  );
}

export function CompareDialog() {
  const p = useProjects();
  const list = useCompared();
  if (!p.compareOpen || list.length < 2) return null;
  return <Table list={list} />;
}

function Table({ list }: { list: ProjectSummary[] }) {
  const p = useProjects();
  const ref = useRef<HTMLDivElement>(null);
  useDialog(ref, p.closeCompare, '.box2 .icon-btn');
  const columns = { gridTemplateColumns: `130px repeat(${list.length}, minmax(0, 1fr))` };
  const rows = projectCompareRows(list, new Date().getFullYear());
  return (
    <div ref={ref} className="mdl" role="dialog" aria-modal="true" aria-label="Compare projects">
      <button type="button" className="scrim" tabIndex={-1} aria-label="Close" onClick={p.closeCompare} />
      <div className="box2 wide" data-lenis-prevent="1">
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: '12px', alignItems: 'center' }}>
          <strong className="disp" style={{ fontSize: '22px', fontWeight: '400' }}>
            Compare projects
          </strong>
          <button type="button" className="icon-btn" aria-label="Close" onClick={p.closeCompare}>
            <svg
              width="18"
              height="18"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              aria-hidden="true"
            >
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
          </button>
        </div>
        <div className="cmp-wrap">
          <div className="tbl" style={{ minWidth: '640px' }}>
            <div className="trow" style={{ ...columns, alignItems: 'start', borderBottom: '0' }}>
              <span />
              {list.map((x) => {
                const [status, statusCls] = PROJECT_STATUS_TEXT[x.status];
                return (
                  <div key={x.id} style={{ display: 'flex', flexDirection: 'column', gap: '8px', minWidth: '0' }}>
                    {x.image && (
                      <MediaImage
                        media={x.image}
                        alt=""
                        sizes="(max-width: 760px) 50vw, 300px"
                        style={{
                          width: '100%',
                          height: '120px',
                          objectFit: 'cover',
                          borderRadius: '14px',
                          display: 'block',
                        }}
                      />
                    )}
                    <strong style={{ fontSize: '15px' }}>{x.name}</strong>
                    <span className={statusCls} style={{ alignSelf: 'flex-start' }}>
                      {status}
                    </span>
                  </div>
                );
              })}
            </div>
            {rows.map((row) => (
              <div key={row.label} className="trow" style={columns}>
                <span className="k">{row.label}</span>
                {row.cells.map((c, i) => (
                  <span key={list[i]!.id} className={c.best ? 'best' : undefined}>
                    {c.value}
                  </span>
                ))}
              </div>
            ))}
            <div className="trow tf" style={columns}>
              <span />
              {list.map((x) => (
                <span key={x.id} style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                  <ChromeLink
                    className="btn btn-gold btn-sm"
                    href={localizeHref(projectSectionHref(x.slug, 'enquire'), p.locale)}
                  >
                    {projectCtaText(x)}
                  </ChromeLink>
                  <ChromeLink className="btn btn-ghost btn-sm" href={localizeHref(projectHref(x.slug), p.locale)}>
                    Explore
                  </ChromeLink>
                </span>
              ))}
            </div>
          </div>
        </div>
        <span className="mini">
          ★ marks the best value in each row. Prices are starting prices for available units.
        </span>
      </div>
    </div>
  );
}
