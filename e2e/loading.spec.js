/** Code that loads only when needed still arrives: the debt charts, the PDF export. */
import { readFile } from 'node:fs/promises';
import { test, expect, openApp, STYLES } from './fixtures.js';

for (const style of STYLES) {
  test(`${style}: the debt charts draw and the PDF report downloads`, async ({ page, errors }) => {
    // Safari's engine on a Mac has a share sheet, which an iPhone would get instead of a download
    // (e2e/native.spec.js covers that). Turn it off so the file itself can be checked.
    await page.addInitScript(() => Object.defineProperty(navigator, 'canShare', { value: () => false, configurable: true }));
    await openApp(page, { style, route: 'debt' });
    await page.getByRole('tab', { name: 'Progress' }).click();
    await expect(page.locator('[data-testid="payoff-chart"] canvas')).toBeVisible();
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByTitle('Export as PDF report').click(),
    ]);
    const pdf = await readFile(await download.path());
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
    expect(pdf.length).toBeGreaterThan(3000);
    expect(errors).toEqual([]);
  });
}
