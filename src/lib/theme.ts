/**
 * Theme handling. Both surfaces put the theme class on the same root element as the designs:
 * website `gs dark|light` (rootCls in Main.dc.html), CRM `crm` / `crm light` (rootCls in the Crm*.dc.html files).
 *
 * The public pages are static, so the server always renders the default (dark). A tiny inline script, placed as the
 * root element's first child, applies the visitor's saved choice before the first paint (no flash). The CRM is
 * rendered per request, so it reads its cookie on the server instead.
 */
export const SITE_THEME_KEY = 'gs-theme';
export const CRM_THEME_COOKIE = 'crm-theme';

export type Theme = 'dark' | 'light';

/** Runs synchronously while the page is parsed; `document.currentScript.parentElement` is the `.gs` root. */
export const SITE_THEME_SCRIPT = `try{if(localStorage.getItem('${SITE_THEME_KEY}')==='light'){var r=document.currentScript.parentElement;r.classList.remove('dark');r.classList.add('light')}}catch(e){}`;
