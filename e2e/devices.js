import { test } from '@playwright/test';

/**
 * Which tests each project in playwright.config.js runs. Desktop Chromium
 * stands in for every size by resizing its window, as it always has. Each
 * of the others is one device, and runs a size's tests only at its own size:
 * a phone's checks on the iPhone and the Android phone, a tablet's on the
 * iPad, a desktop's in desktop Safari.
 */

/** The sizes the layout tests try in desktop Chromium. */
export const SIZES = {
  phone: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true },
  tablet: { viewport: { width: 820, height: 1180 }, hasTouch: true },
  desktop: { viewport: { width: 1440, height: 900 } },
};

const FORM = { webkit: 'desktop', iphone: 'phone', ipad: 'tablet', android: 'phone' };

/** The size of device the running project is, or null for desktop Chromium, which tries them all. */
export const form = () => FORM[test.info().project.name] || null;

/** Skips the running test unless the project can show `size` (one of SIZES). */
export function onlyAt(size) {
  const f = form();
  test.skip(!!f && f !== size, `checks the ${size} layout; ${test.info().project.name} is a ${f}`);
}

/** Skips the running test on a phone, where the sidebar is a drawer the test does not open. */
export function notOnPhone(why = 'the sidebar is a closed drawer on a phone') {
  test.skip(form() === 'phone', why);
}

/** Skips the running test outside desktop Chromium. */
export function chromiumOnly(why) {
  test.skip(test.info().project.name !== 'chromium', why);
}
