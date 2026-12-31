const { test, expect } = require('@playwright/test');

test.use({ timezoneId: 'America/Santiago' });

// Pacientes ficticios. 31-dic 22:30 en Chile (UTC-3) ya es 1-ene en UTC.
const NOW = '2027-01-01T01:30:00Z';
const CASES = [
  { id: 'a', numero_solicitud: 'PRUEBA-NOCHE', tipo_solicitud: 'Gestión ambulatoria', fecha_registro: '2027-01-01T01:00:00+00:00', paciente: 'Paciente Ficticio Uno', run: '1-9', estado: 'Pendiente' },
  { id: 'b', numero_solicitud: 'PRUEBA-ANOCHE', tipo_solicitud: 'Gestión ambulatoria', fecha_registro: '2026-12-31T01:00:00+00:00', paciente: 'Paciente Ficticio Dos', run: '1-9', estado: 'Pendiente' },
  { id: 'c', numero_solicitud: 'PRUEBA-UHD', tipo_solicitud: 'UHD', fecha_registro: '2026-12-30T15:00:00+00:00', fecha_compromiso: '2026-12-31', paciente: 'Paciente Ficticio Tres', run: '1-9', estado: 'Pendiente' }
];

async function openAsChief(page) {
  await page.clock.setFixedTime(new Date(NOW));
  const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
  await page.route(/\/functions\/v1\/crs-admin-users/, (route) => route.fulfill({ status: 200, contentType: 'application/json', headers, body: JSON.stringify({ ok: true, profile: { email: 'prueba@example.com', display_name: 'Prueba', role: 'jefatura', active: true } }) }));
  await page.route(/\/functions\/v1\/crs-patient-cases/, async (route) => {
    if (route.request().method() === 'POST') await page.evaluate(() => window.__waitCases);
    await route.fulfill({ status: 200, contentType: 'application/json', headers, body: JSON.stringify({ ok: true, cases: CASES }) });
  });
  await page.goto('/index.html#/gestion', { waitUntil: 'domcontentloaded' });
  await expect.poll(() => page.evaluate(() => Boolean(window.CRS_PATIENT_CASES?.listCases && window.CRS_SUPABASE?.client))).toBe(true);
  await page.evaluate(() => {
    window.__signedIn = true;
    window.CRS_SUPABASE.client = () => ({ auth: {
      getUser: async () => ({ data: { user: window.__signedIn ? { id: 'u', email: 'prueba@example.com' } : null }, error: null }),
      getSession: async () => ({ data: { session: window.__signedIn ? { access_token: 'token-prueba' } : null }, error: null })
    } });
  });
  await page.evaluate(async () => {
    // El mismo aviso que emite la app al iniciar sesión.
    window.dispatchEvent(new CustomEvent('crs:auth-changed', { detail: { authenticated: true } }));
    await window.CRS_PATIENT_CASES.refreshAuth(true);
  });
}

test('de noche el seguimiento usa la fecha de Chile y no la fecha UTC', async ({ page }) => {
  await openAsChief(page);
  await page.evaluate(() => { sessionStorage.setItem('crsGestionCasesModeV1', 'revision'); location.hash = '#/gestion/pacientes'; });
  const table = page.locator('#patientCasesTable');
  await expect(table).toContainText('PRUEBA-NOCHE');
  await expect(table.locator('tr', { hasText: 'PRUEBA-NOCHE' })).toContainText('2026-12-31');

  await page.locator('[data-patient-filter="periodo"]').selectOption('dia');
  await expect(table).toContainText('PRUEBA-NOCHE');
  await expect(table).not.toContainText('PRUEBA-ANOCHE');

  await page.locator('[data-patient-filter="periodo"]').selectOption('todos');
  await page.locator('[data-patient-type="uhd"]').click();
  await page.locator('[data-uhd-scope="today"]').click();
  await expect(table).toContainText('PRUEBA-UHD');
});

test('al cerrar sesión no quedan pacientes en memoria ni los repone una respuesta tardía', async ({ page }) => {
  await openAsChief(page);
  expect(await page.evaluate(async () => (await window.CRS_PATIENT_CASES.listCases()).rows.length)).toBe(3);

  const result = await page.evaluate(async () => {
    let release;
    window.__waitCases = new Promise((resolve) => { release = resolve; });
    const late = window.CRS_PATIENT_CASES.listCases({ force: true });
    await new Promise((resolve) => setTimeout(resolve, 300));
    window.__signedIn = false;
    window.dispatchEvent(new CustomEvent('crs:auth-changed', { detail: { authenticated: false } }));
    release();
    const lateRows = (await late).rows.length;
    const after = await window.CRS_PATIENT_CASES.listCases();
    return { lateRows, afterRows: after.rows.length, source: after.source };
  });
  expect(result).toEqual({ lateRows: 0, afterRows: 0, source: 'unavailable' });
});
