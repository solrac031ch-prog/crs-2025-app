const { test, expect } = require('@playwright/test');
const { stubLlamados, septemberRows } = require('./support/llamados-stub');

async function open(page, options) {
  await stubLlamados(page, options);
  await page.goto('/index.html#/llamados', { waitUntil: 'domcontentloaded' });
  const live = page.locator('[data-call-live-search]');
  await expect(live).toBeVisible({ timeout: 20000 });
  return live;
}

test('una especialidad ausente en la base del mes no se completa con el médico de mayo', async ({ page }) => {
  // El catálogo local (mayo) sí tiene Geriatría para el día 7; septiembre no.
  const live = await open(page);
  const mayDoctor = await page.evaluate(() => window.CRS_APP_OPERATIONAL.onCallSchedule.rows
    .find((row) => /geriatr/i.test(row.specialty)).days[7]);
  expect(mayDoctor).toBeTruthy();

  await live.locator('[data-call-live-query]').fill('geriatria');
  await expect(live.locator('[data-call-live-status]')).toContainText('Documento global');
  await expect(live.locator('.on-call-live-result')).toHaveCount(0);
  await expect(live).not.toContainText(mayDoctor);
  expect(await page.evaluate(() => window.CRS_STRUCTURED_CALLS.searchToday('geriatria'))).toEqual([]);
});

test('avisa cuando la rotativa publicada es de otro mes', async ({ page }) => {
  const live = await open(page, { now: '2026-12-31T12:00:00' });
  await expect(live.locator('[data-calls-month-notice]')).toContainText('Septiembre 2026');
  await expect(live.locator('[data-calls-month-notice]')).toContainText('31 de diciembre de 2026');
  await expect(live.locator('[data-call-live-source]')).not.toContainText('vigente');
  expect(await page.evaluate(() => window.CRS_STRUCTURED_CALLS.searchToday('endoscopia'))).toEqual([]);
});

test('no muestra el aviso cuando la rotativa es del mes en curso', async ({ page }) => {
  const live = await open(page);
  await expect(live.locator('[data-calls-month-notice]')).toHaveCount(0);
});

test('el lector PDF de respaldo lee su mes y rechaza el mismo día de otro mes', async ({ page }) => {
  const live = await open(page, { title: 'Mayo 2026', rows: [], now: '2026-05-08T12:00:00' });
  await expect(live.locator('[data-calls-month-notice]')).toBeHidden();
  await live.locator('[data-call-live-query]').fill('endoscopia');
  const cards = live.locator('.on-call-live-result');
  await expect(cards).toHaveCount(1, { timeout: 20000 });
  await expect(cards.first()).toContainText('Cesar Serrano');

  await live.locator('[data-call-live-date]').fill('2026-06-08');
  await expect(cards).toHaveCount(0);
  await expect(live.locator('[data-call-live-status]')).toContainText('No encontré');
});

test('el lector PDF también avisa si el documento es de otro mes', async ({ page }) => {
  const live = await open(page, { title: 'Mayo 2026', rows: [], now: '2026-12-31T12:00:00' });
  await expect(live.locator('[data-calls-month-notice]')).toContainText('Mayo 2026');
});

test('el módulo estructurado se ejecuta una sola vez aunque se solicite dos', async ({ page }) => {
  await stubLlamados(page, { rows: septemberRows() });
  await page.goto('/index.html#/llamados', { waitUntil: 'domcontentloaded' });
  await expect(page.locator('script[src*="llamados-estructurados.js"]')).toHaveCount(2);
  const same = await page.evaluate(async () => {
    const before = window.CRS_STRUCTURED_CALLS;
    await new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = './llamados-estructurados.js?v=prueba';
      script.onload = resolve; script.onerror = reject;
      document.body.append(script);
    });
    return before === window.CRS_STRUCTURED_CALLS;
  });
  expect(same).toBe(true);
});

test('extrae una especialidad ubicada en una segunda tabla con los mismos días', async ({ page }) => {
  await page.goto('/index.html#/inicio', { waitUntil: 'domcontentloaded' });
  await expect.poll(() => page.evaluate(() => Boolean(window.CRS_STRUCTURED_CALLS))).toBe(true);
  const rows = await page.evaluate(() => {
    const header = (y) => ({ y, norm: '4 5 6', text: '4 5 6', items: [4, 5, 6].map((day, i) => ({ text: String(day), x: 200 + i * 100, width: 8 })) });
    const line = (y, name, doctor) => ({ y, norm: name.toLowerCase(), text: name, items: [{ text: name, x: 20, width: 60 }, { text: doctor, x: 190, width: 30 }] });
    const pages = [{ pageNo: 1, rows: [header(500), line(480, 'Endoscopia', 'Dra. Uno'), header(300), line(280, 'Urologia', 'Dr. Dos')] }];
    return window.CRS_STRUCTURED_CALLS.extractAssignments(pages, { year: 2026, month: 9 })
      .map(({ specialty, doctor, schedule_date }) => [specialty, doctor, schedule_date]);
  });
  expect(rows).toEqual([['Endoscopia', 'Dra. Uno', '2026-09-04'], ['Urologia', 'Dr. Dos', '2026-09-04']]);
});

test('el buscador de inicio no presenta Llamados como turno de mayo', async ({ page }) => {
  await page.goto('/index.html#/inicio', { waitUntil: 'domcontentloaded' });
  await page.locator('#homeQuickSearch').fill('neurologia');
  const result = page.locator('#homeQuickResults .quick-search-result[href^="#/llamados"]').first();
  await expect(result).toBeVisible();
  await expect(result).not.toContainText('Mayo');
});
