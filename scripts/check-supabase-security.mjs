import fs from 'node:fs';

const failures = [];

function read(file) {
  return fs.readFileSync(file, 'utf8');
}

const setup = read('supabase-setup.sql');
const hardening = read('supabase-security-hardening.sql');
const masterAi = read('supabase/functions/master-ai/index.ts');
const urlPolicy = read('safe-url.js');
const supabaseBackend = read('supabase-backend.js');
const publicRenderer = read('gestion-panel-final.js');
const frontendFiles = fs.readdirSync('.')
  .filter((name) => name.endsWith('.js') || name.endsWith('.html'));
const adminEdge = read('supabase/functions/crs-admin-users/index.ts');
const adminFrontend = read('supabase-admin-users.js');
const jefaturaCenter = read('jefatura-centro-gestion.js');

for (const file of frontendFiles) {
  const source = read(file);
  if (/service[_-]?role/i.test(source)) failures.push(`${file}: no debe contener referencias a service_role.`);
  if (/SUPABASE_SERVICE_ROLE_KEY/i.test(source)) failures.push(`${file}: nunca expongas SUPABASE_SERVICE_ROLE_KEY en cliente.`);
}

const protectedTables = ['crs_admins','crs_content_items','crs_documents','crs_flows','crs_call_schedules'];
for (const table of protectedTables) {
  const rls = new RegExp(`alter\\s+table\\s+public\\.${table}\\s+enable\\s+row\\s+level\\s+security`, 'i');
  if (!rls.test(setup)) failures.push(`supabase-setup.sql: falta habilitar RLS en ${table}.`);
}

const requiredHardening = [
  /create\s+or\s+replace\s+function\s+crs_private\.is_admin\(\)/i,
  /create\s+or\s+replace\s+function\s+crs_private\.can_manage_users\(\)/i,
  /security\s+definer[\s\S]{0,160}set\s+search_path\s*=\s*''/i,
  /revoke\s+all\s+on\s+function\s+crs_private\.is_admin\(\)\s+from\s+public/i,
  /revoke\s+all\s+on\s+function\s+public\.crs_is_admin\(\)\s+from\s+anon/i,
  /revoke\s+all\s+on\s+function\s+public\.crs_login_email\(text\)\s+from\s+anon/i
];

for (const pattern of requiredHardening) {
  if (!pattern.test(hardening)) failures.push(`supabase-security-hardening.sql: falta una regla obligatoria (${pattern}).`);
}

const guardedLegacyFunctions = [
  'public.crs_allowed_admin_role(text)',
  'public.crs_is_admin()',
  'public.crs_login_email(text)',
  'public.crs_touch_updated_at()'
];

for (const signature of guardedLegacyFunctions) {
  if (!hardening.includes(`to_regprocedure('${signature}')`)) {
    failures.push(`supabase-security-hardening.sql: ${signature} debe comprobar existencia antes de cambiar permisos.`);
  }
}

if (!/bucket_id\s*=\s*'crs-public'\s+and\s+\(select\s+crs_private\.is_admin\(\)\)/i.test(setup)) {
  failures.push('supabase-setup.sql: las escrituras de Storage deben exigir crs_private.is_admin().');
}

if (/grant\s+execute\s+on\s+function\s+public\.crs_(?:is_admin|login_email)/i.test(setup + '\n' + hardening)) {
  failures.push('Los helpers públicos legacy de autorización/login no deben recuperar EXECUTE.');
}

