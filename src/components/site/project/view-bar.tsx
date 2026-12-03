'use client';
/** @jsxImportSource @/lib/copy */
// The view's top bar (Projects.dc.html `.pv-bar`): back to the projects, "Projects / type / area" and the name, the
// saved-project heart, "+ Compare" (desktop), the gold button by status ("Book a site visit", "Join launch list",
// "Notify me": it switches the enquiry panel to that mode) and close. Back and close are links to the Projects list
// (site/list-return.ts: back to the list as the visitor left it, else /projects).
import { ChromeLink } from '@/components/site/chrome/chrome-link';
import { CurrencySelect } from '@/components/site/chrome/currency-select';
import { PROJECT_TYPE_LABEL } from '@/lib/site/project-search';
import { topCta } from '@/lib/site/project-page';
import { toggleComparedProject, useComparedProjects } from '../projects/compare-store';
import { projectsListReturn } from '../projects/list-return';
import { toggleSavedProject, useSavedProjects } from '../projects/saved-projects';
import { useProjectView } from './state';

export function ViewBar() {
  const v = useProjectView();
  const p = v.data.project;
  const back = projectsListReturn.useBackToList(v.locale);
  const saved = !!useSavedProjects()[p.id];
  const comparing = useComparedProjects().includes(p.id);
  return (
    <div className="pv-bar">
      <div style={{ display: 'flex', alignItems: 'center', gap: '12px', minWidth: '0' }}>
        <ChromeLink className="icon-btn" href={back.href} onClick={back.onClick} aria-label="Back to all projects">
          <svg
            width="18"
            height="18"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M19 12H5M11 6l-6 6 6 6" />
          </svg>
        </ChromeLink>
        <span style={{ display: 'flex', flexDirection: 'column', gap: '2px', minWidth: '0' }}>
          <span className="mini">{`Projects / ${PROJECT_TYPE_LABEL[p.type]} / ${p.area}`}</span>
          <strong style={{ fontSize: '15px', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
            {p.name}
          </strong>
        </span>
      </div>
      <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
        <CurrencySelect wideOnly />
        <button
          type="button"
          className={saved ? 'heart on' : 'heart'}
          onClick={() => toggleSavedProject(p.id)}
          aria-label={`${saved ? 'Remove' : 'Save'} ${p.name}`}
          aria-pressed={saved}
          style={{ position: 'static' }}
        >
          <svg
            width="18"
            height="18"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z" />
          </svg>
        </button>
        <button
          type="button"
          className={comparing ? 'fbtn hide-m on' : 'fbtn hide-m'}
          onClick={() => toggleComparedProject(p.id)}
          aria-pressed={comparing}
        >
          {comparing ? '✓ In comparison' : '+ Compare'}
        </button>
        <button type="button" className="btn btn-gold btn-sm" onClick={v.ctaTop}>
          {topCta(p.status).label}
        </button>
        <ChromeLink className="icon-btn" href={back.href} onClick={back.onClick} aria-label="Close project">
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
        </ChromeLink>
      </div>
    </div>
  );
}
