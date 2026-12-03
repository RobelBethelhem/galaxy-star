'use client';
/** @jsxImportSource @/lib/copy */
// EN/አማ switch (Main.dc.html `div.lang`: `enCls`/`amCls`, `toEn`/`toAm`): opens the same page in the other language
// (`/x` ↔ `/am/x`, query and hash kept) with a client-side navigation, so the theme and scroll position stay.
import { useRouter } from 'next/navigation';
import { switchLocaleHref, type Locale } from '@/lib/site/l10n';

export function LangSwitch({ locale }: { locale: Locale }) {
  const router = useRouter();
  const go = (target: Locale) => {
    if (target === locale) return;
    const { pathname, search, hash } = window.location;
    router.push(switchLocaleHref(pathname, search, hash, target), { scroll: false });
  };
  return (
    <div className="lang" role="group" aria-label="Language">
      <button type="button" className={locale === 'en' ? 'on' : ''} onClick={() => go('en')} aria-label="English">
        EN
      </button>
      <button type="button" className={locale === 'am' ? 'on' : ''} onClick={() => go('am')} aria-label="Amharic">
        አማ
      </button>
    </div>
  );
}
