import { test, expect, openApp, STYLES } from './fixtures.js';

// Five tabs, a switch for the pages that share one, and big tiles for the rest (src/aura/More.jsx).
for (const style of STYLES) {
  test(`${style}: every page is a tab, its switch or a tile away`, async ({ page, errors, isMobile }) => {
    test.skip(!isMobile, 'the phone menu');
    await page.setViewportSize({ width: 320, height: 700 });
    await openApp(page, { style });
    const bar = page.getByRole('navigation', { name: 'Pages', exact: true });
    const tab = (name) => bar.getByRole('button', { name, exact: true }).filter({ visible: true }).click();
    const pick = (group, name) => page.getByRole('navigation', { name: `${group} pages` }).getByRole('button', { name }).click();
    const at = async (hash) => {
      await expect(page).toHaveURL(new RegExp(`#/${hash}$`));
      expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1);
    };
    await tab('Bills');
    await at('subscriptions');
    await pick('Bills', 'Planned');
    await at('planned');
    await pick('Bills', 'Coming in');
    await at('income');
    await tab('Plan');
    await at('plan');
    await pick('Plan', 'Budget');
    await at('budget');
    await pick('Plan', 'Split');
    await at('split');
    await tab('Debt');
    await at('debt');
    await pick('Debt', 'Savings & cash');
    await at('savings');
    await tab('Bills'); // a tab brings back the page you were on
    await at('income');
    for (const [tile, hash] of [['Check-in', 'checkin'], ['Recap', 'recap'], ['Settings', 'settings']]) {
      await page.getByRole('button', { name: 'More pages' }).filter({ visible: true }).click();
      await page.getByRole('dialog', { name: 'More pages' }).getByRole('button', { name: tile }).click();
      await at(hash);
    }
    expect(errors).toEqual([]);
  });
}
