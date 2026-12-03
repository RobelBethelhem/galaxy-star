// The shared website chrome (src/components/site/chrome): mega menu keyboard support, the phone drawer, the theme
// (persistence, no flash, client-side navigation), the language switch and the desktop-only motion layer.
import { expect, test, type Page } from '@playwright/test';

/** React has hydrated the chrome's islands (it attaches its props to their DOM nodes). */
async function hydrated(page: Page) {
  await page.waitForFunction(() =>
    ['header.hdr nav.nav-main', 'header.hdr .menu-btn', '#mnav'].every((s) => {
      const el = document.querySelector(s);
      return !!el && Object.keys(el).some((k) => k.startsWith('__reactProps'));
    }),
  );
}

const item = (n: number) => `header.hdr .nav > div.nv:nth-of-type(${n})`;
const focusedText = (page: Page) => page.evaluate(() => document.activeElement?.textContent?.trim() ?? '');
/** The root element's theme (it also gets `io` on desktops, from the motion layer). */
const DARK = /^gs dark( io)?$/;
const LIGHT = /^gs light( io)?$/;

test.describe('mega menu', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/');
    await hydrated(page);
  });

  test('opens on focus; arrow keys move through the panel and between items; Escape closes', async ({ page }) => {
    const properties = page.locator(`${item(1)} > a.nv-t`);
    await properties.focus();
    await expect(page.locator(`${item(1)} > .mega`)).toBeVisible();

    await page.keyboard.press('ArrowDown');
    await expect.poll(() => focusedText(page)).toMatch(/^Apartments/);
    await page.keyboard.press('ArrowDown');
    await expect.poll(() => focusedText(page)).toMatch(/^Villas/);
    await page.keyboard.press('ArrowUp');
    await page.keyboard.press('ArrowUp'); // wraps to the last link: the photo card
    await expect.poll(() => focusedText(page)).toMatch(/^18 listings/);
    await page.keyboard.press('Home');
    await expect.poll(() => focusedText(page)).toMatch(/^Apartments/);

    await page.keyboard.press('Escape');
    await expect(page.locator(`${item(1)} > .mega`)).toBeHidden();
    await expect(properties).toBeFocused();
    await expect(page.locator('header.hdr nav.nav-main')).toHaveClass('nav-main shut');

    await page.keyboard.press('ArrowDown'); // reopens from the trigger
    await expect(page.locator(`${item(1)} > .mega`)).toBeVisible();
    await expect.poll(() => focusedText(page)).toMatch(/^Apartments/);

    await page.keyboard.press('ArrowRight'); // from inside a panel to the next top-level item
    await expect(page.locator(`${item(2)} > a.nv-t`)).toBeFocused();
    await expect(page.locator(`${item(2)} > .mega`)).toBeVisible();
    await expect(page.locator(`${item(1)} > .mega`)).toBeHidden();
    await page.keyboard.press('ArrowRight');
    await expect.poll(() => focusedText(page)).toBe('Diaspora & Investment');
    await page.keyboard.press('ArrowLeft');
    await page.keyboard.press('ArrowLeft');
    await page.keyboard.press('ArrowLeft'); // wraps from the first item to the last
    await expect.poll(() => focusedText(page)).toBe('Contact');
    await page.keyboard.press('ArrowRight');
    await expect(properties).toBeFocused();
    await page.keyboard.press('ArrowUp'); // ArrowUp on a trigger opens it at the last link
    await expect.poll(() => focusedText(page)).toMatch(/^18 listings/);
  });

  test('Escape closes the panel and Tab to the next item opens that one', async ({ page }) => {
    await page.locator(`${item(1)} > a.nv-t`).focus();
    await page.keyboard.press('Escape');
    await expect(page.locator(`${item(1)} > .mega`)).toBeHidden();
    await page.keyboard.press('Tab'); // the closed panel's links are skipped
    await expect(page.locator(`${item(2)} > a.nv-t`)).toBeFocused();
    await expect(page.locator(`${item(2)} > .mega`)).toBeVisible();
  });

  test('opens on hover, closes after a click inside it until the pointer leaves, and on Escape', async ({ page }) => {
    const mega = page.locator(`${item(1)} > .mega`);
    await page.hover(`${item(1)} > a.nv-t`);
    await expect(mega).toBeVisible();
    // "Virtual walk-through" is a section of this page (#walk): no navigation.
    await mega.getByRole('link', { name: /Virtual walk-through/ }).click();
    await expect(mega).toBeHidden();
    await page.mouse.move(700, 600); // leave the nav
    await expect(page.locator('header.hdr nav.nav-main')).toHaveClass('nav-main');
    await page.hover(`${item(1)} > a.nv-t`);
    await expect(mega).toBeVisible();
    await page.keyboard.press('Escape'); // dismisses a hover-opened panel too
    await expect(mega).toBeHidden();
  });

  test('links use real routes, never data-go', async ({ page }) => {
    await expect(page.locator('[data-go]')).toHaveCount(0);
    const hrefs = await page.locator(`${item(1)} .mega a`).evaluateAll((as) => as.map((a) => a.getAttribute('href')));
    expect(hrefs).toContain('/properties?type=villa');
    expect(hrefs).toContain('/properties?area=bole');
    expect(hrefs).toContain('#walk');
    await expect(page.locator(`${item(2)} .mega a.mf`)).toHaveAttribute('href', '/projects/summit-park-residences');
  });
});

