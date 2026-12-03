'use client';
/** @jsxImportSource @/lib/copy */
// One project card (Projects.dc.html `shownList` item): photo, status, saved-project heart, compare tick, type · area,
// name and tagline, progress, "From" / "Units left" / handover, unit types, and the two actions. The photo, "Explore
// project" and the gold button open the project's own page (/projects/<slug>; the gold button at its enquiry panel),
// where the design opened its full-screen view.
import type { CSSProperties } from 'react';
import { ChromeLink } from '@/components/site/chrome/chrome-link';
import { MediaImage } from '@/components/site/media-image';
import { HEART_PATH } from '@/components/site/properties/listing-card';
import { localizeHref } from '@/lib/site/l10n';
import { projectHref, projectSectionHref } from '@/lib/site/project-query';
import {
  fromText,
  handoverKey,
  progressRow,
  projectCtaText,
  projectPhotoAlt,
  PROJECT_STATUS_TEXT,
  PROJECT_TYPE_LABEL,
  unitsLeftText,
  type ProjectSummary,
} from '@/lib/site/project-search';
import { useProjects } from './state';

export function ProjectCard({ project: p }: { project: ProjectSummary }) {
  const s = useProjects();
  const saved = !!s.saved[p.id];
  const comparing = s.compare.includes(p.id);
  const [status, statusCls] = PROJECT_STATUS_TEXT[p.status];
  const progress = progressRow(p);
  const href = localizeHref(projectHref(p.slug), s.locale);
  const onMap = s.filters.view === 'map';
  return (
    <article
      className={s.hover === p.id ? 'card hl' : 'card'}
      onMouseEnter={onMap ? () => s.setHover(p.id) : undefined}
      onMouseLeave={() => {
        if (s.hover) s.setHover('');
      }}
    >
      {/* The list view's photo takes the card's height (gs-web.css `.res-list .card .cimg`). */}
      <div className="cimg" style={s.filters.view === 'list' ? undefined : { height: '260px' }}>
        <ChromeLink className="cimg-btn" href={href} aria-label={`Explore ${p.name}`}>
          {p.image && (
            <MediaImage
              media={p.image}
              alt={projectPhotoAlt(p)}
              sizes="(max-width: 760px) 100vw, 560px"
              loading="lazy"
            />
          )}
        </ChromeLink>
        <span className={statusCls} style={{ position: 'absolute', top: '14px', left: '14px' }}>
          {status}
        </span>
        <button
          type="button"
          className={saved ? 'heart on' : 'heart'}
          onClick={() => s.toggleSaved(p.id)}
          aria-label={`${saved ? 'Remove' : 'Save'} ${p.name}`}
          aria-pressed={saved}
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
            <path d={HEART_PATH} />
          </svg>
        </button>
        <button
          type="button"
          className={comparing ? 'cmpk on' : 'cmpk'}
          onClick={() => s.toggleCompare(p.id)}
          aria-pressed={comparing}
          // The visible "Compare" starts the name (WCAG 2.5.3); the design's "Add … to comparison" did not.
          aria-label={`Compare ${p.name}`}
          style={{ top: 'auto', bottom: '12px' }}
        >
          <span className="bx" aria-hidden="true">
            {comparing ? '✓' : ''}
          </span>
          Compare
        </button>
        <span className="typeb">{`${PROJECT_TYPE_LABEL[p.type]} · ${p.area}`}</span>
      </div>
      {/* In the list view the text takes the wider share of the row, as the Properties page's `.cbody` does. */}
      <div
        style={{
          padding: '20px',
          display: 'flex',
          flexDirection: 'column',
          gap: '14px',
          flex: s.filters.view === 'list' ? '1.4 1 360px' : '1',
        }}
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
          <h3 className="h3" style={{ fontSize: '20px' }}>
            {p.name}
          </h3>
          <span className="t-muted" style={{ fontSize: '13px' }}>
            {p.tagline}
          </span>
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
          <div className="prow">
            <span>{progress.label}</span>
            <b>{progress.value}</b>
          </div>
          <div
            className={p.progress === 100 ? 'pbar ok' : 'pbar'}
            style={{ '--p': `${p.progress}%` } as CSSProperties}
            role="progressbar"
            aria-valuenow={p.progress}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-label="Construction progress"
          >
            <i />
          </div>
        </div>
        <div className="pj-meta">
          <div>
            <span>From</span>
            <b>{fromText(p)}</b>
          </div>
          <div>
            <span>Units left</span>
            <b>{unitsLeftText(p)}</b>
          </div>
          <div>
            <span>{handoverKey(p)}</span>
            <b>{p.handover}</b>
          </div>
        </div>
        <div className="uchips">
          {p.unitTypes.map((u) => (
            <span key={u.label} className="uchip">
              {u.label}
            </span>
          ))}
        </div>
        <div className="rule" style={{ display: 'flex', gap: '8px', marginTop: 'auto' }}>
          <ChromeLink className="btn btn-ghost btn-sm" href={href} style={{ flex: '1' }}>
            Explore project
          </ChromeLink>
          <ChromeLink
            className="btn btn-gold btn-sm"
            href={localizeHref(projectSectionHref(p.slug, 'enquire'), s.locale)}
            style={{ flex: '1' }}
          >
            {projectCtaText(p)}
          </ChromeLink>
        </div>
      </div>
    </article>
  );
}
