const { test, expect } = require('@playwright/test');

const token = (exp) => `x.${Buffer.from(JSON.stringify({ exp })).toString('base64url')}.y`;

async function stub(page, exp) {
  await page.route('https://mjrcymctfnnyabvmfgda.supabase.co/**', (route) => route.fulfill({ status: 200, contentType: 'text/html', body: 'archivo de prueba' }));
  await page.context().route('https://mjrcymctfnnyabvmfgda.supabase.co/storage/**', (route) => route.fulfill({ status: 200, contentType: 'text/html', body: 'archivo de prueba' }));
  await page.addInitScript(({ first, later }) => {
    window.__signed = 0;
    const row = {
      id: 'doc', key: 'transfusion', group_name: 'formulario-base', title: 'Transfusión',
      description: '', status: 'published', url: null, file_path: 'formulario-base/prueba.pdf', updated_at: '2099-01-01T00:00:00Z'
    };
    const query = (table) => {
      const q = { select: () => q, eq: () => q, in: () => q, order: () => q, gte: () => q, lte: () => q, limit: () => q,
        then: (resolve) => Promise.resolve(resolve({ data: table === 'crs_documents' ? [row] : [], error: null })) };
      return q;
    };
    const client = {
      auth: { getUser: async () => ({ data: { user: null }, error: null }), getSession: async () => ({ data: { session: null } }), onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }) },
      from: query,
      storage: { from: (bucket) => ({ createSignedUrl: async (path) => {
        window.__signed += 1;
        // Cada firma es distinta, como en producción.
        const value = window.__renew ? later : first;
        return { data: { signedUrl: `https://mjrcymctfnnyabvmfgda.supabase.co/storage/v1/object/sign/${bucket}/${path}?token=${value}&n=${window.__signed}` }, error: null };
      } }) }
    };
    window.supabase = { createClient: () => client };
  }, { first: token(exp), later: token(4102444800) });
}

test('las firmas cambiantes no provocan un ciclo de recarga en Formularios', async ({ page }) => {
  await stub(page, 4102444800);
  await page.goto('/index.html#/formularios', { waitUntil: 'domcontentloaded' });
  await expect(page.locator('a[href*="/object/sign/"]').first()).toBeAttached();
  await page.waitForTimeout(1500);
  const before = await page.evaluate(() => window.__signed);
  await page.waitForTimeout(1500);
  expect(await page.evaluate(() => window.__signed)).toBe(before);
});

test('un enlace vencido se firma de nuevo al abrirlo', async ({ page }) => {
  await stub(page, 1000);
  await page.goto('/index.html#/formularios', { waitUntil: 'domcontentloaded' });
  const link = page.locator('a[href*="/object/sign/"]').first();
  await expect(link).toBeAttached();
  await page.waitForTimeout(800);
  await page.evaluate(() => { window.__renew = true; });
  const popup = page.waitForEvent('popup');
  await link.evaluate((node) => node.click());
  const tab = await popup;
  await tab.waitForURL((url) => url.href.includes(token(4102444800)));
  expect(await tab.evaluate(() => window.opener)).toBeNull();
});