test.describe('phone drawer', () => {
  test.use({ viewport: { width: 800, height: 900 } });

  test.beforeEach(async ({ page }) => {
    await page.goto('/');
    await hydrated(page);
  });

  test('opens from the menu button, traps focus, closes on Escape and returns focus', async ({ page }) => {
    const button = page.locator('header.hdr .menu-btn');
    await expect(button).toHaveAttribute('aria-expanded', 'false');
    await button.click();
    await expect(page.locator('#mnav')).toHaveClass('mnav open');
    await expect(button).toHaveAttribute('aria-expanded', 'true');
    await expect(page.locator('#mnav .panel button[aria-label="Close menu"]')).toBeFocused();
    expect(await page.evaluate(() => document.documentElement.style.overflow)).toBe('hidden');

    // Shift+Tab from the first control wraps to the last one, inside the dialog.
    await page.locator('#mnav .panel a.brand').focus();
    await page.keyboard.press('Shift+Tab');
    expect(await page.evaluate(() => document.querySelector('#mnav .panel')!.contains(document.activeElement))).toBe(
      true,
    );
    await expect.poll(() => focusedText(page)).toBe('WhatsApp an advisor');
    await page.keyboard.press('Tab');
    await expect(page.locator('#mnav .panel a.brand')).toBeFocused();

    await page.keyboard.press('Escape');
    await expect(page.locator('#mnav')).toHaveClass('mnav');
    await expect(button).toHaveAttribute('aria-expanded', 'false');
    await expect(button).toBeFocused();
    expect(await page.evaluate(() => document.documentElement.style.overflow)).toBe('');
  });

  test('closes from the scrim, the close button and its links', async ({ page }) => {
    const button = page.locator('header.hdr .menu-btn');
    const drawer = page.locator('#mnav');
    await button.click();
    await page.mouse.click(100, 450); // the scrim, left of the 440 px panel
    await expect(drawer).toHaveClass('mnav');
    await button.click();
    await page.locator('#mnav .panel button[aria-label="Close menu"]').click();
    await expect(drawer).toHaveClass('mnav');
    await button.click();
    await page.locator('#mnav .panel').getByRole('link', { name: 'Book a viewing' }).click();
    await expect(drawer).toHaveClass('mnav');
  });

  test('shows the six section links and the quick links from the database', async ({ page }) => {
    await expect(page.locator('#mnav .mlinks a')).toHaveText([
      'Properties01',
      'Projects02',
      'Diaspora & Investment03',
      'Insights04',
      'About us05',
      'Contact06',
    ]);
    await expect(page.locator('#mnav .mquick a')).toHaveText([
      'Villas',
      'Apartments',
      'Under construction',
      'Coming soon',
      'Virtual walk-through',
      'Press releases',
    ]);
    await expect(page.locator('#mnav .mquick a').first()).toHaveAttribute('href', '/properties?type=villa');
  });
});

