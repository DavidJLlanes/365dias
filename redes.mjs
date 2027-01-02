/**
 * Publicación en Instagram y Threads a través de Buffer.
 *
 * David no usa ninguna API de Meta: conecta sus cuentas en Buffer con un inicio de sesión normal y aquí
 * solo se guarda una clave personal de Buffer. Por dentro, Buffer publica con las API oficiales de Meta.
 *
 * - Automática solo si David la activa («desde ahora»): nunca publica fotos hechas públicas antes de ese
 *   momento ni fotos de días pasados.
 * - Prueba y publicación manual solo desde /admin, a propósito y de fotos ya públicas.
 * - Estado por foto y red en data/redes.json (pendiente, publicando, enviada, publicada, error): no duplica.
 *   createPost de Buffer no es idempotente, así que un corte a mitad de envío nunca se reintenta solo.
 * - La clave vive en un archivo privado FUERA del repositorio (BUFFER_SECRETS_FILE, por defecto
 *   .secretos/buffer.json dentro de data/, permisos 600). No vuelve al navegador ni se escribe en el log.
 * - Un fallo aquí nunca afecta a la web.
 */
import fsp from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';

const API_URL = process.env.BUFFER_API_URL || 'https://api.buffer.com';
const UPLOADS_URL = process.env.BUFFER_UPLOADS_URL || 'https://uploads.buffer.com/uploads/url';

const MIN_MS = 60 * 1000;
const NETWORKS = ['ig', 'threads'];
const NAMES = { ig: 'Instagram', threads: 'Threads' };
const SERVICES = { ig: 'instagram', threads: 'threads' };
// Reintentos de la preparación (subir la imagen, falta de imagen, límite de Buffer): 5 min, 15 min, 1 h, 3 h
const RETRY_MS = [5, 15, 60, 180].map((m) => m * MIN_MS);
const MAX_ATTEMPTS = RETRY_MS.length + 1;
const TICK_MS = MIN_MS;
const SEND_DELAY_MS = 2 * MIN_MS; // Buffer exige una hora futura
const LINK_MS = 30 * MIN_MS;
const VERIFY_AFTER_MS = 4 * MIN_MS;
const VERIFY_UNTIL_MS = 3 * 60 * MIN_MS;
const MAX_TESTS_KEPT = 20;
const CAPTION_LIMITS = { ig: 2200, threads: 500 };
const MAX_TEMPLATE_CHARS = 1000;
const MAX_KEY_CHARS = 512;

export const DEFAULT_CAPTION_TEMPLATE = '{fecha}';
// Plantilla de la primera versión: si quedó guardada sin tocar, pasa sola a la nueva
const OLD_DEFAULT_TEMPLATE = 'Día {dia} · 365Fotos.es\n{url}';

const DEFAULT_SETTINGS = {
  auto: false,
  autoSince: null,
  ig: true,
  threads: true,
  captionEnabled: true,
  captionTemplate: DEFAULT_CAPTION_TEMPLATE
};

const MONTHS = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto',
  'septiembre', 'octubre', 'noviembre', 'diciembre'];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Errores que se pueden enseñar a David. */
export class RedesError extends Error {
  constructor(message, { uncertain = false, permanent = false, retry = false } = {}) {
    super(message);
    this.uncertain = uncertain; // pudo llegar a Buffer: no se reintenta solo
    this.permanent = permanent; // reintentar no lo arregla (clave no válida, canal desconectado)
    this.retry = retry; // seguro de reintentar con espera
  }
}

/** Quita la clave de cualquier mensaje que pudiera llevarla. */
function scrub(text, secrets = []) {
  let out = String(text || '').slice(0, 400);
  for (const s of secrets) if (s && s.length > 8) out = out.split(s).join('***');
  return out.replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer ***');
}

const gql = (value) => JSON.stringify(String(value).toWellFormed());

