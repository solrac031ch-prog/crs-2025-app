// Datos fijos para probar Llamados sin depender de la rotativa que Jefatura
// tenga publicada ese mes. Reemplaza solo las lecturas a Supabase.
const SEPTEMBER = {
  Cardiologia: { 7: 'Dr. García (10.00 a 12.30hrs)' },
  Endocrinologia: { 7: 'Dra. María Doberti (Teleinterconsulta)' },
  Endoscopia: { 7: 'Dr. Camilo Navarrete', 14: 'Dr. Cesar Serrano', 28: 'Dr. Hugo Veis' },
  Infectologia: { 7: 'Dr. Felipe Gómez', 28: 'Dr. Felipe Gómez' },
  Neurologia: { 7: 'Dra. Laura Fonseca', 22: 'Dra. Laura Fonseca', 28: 'Dra. Laura Fonseca' },
  Urologia: { 7: 'Dr. Ernesto Donoso' }
};

function septemberRows() {
  return Object.entries(SEPTEMBER).flatMap(([specialty, days]) => Object.entries(days).map(([day, doctor]) => {
    const date = `2026-09-${String(day).padStart(2, '0')}`;
    return { specialty, doctor, schedule_date: date, day_label: date, title: 'Septiembre 2026', url: '' };
  }));
}

async function stubLlamados(page, { title = 'Septiembre 2026', rows = septemberRows(), now = '2026-09-07T12:00:00' } = {}) {
  await page.clock.setFixedTime(new Date(now));
  const json = (body) => ({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(body) });
  const preflight = { status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' } };
  const serve = (body) => (route) => route.fulfill(route.request().method() === 'OPTIONS' ? preflight : json(body));
  await page.route(/\/rest\/v1\/crs_documents\b/, serve([{
    id: 'rotativa-prueba', key: 'especialistas', group_name: 'llamados', status: 'published', title,
    url: '/form-docs/mayo.pdf', file_name: 'rotativa.pdf', updated_at: '2026-09-01T12:00:00Z'
  }]));
  await page.route(/\/rest\/v1\/crs_call_schedules\b/, serve(rows));
}

module.exports = { stubLlamados, septemberRows };