test.describe('theme', () => {
  test('is dark by default and the toggle is remembered across reloads and navigation', async ({ page }) => {
    await page.goto('/');
    await hydrated(page);
    const root = page.locator('body > .gs');
    await expect(root).toHaveClass(DARK);
    const toggle = page.locator('header.hdr .theme-btn');
    await expect(toggle).toHaveAttribute('aria-label', 'Switch to light theme');
    await toggle.click();
    await expect(root).toHaveClass(LIGHT);
    await expect(toggle).toHaveAttribute('aria-label', 'Switch to dark theme');
    expect(await page.evaluate(() => localStorage.getItem('gs-theme'))).toBe('light');
    await expect(page.locator('#mnav .mrow .btn')).toHaveText('Switch to dark');

    // Client-side navigation: another locale (root layout re-rendered) and back via the logo.
    await page.locator('header.hdr .lang button[aria-label="Amharic"]').click();
    await expect(page).toHaveURL(/\/am$/);
    await expect(root).toHaveClass(LIGHT);
    await page.locator('header.hdr a.brand').click();
    await expect(page).toHaveURL(/\/am$/);
    await page.locator('header.hdr .lang button[aria-label="English"]').click();
    await expect(page).toHaveURL(/:\d+\/$/);
    await expect(root).toHaveClass(LIGHT);

    await page.reload();
    await hydrated(page);
    await expect(root).toHaveClass(LIGHT);
    await page.locator('header.hdr .theme-btn').click();
    await expect(root).toHaveClass(DARK);
    expect(await page.evaluate(() => localStorage.getItem('gs-theme'))).toBe('dark');
  });

  test('applies the saved theme before the first paint (no flash)', async ({ page }) => {
    // Samples the root element's class at every animation frame (rAF callbacks run right before each paint), from the
    // first frame on: the static HTML says "gs dark", so any dark frame would be a flash.
    await page.addInitScript(() => {
      localStorage.setItem('gs-theme', 'light');
      const frames: string[] = [];
      (window as unknown as { __rootFrames: string[] }).__rootFrames = frames;
      const sample = () => {
        const root = document.querySelector('body > .gs');
        if (root) frames.push(root.className);
        if (frames.length < 120) requestAnimationFrame(sample);
      };
      requestAnimationFrame(sample);
    });
    await page.goto('/');
    await hydrated(page);
    await expect
      .poll(() => page.evaluate(() => (window as unknown as { __rootFrames: string[] }).__rootFrames.length))
      .toBeGreaterThan(10);
    const frames = await page.evaluate(() => (window as unknown as { __rootFrames: string[] }).__rootFrames);
    expect(frames.filter((c) => !LIGHT.test(c))).toEqual([]);
  });
});

test.describe('language switch', () => {
  test('opens the same page in the other language', async ({ page }) => {
    await page.goto('/');
    await hydrated(page);
    await expect(page.locator('header.hdr .lang button.on')).toHaveText('EN');
    await page.locator('header.hdr .lang button[aria-label="Amharic"]').click();
    await expect(page).toHaveURL(/\/am$/);
    await expect(page.locator('html')).toHaveAttribute('lang', 'am');
    await expect(page.locator('header.hdr .lang button.on')).toHaveText('አማ');
    await expect(page.locator('header.hdr .nav.am a')).toHaveText([
      'ንብረቶች',
      'ፕሮጀክቶች',
      'ዳያስፖራ እና ኢንቨስትመንት',
      'ግንዛቤዎች',
      'ስለ እኛ',
      'ያግኙን',
    ]);
    await expect(page.locator('header.hdr .nav.am a').first()).toHaveAttribute('href', '/am/properties');
    await expect(page.locator('#mnav .mlinks a').nth(4)).toHaveText('ስለ እኛ05');
    await page.locator('header.hdr .lang button[aria-label="English"]').click();
    await expect(page).toHaveURL(/:\d+\/$/);
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    await expect(page.locator('header.hdr .nav > div.nv')).toHaveCount(4);
  });
});

test.describe('motion layer', () => {
  test('runs on a desktop: Lenis and one-shot reveals', async ({ page }) => {
    await page.goto('/');
    await hydrated(page);
    await expect(page.locator('body > .gs')).toHaveClass('gs dark io');
    await expect(page.locator('html')).toHaveClass(/\blenis\b/);
  });

  test('never loads with reduced motion', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/');
    await hydrated(page);
    await page.waitForTimeout(1000);
    await expect(page.locator('body > .gs')).toHaveClass('gs dark');
    await expect(page.locator('html')).not.toHaveClass(/\blenis\b/);
  });
});

test.describe('motion layer on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

  // In production the runtime chunk is not even downloaded on phones: `pnpm build` (scripts/perf/js-size.ts) fails
  // when Lenis is in a page's first-load JavaScript. The dev server bundles differently, so this checks it never runs.
  test('does not run', async ({ page }) => {
    await page.goto('/');
    await hydrated(page);
    await page.waitForTimeout(1000);
    await expect(page.locator('body > .gs')).toHaveClass('gs dark');
    await expect(page.locator('html')).not.toHaveClass(/\blenis\b/);
  });
});