export function createRedes(opts) {
  const { dataDir, siteUrl, writeJsonAtomic, readJsonFile, getPhoto, listYears, listPublicDays } = opts;
  const STATE_PATH = path.join(dataDir, 'redes.json');
  // Dentro de data/ (el servidor ya escribe ahí), en una carpeta oculta que las copias de seguridad se saltan y la web no sirve
  const SECRETS_PATH = process.env.BUFFER_SECRETS_FILE || path.join(path.resolve(dataDir), '.secretos', 'buffer.json');
  const LEGACY_SECRETS_PATH = path.join(os.homedir(), '.365fotos', 'buffer.json'); // primera versión: solo se lee

  let state = null;
  let secrets = null;
  let busy = false;
  let testing = false;
  const links = new Map(); // token → { file, expires }

  /* ---------- Persistencia ---------- */

  async function saveState() {
    await fsp.mkdir(dataDir, { recursive: true });
    await writeJsonAtomic(STATE_PATH, state);
  }

  async function loadState() {
    if (state) return state;
    const raw = await readJsonFile(STATE_PATH, {});
    state = {
      settings: { ...DEFAULT_SETTINGS, ...(raw.settings || {}) },
      posts: raw.posts && typeof raw.posts === 'object' ? raw.posts : {},
      tests: Array.isArray(raw.tests) ? raw.tests : []
    };
    if (String(state.settings.captionTemplate || '').trim() === OLD_DEFAULT_TEMPLATE) {
      state.settings.captionTemplate = DEFAULT_CAPTION_TEMPLATE;
    }
    // Un envío cortado a medias (reinicio) pudo llegar a Buffer: se deja para revisar a mano, nunca se repite solo
    let changed = false;
    for (const days of Object.values(state.posts)) {
      for (const entry of Object.values(days)) {
        for (const n of NETWORKS) {
          if (entry[n]?.status === 'publicando') {
            Object.assign(entry[n], { status: 'error', error: 'Se cortó mientras se enviaba. Mira Buffer antes de reintentar.' });
            changed = true;
          }
        }
      }
    }
    for (const t of state.tests) {
      if (t.status === 'publicando' || t.status === 'en curso') {
        Object.assign(t, { status: 'error', error: 'Se cortó mientras se enviaba. Mira Buffer.' });
        changed = true;
      }
    }
    if (changed) await saveState();
    return state;
  }

  async function saveSecrets() {
    const dir = path.dirname(SECRETS_PATH);
    await fsp.mkdir(dir, { recursive: true, mode: 0o700 });
    const tmp = path.join(dir, `.${path.basename(SECRETS_PATH)}.${crypto.randomBytes(6).toString('hex')}.tmp`);
    await fsp.writeFile(tmp, JSON.stringify(secrets, null, 2) + '\n', { mode: 0o600 });
    await fsp.rename(tmp, SECRETS_PATH);
  }

  async function loadSecrets() {
    if (secrets) return secrets;
    secrets = await readJsonFile(SECRETS_PATH, null);
    if (!secrets?.apiKey && !process.env.BUFFER_SECRETS_FILE) secrets = await readJsonFile(LEGACY_SECRETS_PATH, null).catch(() => null);
    if (!secrets?.apiKey && process.env.BUFFER_API_KEY) {
      try {
        await connect(process.env.BUFFER_API_KEY);
      } catch (err) {
        console.warn(`[redes] La clave de BUFFER_API_KEY no sirve: ${scrub(err.message, [process.env.BUFFER_API_KEY])}`);
      }
    }
    return secrets;
  }

  const keys = () => [secrets?.apiKey, process.env.BUFFER_API_KEY].filter(Boolean);

  /* ---------- Buffer ---------- */

  async function bufferFetch(url, init, apiKey) {
    let res;
    try {
      res = await fetch(url, {
        ...init,
        headers: { Authorization: `Bearer ${apiKey}`, ...(init.headers || {}) },
        signal: AbortSignal.timeout(60000)
      });
    } catch (err) {
      throw new RedesError(`Sin respuesta de Buffer (${err?.name === 'TimeoutError' ? 'tiempo agotado' : 'red'}).`, { uncertain: true });
    }
    return res;
  }

  /** Consulta GraphQL. `sent` indica si la petición pudo llegar a Buffer antes de fallar. */
  async function query(text, apiKey = secrets?.apiKey) {
    if (!apiKey) throw new RedesError('Buffer no está conectado.', { permanent: true });
    const res = await bufferFetch(API_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: text })
    }, apiKey);
    const raw = await res.text().catch(() => '');
    let data = {};
    try {
      data = raw ? JSON.parse(raw) : {};
    } catch {
      data = {};
    }
    if (res.status === 401 || res.status === 403) throw new RedesError('Buffer no acepta la clave. Crea otra en Buffer y conéctala de nuevo.', { permanent: true });
    if (res.status === 429) throw new RedesError('Buffer pide esperar (demasiadas peticiones).', { retry: true });
    if (res.status >= 500) throw new RedesError(`Buffer falla ahora mismo (${res.status}).`, { uncertain: true });
    if (Array.isArray(data.errors) && data.errors.length) {
      const e = data.errors[0];
      const code = e.extensions?.code;
      const message = `${e.message || 'Error de Buffer'}${code ? ` (${code})` : ''}`;
      if (code === 'UNAUTHORIZED' || code === 'FORBIDDEN') throw new RedesError('Buffer no acepta la clave. Crea otra en Buffer y conéctala de nuevo.', { permanent: true });
      if (code === 'RATE_LIMIT_EXCEEDED') throw new RedesError('Buffer pide esperar (demasiadas peticiones).', { retry: true });
      throw new RedesError(message, { permanent: code === 'NOT_FOUND' });
    }
    if (!res.ok) throw new RedesError(`Buffer respondió ${res.status}.`, { permanent: res.status < 500 });
    return data.data || {};
  }

  /** Comprueba la clave y localiza los canales de Instagram y Threads. */
  async function connect(rawKey) {
    const apiKey = String(rawKey || '').trim();
    if (!apiKey || apiKey.length > MAX_KEY_CHARS || /\s/.test(apiKey)) throw new RedesError('La clave no tiene un formato válido.');
    let orgs;
    try {
      orgs = (await query('query { account { organizations { id name } } }', apiKey)).account?.organizations || [];
    } catch (err) {
      throw new RedesError(scrub(err.message, [apiKey]), { permanent: true });
    }
    if (!orgs.length) throw new RedesError('La clave no tiene ninguna organización de Buffer.');
    let found = null;
    for (const org of orgs) {
      const list = (await query(`query { channels(input: { organizationId: ${gql(org.id)} }) { id name service isDisconnected } }`, apiKey)).channels || [];
      const pick = (service) => list.find((c) => String(c.service).toLowerCase() === service && !c.isDisconnected);
      const ig = pick(SERVICES.ig), threads = pick(SERVICES.threads);
      if (ig || threads) {
        found = { organizationId: org.id, channels: {
          ig: ig ? { id: ig.id, name: ig.name } : null,
          threads: threads ? { id: threads.id, name: threads.name } : null
        } };
        break;
      }
    }
    if (!found) throw new RedesError('La clave es válida, pero en Buffer no hay ninguna cuenta de Instagram ni de Threads conectada.');
    const previous = secrets;
    secrets = { apiKey, ...found, savedAt: Date.now() };
    try {
      await saveSecrets();
    } catch (err) {
      // Si no queda guardada en disco no puede parecer conectada: se perdería en el siguiente reinicio
      secrets = previous;
      console.warn(`[redes] No se pudo guardar la clave en ${SECRETS_PATH}: ${err.code || err.message}`);
      throw new RedesError(`La clave es válida, pero el servidor no puede guardarla en ${SECRETS_PATH} (${err.code || 'error'}). Indica otra ruta con BUFFER_SECRETS_FILE.`);
    }
    return secrets;
  }

  /** Buffer descarga la imagen desde este enlace temporal y la guarda como recurso suyo. */
  async function uploadAsset(url, filename) {
    const res = await bufferFetch(UPLOADS_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Prefer: 'wait=30' },
      body: JSON.stringify({ url, metadata: { filename, organizationId: secrets.organizationId } })
    }, secrets.apiKey);
    const raw = await res.text().catch(() => '');
    let data = {};
    try {
      data = raw ? JSON.parse(raw) : {};
    } catch {
      data = {};
    }
    if (res.status === 401 || res.status === 403) throw new RedesError('Buffer no acepta la clave. Crea otra en Buffer y conéctala de nuevo.', { permanent: true });
    if (res.status === 429 || res.status >= 500) throw new RedesError(`Buffer no pudo recibir la imagen (${res.status}).`, { retry: true });
    if (res.status === 422) throw new RedesError('Buffer no pudo descargar la imagen desde la web.', { retry: true });
    if (!res.ok || !data.id) throw new RedesError(data.message || data.error || `Buffer no aceptó la imagen (${res.status}).`, { permanent: res.status < 500 });
    return { id: data.id, ready: res.status === 200 && data.status !== 'processing' };
  }

  async function createPost({ channelId, network, text, assetId, ready }) {
    const dueAt = new Date(Date.now() + SEND_DELAY_MS).toISOString();
    const metadata = network === 'ig' ? ', metadata: { instagram: { type: post, shouldShareToFeed: true } }' : '';
    const mutation = `mutation { createPost(input: { text: ${gql(text)}, channelId: ${gql(channelId)}, schedulingType: automatic, mode: customScheduled, dueAt: ${gql(dueAt)}, assets: [{ image: { id: ${gql(assetId)} } }]${metadata} }) { ... on PostActionSuccess { post { id status dueAt } } ... on MutationError { message } } }`;
    // Si la imagen aún se procesa, Buffer rechaza el envío sin crear nada: es seguro esperar y repetir
    for (let i = 0; ; i++) {
      const data = await query(mutation);
      const out = data.createPost || {};
      if (out.post?.id) return { postId: String(out.post.id), dueAt: Date.parse(out.post.dueAt) || Date.parse(dueAt) };
      const message = String(out.message || 'Buffer no creó la publicación.');
      if (!ready && i < 4 && /asset|imag|process|ready|upload/i.test(message)) {
        await sleep(10000 * 2 ** i);
        continue;
      }
      throw new RedesError(scrub(message, keys()), { permanent: true });
    }
  }

  /** Consulta si Buffer ya publicó la foto o falló. Devuelve 'publicada', 'error' (con mensaje) o null. */
  async function checkPost(channelId, postId) {
    const find = async (status) => {
      const data = await query(`query { posts(input: { organizationId: ${gql(secrets.organizationId)}, filter: { status: [${status}], channelIds: [${gql(channelId)}] } }) { edges { node { id status error { message } } } } }`);
      return (data.posts?.edges || []).map((e) => e.node).find((n) => n?.id === postId) || null;
    };
    const failed = await find('error');
    if (failed) return { status: 'error', error: scrub(failed.error?.message || 'Buffer no pudo publicarla en la red.', keys()) };
    if (await find('sent')) return { status: 'publicada' };
    return null;
  }

  /* ---------- Imagen pública temporal ---------- */

  function makeLink(file) {
    const now = Date.now();
    for (const [k, v] of links) if (v.expires < now) links.delete(k);
    const token = crypto.randomBytes(24).toString('base64url');
    links.set(token, { file, expires: now + LINK_MS });
    return `${siteUrl}/api/redes/img/${token}.jpg`;
  }

  function resolveLink(token) {
    const link = links.get(String(token || ''));
    return link && link.expires > Date.now() ? link.file : null;
  }

  /* ---------- Pie de foto ---------- */

  function buildCaption(network, year, day, photoCaption) {
    const s = state.settings;
    if (!s.captionEnabled) return '';
    const date = new Date(Date.UTC(year, 0, day));
    const text = String(s.captionTemplate || '')
      .replaceAll('{dia}', String(day))
      .replaceAll('{fecha}', `${date.getUTCDate()} de ${MONTHS[date.getUTCMonth()]} de ${year}`)
      .replaceAll('{texto}', photoCaption || '')
      .replaceAll('{url}', `${siteUrl}/${year}/${day}`)
      .split('\n').map((l) => l.trim()).filter((l, i, a) => l || (i > 0 && a[i - 1])).join('\n').trim();
    const limit = CAPTION_LIMITS[network];
    const chars = [...text];
    return chars.length > limit ? chars.slice(0, limit - 1).join('') + '…' : text;
  }

  /* ---------- Enviar una foto a una red ---------- */

  /** Prepara y envía. `onSending` se llama justo antes de crear la publicación (lo único que no se repite). */
  async function sendPhoto(network, year, day, onSending) {
    const channel = secrets?.channels?.[network];
    if (!secrets?.apiKey) throw new RedesError('Buffer no está conectado.', { permanent: true });
    if (!channel) throw new RedesError(`En Buffer no hay ninguna cuenta de ${NAMES[network]} conectada.`, { permanent: true });
    const photo = await getPhoto(year, day);
    if (!photo?.exists) throw new RedesError('La foto ya no existe.', { permanent: true });
    if (!photo.isPublic) throw new RedesError('Esa foto aún no es pública.', { permanent: true });
    if (!photo.imageFresh) throw new RedesError('Falta la imagen 3:4 de esa foto: abre /admin para que se prepare.', { retry: true });
    const [iso] = new Date(Date.UTC(year, 0, day)).toISOString().split('T');
    const filename = `365Fotos-${iso.split('-').reverse().join('-')}.jpg`;
    const asset = await uploadAsset(makeLink(photo.imagePath), filename);
    const text = buildCaption(network, year, day, photo.caption);
    await onSending();
    try {
      return await createPost({ channelId: channel.id, network, text, assetId: asset.id, ready: asset.ready });
    } catch (err) {
      if (err instanceof RedesError) {
        err.message = scrub(err.message, keys());
        throw err;
      }
      throw new RedesError(scrub(err?.message || 'Error desconocido', keys()), { uncertain: true });
    }
  }

  /* ---------- Cola ---------- */

  function entryFor(year, day, create = false) {
    const y = String(year);
    if (!state.posts[y]) {
      if (!create) return null;
      state.posts[y] = {};
    }
    if (!state.posts[y][day] && create) state.posts[y][day] = {};
    return state.posts[y][day] || null;
  }

  /** Fotos que se hacen públicas después de activar la automática, de hoy o de ayer. */
  const TEST_LIVE = ['en curso', 'publicando', 'enviada', 'publicada', 'sin confirmar'];
  /** Redes donde esa foto ya salió (o está saliendo) como prueba. */
  const testedOn = (year, day, networks) => networks.filter((n) => state.tests.some((t) => t.year === year && t.day === day && t.network === n && TEST_LIVE.includes(t.status)));

  async function enqueueNew() {
    const s = state.settings;
    if (!s.auto || !s.autoSince || !secrets?.apiKey) return false;
    let changed = false;
    const now = Date.now();
    for (const year of await listYears()) {
      for (const day of await listPublicDays(year)) {
        const photo = await getPhoto(year, day);
        if (!photo?.isPublic || !photo.moment || photo.moment < s.autoSince || photo.daysAgo < 0 || photo.daysAgo > 1) continue;
        for (const n of NETWORKS) {
          if (!s[n] || !secrets.channels?.[n]) continue;
          const entry = entryFor(year, day, true);
          if (entry[n]) continue; // ya enviada, en cola o con error: nunca se duplica
          if (testedOn(year, day, [n]).length) continue; // ya salió como prueba: la automática no la repite
          entry[n] = { status: 'pendiente', attempts: 0, nextAt: now, queuedAt: now };
          changed = true;
        }
      }
    }
    return changed;
  }

  async function processQueue() {
    const now = Date.now();
    const due = [];
    for (const [y, days] of Object.entries(state.posts)) {
      for (const [d, entry] of Object.entries(days)) {
        for (const n of NETWORKS) {
          const e = entry[n];
          if (e?.status === 'pendiente' && (e.nextAt || 0) <= now) due.push({ year: Number(y), day: Number(d), n, e });
        }
      }
    }
    due.sort((a, b) => (a.e.queuedAt || 0) - (b.e.queuedAt || 0));
    for (const { year, day, n, e } of due.slice(0, 3)) {
      // Con la red apagada, o la automática parada, lo automático espera; lo manual sale igualmente
      if (!state.settings[n] || (!e.manual && !state.settings.auto)) continue;
      e.attempts = (e.attempts || 0) + 1;
      e.lastTryAt = Date.now();
      try {
        const out = await sendPhoto(n, year, day, async () => {
          e.status = 'publicando';
          await saveState();
        });
        Object.assign(e, { status: 'enviada', sentAt: Date.now(), error: null, nextAt: null, ...out });
      } catch (err) {
        e.error = err.message;
        if (err.uncertain && e.status === 'publicando') {
          e.status = 'error';
          e.error = `${err.message} Puede que se haya enviado: mira Buffer antes de reintentar.`;
        } else if (err.retry && e.attempts < MAX_ATTEMPTS && e.status !== 'publicando') {
          e.status = 'pendiente';
          e.nextAt = Date.now() + RETRY_MS[Math.min(e.attempts - 1, RETRY_MS.length - 1)];
        } else {
          e.status = 'error';
        }
        console.warn(`[redes] ${NAMES[n]} ${year}/${day}: ${e.error}`);
      }
      await saveState();
    }
  }

  /** Confirma en Buffer las publicaciones enviadas: publicada o error. */
  async function verifySent() {
    const now = Date.now();
    let changed = false;
    const items = [];
    for (const [y, days] of Object.entries(state.posts)) {
      for (const [d, entry] of Object.entries(days)) {
        for (const n of NETWORKS) if (['enviada', 'sin confirmar'].includes(entry[n]?.status)) items.push({ y, d, n, e: entry[n] });
      }
    }
    for (const t of state.tests) if (['enviada', 'sin confirmar'].includes(t.status)) items.push({ y: t.year, d: t.day, n: t.network, e: t });
    for (const { n, e } of items.slice(0, 6)) {
      if (now < (e.dueAt || e.sentAt || 0) + VERIFY_AFTER_MS) continue;
      try {
        const result = await checkPost(secrets.channels[n].id, e.postId);
        if (result) {
          Object.assign(e, result, { at: now });
          changed = true;
        } else if (e.status === 'enviada' && now > (e.dueAt || e.sentAt) + VERIFY_UNTIL_MS) {
          // No se da por publicada sin que Buffer lo diga; se sigue comprobando por si llega después
          e.note = 'Buffer no lo ha confirmado: míralo en Buffer antes de reintentar.';
          e.status = 'sin confirmar';
          changed = true;
        }
      } catch {
        // La comprobación es opcional: si falla, se deja como enviada y se vuelve a mirar
      }
    }
    return changed;
  }

  async function tick() {
    if (busy) return;
    busy = true;
    try {
      await loadState();
      await loadSecrets();
      if (!secrets?.apiKey) return;
      if (await enqueueNew()) await saveState();
      await processQueue();
      if (await verifySent()) await saveState();
    } catch (err) {
      console.warn(`[redes] ${scrub(err?.message, keys())}`);
    } finally {
      busy = false;
    }
  }

  /* ---------- API del panel ---------- */

  async function getStatus() {
    await loadState();
    await loadSecrets();
    const warnings = [];
    const items = [];
    for (const [y, days] of Object.entries(state.posts)) {
      for (const [d, entry] of Object.entries(days)) {
        for (const n of NETWORKS) {
          const e = entry[n];
          if (!e) continue;
          items.push({ year: Number(y), day: Number(d), network: n, status: e.status, error: e.error || null, note: e.note || null,
            attempts: e.attempts || 0, nextAt: e.nextAt || null, at: e.at || e.sentAt || null, manual: Boolean(e.manual) });
          if (e.status === 'error') warnings.push(`${NAMES[n]}: no se pudo publicar el día ${d}${Number(y) !== 2027 ? ` de ${y}` : ''}.`);
        }
      }
    }
    for (const it of items) if (it.status === 'sin confirmar') warnings.push(`${NAMES[it.network]}: Buffer no ha confirmado el día ${it.day}. Míralo en Buffer.`);
    items.sort((a, b) => (b.year - a.year) || (b.day - a.day));
    const connected = Boolean(secrets?.apiKey);
    const channels = connected ? { ig: secrets.channels?.ig?.name || null, threads: secrets.channels?.threads?.name || null } : { ig: null, threads: null };
    if (connected) {
      for (const n of NETWORKS) if (!channels[n]) warnings.push(`En Buffer no hay una cuenta de ${NAMES[n]} conectada.`);
    }
    return { connected, channels, settings: state.settings, warnings, items: items.slice(0, 60), tests: state.tests.slice(0, MAX_TESTS_KEPT) };
  }

  async function dayStates(year) {
    await loadState();
    const out = {};
    for (const [d, entry] of Object.entries(state.posts[String(year)] || {})) {
      out[d] = {};
      for (const n of NETWORKS) if (entry[n]) out[d][n] = entry[n].status;
    }
    return out;
  }

  async function updateSettings(input) {
    await loadState();
    const s = { ...state.settings };
    for (const k of ['ig', 'threads', 'captionEnabled']) if (typeof input[k] === 'boolean') s[k] = input[k];
    if (typeof input.auto === 'boolean' && input.auto !== s.auto) {
      await loadSecrets();
      if (input.auto && !secrets?.apiKey) throw new RedesError('Conecta Buffer antes de activar la publicación automática.');
      s.auto = input.auto;
      // Solo se publican las fotos que se hagan públicas a partir de este momento
      s.autoSince = input.auto ? Date.now() : null;
    }
    if (typeof input.captionTemplate === 'string') {
      const t = input.captionTemplate.replace(/\r\n?/g, '\n').trim();
      if ([...t].length > MAX_TEMPLATE_CHARS) throw new RedesError(`El pie admite como mucho ${MAX_TEMPLATE_CHARS} caracteres.`);
      s.captionTemplate = t;
    }
    state.settings = s;
    await saveState();
    return s;
  }

  async function setAccount(apiKey) {
    await loadState();
    try {
      await connect(apiKey);
    } catch (err) {
      throw err instanceof RedesError ? new RedesError(scrub(err.message, [String(apiKey)])) : err;
    }
  }

  async function removeAccount() {
    await loadState();
    await loadSecrets();
    secrets = null;
    await fsp.unlink(SECRETS_PATH).catch(() => {});
    if (!process.env.BUFFER_SECRETS_FILE) await fsp.unlink(LEGACY_SECRETS_PATH).catch(() => {});
    state.settings = { ...state.settings, auto: false, autoSince: null };
    await saveState();
  }

  function validateNetworks(networks) {
    const list = NETWORKS.filter((n) => networks.includes(n));
    if (!list.length) throw new RedesError('Elige al menos una red.');
    for (const n of list) if (!secrets?.channels?.[n]) throw new RedesError(`En Buffer no hay ninguna cuenta de ${NAMES[n]} conectada.`);
    return list;
  }

  /** Publicación de prueba: de verdad, pero no cuenta como publicada ni toca el estado de la foto. */
  async function startTest(year, day, networks) {
    await loadState();
    await loadSecrets();
    const list = validateNetworks(networks);
    const photo = await getPhoto(year, day);
    if (!photo?.exists) throw new RedesError('Ese día no tiene foto.');
    if (!photo.isPublic) throw new RedesError('Esa foto aún no es pública.');
    if (!photo.imageFresh) throw new RedesError('Falta la imagen 3:4 de esa foto: abre /admin para que se prepare.');
    if (testing) throw new RedesError('Ya hay una prueba en marcha.');
    const made = list.map((n) => ({ id: crypto.randomBytes(6).toString('hex'), year, day, network: n, status: 'en curso', startedAt: Date.now() }));
    state.tests = [...made, ...state.tests].slice(0, MAX_TESTS_KEPT);
    await saveState();
    testing = true;
    (async () => {
      try {
        for (const t of made) {
          try {
            const out = await sendPhoto(t.network, year, day, async () => {
              t.status = 'publicando';
              await saveState();
            });
            Object.assign(t, { status: 'enviada', sentAt: Date.now(), error: null, ...out });
          } catch (err) {
            Object.assign(t, { status: 'error', error: err.message });
          }
          await saveState();
        }
      } finally {
        testing = false;
      }
    })();
  }

  /** Publicación real de una foto concreta (por ejemplo, una de antes de activar la automática). */
  async function publishNow(year, day, networks, { confirmTest = false } = {}) {
    await loadState();
    await loadSecrets();
    const list = validateNetworks(networks);
    const photo = await getPhoto(year, day);
    if (!photo?.exists) throw new RedesError('Ese día no tiene foto.');
    if (!photo.isPublic) throw new RedesError('Esa foto aún no es pública.');
    const tested = testedOn(year, day, list);
    if (tested.length && !confirmTest) {
      throw new RedesError(`El día ${day} ya salió como prueba en ${tested.map((n) => NAMES[n]).join(' y ')}. Bórrala en la red y vuelve a publicar confirmando.`);
    }
    const entry = entryFor(year, day, true);
    const taken = list.filter((n) => entry[n]);
    if (taken.length) throw new RedesError(`Ya está en la lista de ${taken.map((n) => NAMES[n]).join(' y ')}. Si falló, usa «Reintentar».`);
    const now = Date.now();
    for (const n of list) entry[n] = { status: 'pendiente', attempts: 0, nextAt: now, queuedAt: now, manual: true };
    await saveState();
    setTimeout(tick, 100);
  }

  async function retry(year, day, network) {
    await loadState();
    const e = entryFor(year, day)?.[network];
    if (!e || e.status !== 'error') throw new RedesError('No hay nada que reintentar.');
    Object.assign(e, { status: 'pendiente', attempts: 0, nextAt: Date.now(), error: null });
    await saveState();
    setTimeout(tick, 100);
  }

  async function forgetTest(id) {
    await loadState();
    state.tests = state.tests.filter((t) => t.id !== id || t.status === 'en curso' || t.status === 'publicando');
    await saveState();
  }

  function start() {
    setTimeout(tick, 5000).unref();
    setInterval(tick, TICK_MS).unref();
  }

  return {
    start, tick, getStatus, dayStates, updateSettings, setAccount, removeAccount,
    startTest, publishNow, retry, forgetTest, resolveLink, secretsPath: SECRETS_PATH
  };
}