if (/auth\.signUp\s*\(/.test(read('supabase-admin-users.js'))) {
  failures.push('supabase-admin-users.js no debe crear usuarios Auth desde el navegador.');
}

const adminAccessContract = [
  /revoke\s+all\s+privileges\s+on(?:\s+table)?\s+public\.crs_admins\s+from\s+anon/i,
  /revoke\s+insert\s*,\s*update\s*,\s*delete[\s\S]{0,120}public\.crs_admins[\s\S]{0,80}authenticated/i,
  /create\s+policy\s+"crs_admins_select"[\s\S]{0,360}\(\(select\s+auth\.jwt\(\)\)\s*->>\s*'email'\)[\s\S]{0,240}crs_private\.can_manage_users\(\)/i
];
for (const pattern of adminAccessContract) {
  if (!pattern.test(setup)) failures.push(`supabase-setup.sql: falta contrato mínimo de acceso a crs_admins (${pattern}).`);
}
if (/grant\s+select\s*,\s*insert\s*,\s*update\s*,\s*delete\s+on\s+public\.crs_admins\s+to\s+authenticated/i.test(setup)) {
  failures.push('supabase-setup.sql: authenticated no debe escribir crs_admins directamente.');
}
if (!/action\s*===\s*"getMe"/.test(adminEdge)) {
  failures.push('crs-admin-users debe exponer getMe para validar el perfil propio sin abrir la administración.');
}
if (!/adminRequest\("getMe"\)/.test(adminFrontend)) {
  failures.push('supabase-admin-users.js debe resolver el perfil con getMe.');
}
if (!/\["Administrar usuarios",\s*"Crear usuarios"\]/.test(jefaturaCenter)) {
  failures.push('jefatura-centro-gestion.js debe preservar la tarjeta Administrar usuarios.');
}

const masterAiRequirements = [
  [/npm:json5@2\.2\.3/, 'MASTER IA debe fijar la versión del parser del catálogo canónico.'],
  [/CANONICAL_PROTOCOLS_URL/, 'MASTER IA debe declarar una fuente canónica server-side para protocolos.'],
  [/async function canonicalCatalog\(/, 'MASTER IA debe cargar el catálogo canónico en servidor.'],
  [/async function validatedSources\(/, 'MASTER IA debe validar los identificadores de fuente contra el catálogo canónico.'],
  [/sources\s*=\s*await\s+validatedSources\(incoming\)/, 'MASTER IA no debe usar directamente las fuentes recibidas del navegador.'],
  [/MAX_REQUEST_BYTES/, 'MASTER IA debe limitar el tamaño total de la solicitud antes de procesarla.'],
  [/await\s+req\.text\(\)/, 'MASTER IA debe medir el body antes de parsear JSON.'],
  [/La consulta no se envió a ningún proveedor externo porque el catálogo canónico no pudo verificarse/, 'MASTER IA debe fallar cerrado si no puede validar el catálogo canónico.']
];

for (const [pattern, message] of masterAiRequirements) {
  if (!pattern.test(masterAi)) failures.push(message);
}

if (/incoming\.map\([\s\S]{0,900}source\?\.text/.test(masterAi)) {
  failures.push('MASTER IA volvió a confiar en source.text controlado por el cliente.');
}

const urlPolicyRequirements = [
  [/window\.CRS_URL_POLICY\s*=\s*Object\.freeze\(\{\s*safe,\s*required\s*\}\)/, 'Debe existir una política común e inmutable de URLs seguras.'],
  [/url\.protocol\s*===\s*"https:"/, 'La política de URLs debe permitir HTTPS explícitamente.'],
  [/url\.protocol\s*===\s*"http:"\s*&&\s*LOCAL_HTTP_HOSTS\.has\(url\.hostname\)/, 'HTTP solo debe permitirse en hosts locales de desarrollo.'],
  [/CONTROL_CHARS\.test\(raw\)/, 'La política de URLs debe rechazar caracteres de control.']
];

for (const [pattern, message] of urlPolicyRequirements) {
  if (!pattern.test(urlPolicy)) failures.push(message);
}

const backendUrlRequirements = [
  [/eventUrl:\s*safeUrl\(item\.event_url\)/, 'Contenido Supabase debe sanear event_url al leer.'],
  [/imageUrl:\s*safeUrl\(item\.image_url\)/, 'Contenido Supabase debe sanear image_url al leer.'],
  [/const href = safeUrl\(row\.url\)/, 'documentButton debe validar el esquema antes de renderizar href.'],
  [/createSignedUrl\(path, SIGNED_URL_TTL_SECONDS\)/, 'Archivos Storage deben resolverse con URL firmada temporal.'],
  [/if \(item\?\.file_path\) return fileAccessUrl\(item\.file_path\)/, 'file_path debe ser la fuente canónica para objetos Storage.'],
  [/requiredUrl\(formData\.get\("eventUrl"\),\s*"URL de evento"\)/, 'Publicaciones deben validar event_url antes de persistir.'],
  [/requiredUrl\(formData\.get\("url"\),\s*"URL del documento"\)/, 'Documentos deben validar URL antes de persistir.'],
  [/requiredUrl\(formData\.get\("url"\),\s*"URL del flujo"\)/, 'Flujos deben validar URL antes de persistir.']
];

for (const [pattern, message] of backendUrlRequirements) {
  if (!pattern.test(supabaseBackend)) failures.push(message);
}

if (/getPublicUrl\s*\(/.test(supabaseBackend)) {
  failures.push('El frontend no debe reconstruir URLs públicas permanentes para objetos Storage.');
}

const rendererUrlRequirements = [
  [/const safeUrl = \(value\) => window\.CRS_URL_POLICY\?\.safe\?\.\(value\) \|\| ""/, 'El renderer público debe usar la política común de URLs.'],
  [/\[item\.imageUrl, item\.image_url, item\.url, item\.eventUrl\]\.map\(safeUrl\)\.filter\(Boolean\)/, 'Las imágenes remotas deben validarse antes de insertarse en el DOM.'],
  [/const href = safeUrl\(item\.eventUrl \|\| item\.url \|\| ""\)/, 'Los enlaces públicos deben validarse antes de insertarse en el DOM.'],
  [/const href = safeUrl\(paper\.url\)/, 'El repositorio de papers debe validar cada URL antes de renderizarla.']
];

for (const [pattern, message] of rendererUrlRequirements) {
  if (!pattern.test(publicRenderer)) failures.push(message);
}

if (failures.length) {
  for (const failure of failures) console.error(`ERROR: ${failure}`);
  process.exit(1);
}

console.log('Guardas de seguridad Supabase OK.');