import { describe, expect, it } from 'vitest';
import { hrefFor, localeOfPath, localizeHref, pickL10n, stripLocale, switchLocaleHref } from '../../src/lib/site/l10n';

describe('locale helpers', () => {
  it('localises English routes for Amharic', () => {
    expect(localizeHref('/', 'am')).toBe('/am');
    expect(localizeHref('/properties?type=villa', 'am')).toBe('/am/properties?type=villa');
    expect(localizeHref('/#contact', 'am')).toBe('/am#contact');
    expect(localizeHref('/?x=1', 'am')).toBe('/am?x=1');
    expect(localizeHref('/projects/sarbet-heights', 'en')).toBe('/projects/sarbet-heights');
  });

  it('leaves hashes, external URLs and already localised routes alone', () => {
    expect(localizeHref('#contact', 'am')).toBe('#contact');
    expect(localizeHref('https://example.com/x', 'am')).toBe('https://example.com/x');
    expect(localizeHref('//cdn.example.com/x', 'am')).toBe('//cdn.example.com/x');
    expect(localizeHref('mailto:a@b.c', 'am')).toBe('mailto:a@b.c');
    expect(localizeHref('/am/about', 'am')).toBe('/am/about');
  });

  it('switches the same page between languages', () => {
    expect(switchLocaleHref('/', '', '', 'am')).toBe('/am');
    expect(switchLocaleHref('/am', '', '', 'en')).toBe('/');
    expect(switchLocaleHref('/properties', '?type=villa', '#results', 'am')).toBe('/am/properties?type=villa#results');
    expect(switchLocaleHref('/am/about', '', '#story', 'en')).toBe('/about#story');
    expect(stripLocale('/am/insights/x')).toBe('/insights/x');
    expect(stripLocale('/amharic')).toBe('/amharic');
    expect(localeOfPath('/am')).toBe('am');
    expect(localeOfPath('/amharic')).toBe('en');
  });

  it('shortens links to sections of the current page to #hash, as the designs do', () => {
    expect(hrefFor('/#contact', 'en', '/')).toBe('#contact');
    expect(hrefFor('/#contact', 'am', '/')).toBe('#contact');
    expect(hrefFor('/#contact', 'en', '/about')).toBe('/#contact');
    expect(hrefFor('/#contact', 'am', '/about')).toBe('/am#contact');
    expect(hrefFor('/about#story', 'en', '/about')).toBe('#story');
    expect(hrefFor('/properties?type=villa', 'am', '/properties')).toBe('/am/properties?type=villa');
  });

  it('picks the Amharic text with an English fallback', () => {
    expect(pickL10n({ en: 'About', am: 'ስለ እኛ' }, 'am')).toBe('ስለ እኛ');
    expect(pickL10n({ en: 'About' }, 'am')).toBe('About');
    expect(pickL10n({ en: 'About', am: 'ስለ እኛ' }, 'en')).toBe('About');
    expect(pickL10n(null, 'en')).toBe('');
  });
});
