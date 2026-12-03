'use client';
/** @jsxImportSource @/lib/copy */
// The article page's small islands (Insights.dc.html's reader: `copyLink`/`copyTxt`, `closeRd`):
// - ArticleShare: one provider around the sheet (a context renders no DOM) holding the copy confirmation, which both
//   "Copy link" buttons show (the bar's and the one under the article), as the design's `copied` did. It also gives
//   the sheet focus on load, so the keyboard scrolls it (sheet-focus.ts).
// - CopyLinkButton: copies the page's canonical URL (SITE_URL) to the clipboard, then reads "✓ Link copied". The
//   design showed that whatever happened; here it only shows once the clipboard took the link.
// - ListLink: the bar's back and close controls, links to the Insights list (back to it as the visitor left it, when
//   they came from it: list-return.ts).
import { createContext, use, useCallback, useMemo, useState, type ReactNode } from 'react';
import { ChromeLink } from '@/components/site/chrome/chrome-link';
import type { Locale } from '@/lib/site/l10n';
import { insightsListReturn } from '../insights/list-return';
import { useSheetFocus } from '../sheet-focus';

type ShareState = { copied: boolean; copy: () => void };

const Ctx = createContext<ShareState | null>(null);

export function ArticleShare({ url, children }: { url: string; children: ReactNode }) {
  const [copied, setCopied] = useState(false);
  useSheetFocus();
  const copy = useCallback(() => {
    // The Clipboard API needs a secure context (production is HTTPS; localhost counts as secure).
    navigator.clipboard?.writeText(url).then(
      () => setCopied(true),
      () => {
        // Refused (no permission, document not focused): the label stays "Copy link".
      },
    );
  }, [url]);
  const value = useMemo(() => ({ copied, copy }), [copied, copy]);
  return <Ctx value={value}>{children}</Ctx>;
}

/** The design's `fbtn` "Copy link" / "✓ Link copied"; `children` go before the label (the bar's link icon). */
export function CopyLinkButton({ className, children }: { className: string; children?: ReactNode }) {
  const share = use(Ctx);
  return (
    <button type="button" className={className} onClick={share?.copy}>
      {children}
      {share?.copied ? '✓ Link copied' : 'Copy link'}
    </button>
  );
}

/** A link back to the Insights list (`a.icon-btn`; the design's `button.icon-btn` closed the reader over it). */
export function ListLink({ locale, label, children }: { locale: Locale; label: string; children: ReactNode }) {
  const back = insightsListReturn.useBackToList(locale);
  return (
    <ChromeLink className="icon-btn" href={back.href} onClick={back.onClick} aria-label={label}>
      {children}
    </ChromeLink>
  );
}
