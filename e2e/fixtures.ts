import { expect, test as base } from '@playwright/test';

/** Playwright's `test`, failing any test whose page throws an uncaught error or logs a console error. */
export const test = base.extend<{ pageErrors: string[] }>({
  pageErrors: [async ({ page }, use) => {
    const errors: string[] = [];
    page.on('pageerror', error => errors.push(`pageerror: ${error.message}`));
    page.on('console', message => { if (message.type() === 'error') errors.push(`console: ${message.text()}`); });
    await use(errors);
    expect(errors, 'errors reported by the page').toEqual([]);
  }, { auto: true }],
});

export { expect };
