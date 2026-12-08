/**
 * Publicación en redes (Instagram y Threads) con las API oficiales de Meta.
 *
 * - Automática solo a partir de SOCIAL_AUTO_FROM (por defecto el 1 de enero de 2027, hora de Madrid)
 *   y solo para fotos que se hacen públicas desde esa fecha.
 * - Modo de prueba: solo desde /admin, a propósito, y no cuenta como publicación del día.
 * - Estado por foto y red en data/redes.json (publicada / pendiente / error) para no duplicar nunca.
 * - Los tokens viven en un archivo privado FUERA del repositorio (SOCIAL_SECRETS_FILE,
 *   por defecto ~/.365fotos/redes-secretos.json, permisos 600) o en variables de entorno.
 *   Nunca se devuelven al navegador ni se escriben en el log.
 * - Cualquier fallo aquí se queda aquí: la web sigue igual.
 */
import fsp from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';

// Los hosts solo se cambian para pruebas locales contra un servidor simulado
const IG_HOST = process.env.META_IG_HOST || 'https://graph.instagram.com';
const IG_VERSION = process.env.META_IG_API_VERSION || 'v25.0';
// Inicio de sesión de Facebook: Meta ya no ofrece el de Instagram a las apps nuevas
const FB_HOST = process.env.META_FB_HOST || 'https://graph.facebook.com';
const FB_VERSION = process.env.META_FB_API_VERSION || 'v25.0';
const TH_HOST = process.env.META_THREADS_HOST || 'https://graph.threads.net';
const TH_VERSION = process.env.META_THREADS_API_VERSION || 'v1.0';

const DAY_MS = 24 * 60 * 60 * 1000;
const NETWORKS = ['ig', 'threads'];
const NETWORK_NAMES = { ig: 'Instagram', threads: 'Threads' };
const DEFAULT_AUTO_FROM = '2027-01-01T00:00:00+01:00';
// Si el servidor estuvo parado, no se publican fotos de hace más de estos días (nada de avalanchas)
const CATCH_UP_MS = 3 * DAY_MS;
// Reintentos: a los 5 min, 15 min, 1 h, 3 h y 8 h; después queda en error para revisarlo
const RETRY_DELAYS_MS = [5, 15, 60, 180, 480].map((m) => m * 60 * 1000);
const MAX_ATTEMPTS = RETRY_DELAYS_MS.length + 1;
const TICK_MS = 60 * 1000;
const IMAGE_LINK_MS = 30 * 60 * 1000;
const TOKEN_WARN_MS = 10 * DAY_MS;
const TOKEN_REFRESH_EVERY_MS = 7 * DAY_MS;
const MAX_TESTS_KEPT = 20;
const CAPTION_LIMITS = { ig: 2200, threads: 500 };
const MAX_TEMPLATE_CHARS = 1000;

export const DEFAULT_CAPTION_TEMPLATE = 'Día {dia} · 365Fotos.es\n{url}';

const DEFAULT_SETTINGS = {
  auto: true,
  ig: true,
  threads: true,
  captionEnabled: true,
  captionTemplate: DEFAULT_CAPTION_TEMPLATE
};

const MONTHS = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto',
  'septiembre', 'octubre', 'noviembre', 'diciembre'];

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

/** Quita cualquier token que pudiera colarse en un mensaje de error. */
function scrub(text, secrets = []) {
  let out = String(text || '').slice(0, 400);
  for (const s of secrets) if (s && s.length > 8) out = out.split(s).join('***');
  return out.replace(/access_token=[^&\s"]+/gi, 'access_token=***');
}

class MetaError extends Error {
  constructor(message, { uncertain = false, permanent = false } = {}) {
    super(message);
    this.uncertain = uncertain; // pudo publicarse: no se reintenta solo
    this.permanent = permanent; // no tiene arreglo reintentando (token caducado, permisos...)
  }
}

async function metaRequest(method, url, params, token) {
  const body = new URLSearchParams(token ? { ...params, access_token: token } : params);
  const target = method === 'GET' ? `${url}?${body}` : url;
  let res;
  try {
    res = await fetch(target, {
      method,
      headers: method === 'GET' ? {} : { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: method === 'GET' ? undefined : body,
      signal: AbortSignal.timeout(45000)
    });
  } catch (err) {
    throw new MetaError(`Sin respuesta de Meta (${err?.name === 'TimeoutError' ? 'tiempo agotado' : 'red'}).`, { uncertain: true });
  }
  const text = await res.text().catch(() => '');
  let data = {};
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = {};
  }
  if (!res.ok || data.error) {
    const e = data.error || {};
    const code = Number(e.code);
    // 190: token no válido o caducado; 10/200-299: permisos
    const permanent = code === 190 || code === 10 || (code >= 200 && code < 300);
    const msg = e.error_user_msg || e.message || `Error ${res.status}`;
    throw new MetaError(`${msg}${code ? ` (código ${code})` : ''}`, { permanent });
  }
  return data;
}

/** Caducado solo si tiene fecha: el token de página de Facebook no caduca (expiresAt null). */
function isExpired(a, now = Date.now()) {
  return Boolean(a?.expiresAt) && a.expiresAt <= now;
}

function emptySecrets() {
  return { ig: null, threads: null };
}

export function createSocial(opts) {
  const {
    dataDir,
    siteUrl,
    timeZone,
    writeJsonAtomic,
    readJsonFile,
    getPhoto, // (year, day) => { exists, isPublic, moment, caption, igPath, igFresh, redesPath, redesFresh } | null
    listYears, // () => [años]
    listPublicDays // (year) => [días visibles al público]
  } = opts;

  const STATE_PATH = path.join(dataDir, 'redes.json');
  const SECRETS_PATH = process.env.SOCIAL_SECRETS_FILE
    || path.join(os.homedir(), '.365fotos', 'redes-secretos.json');
  const AUTO_FROM = (() => {
    const t = Date.parse(process.env.SOCIAL_AUTO_FROM || DEFAULT_AUTO_FROM);
    return Number.isFinite(t) ? t : Date.parse(DEFAULT_AUTO_FROM);
  })();

  let state = null; // { settings, posts: { [year]: { [day]: { ig, threads } } }, tests: [] }
  let secrets = null;
  let busy = false;
  let lastTokenCheck = 0;
  const imageLinks = new Map(); // token → { absPath, expires }
  const runningTests = new Map();

  /* ---------- Persistencia ---------- */

  async function loadState() {
    if (state) return state;
    const raw = await readJsonFile(STATE_PATH, {});
    state = {
      settings: { ...DEFAULT_SETTINGS, ...(raw.settings || {}) },
      posts: raw.posts && typeof raw.posts === 'object' ? raw.posts : {},
      tests: Array.isArray(raw.tests) ? raw.tests : []
    };
    // Una publicación cortada a medias (reinicio) puede haber salido: se deja para revisar a mano
    let changed = false;
    for (const y of Object.values(state.posts)) {
      for (const entry of Object.values(y)) {
        for (const n of NETWORKS) {
          if (entry[n]?.status === 'publicando') {
            entry[n].status = 'error';
            entry[n].error = 'Se cortó mientras se publicaba. Mira la red antes de reintentar.';
            changed = true;
          }
        }
      }
    }
    for (const t of state.tests) {
      if (t.status === 'publicando') {
        t.status = 'error';
        t.error = 'Se cortó mientras se publicaba.';
        changed = true;
      }
    }
    if (changed) await saveState();
    return state;
  }

  async function saveState() {
    await fsp.mkdir(dataDir, { recursive: true });
    await writeJsonAtomic(STATE_PATH, state);
  }

  async function loadSecrets() {
    if (secrets) return secrets;
    const raw = await readJsonFile(SECRETS_PATH, {});
    secrets = { ...emptySecrets(), ...raw };
    // Variables de entorno: sirven de punto de partida si el archivo no tiene esa cuenta
    const seeds = { ig: process.env.META_IG_TOKEN, threads: process.env.META_THREADS_TOKEN };
    for (const n of NETWORKS) {
      if (!secrets[n] && seeds[n]) {
        try {
          await connectAccount(n, seeds[n]);
        } catch (err) {
          console.warn(`[redes] No se pudo usar el token de ${NETWORK_NAMES[n]} de las variables de entorno: ${scrub(err.message, [seeds[n]])}`);
        }
      }
    }
    return secrets;
  }

  async function saveSecrets() {
    const dir = path.dirname(SECRETS_PATH);
    await fsp.mkdir(dir, { recursive: true, mode: 0o700 });
    const tmp = path.join(dir, `.${path.basename(SECRETS_PATH)}.${crypto.randomBytes(6).toString('hex')}.tmp`);
    await fsp.writeFile(tmp, JSON.stringify(secrets, null, 2) + '\n', { mode: 0o600 });
    await fsp.rename(tmp, SECRETS_PATH);
  }

  function allTokens() {
    return NETWORKS.map((n) => secrets?.[n]?.token).filter(Boolean);
  }

  /* ---------- Cuentas y tokens ---------- */

  async function threadsTokenInfo(token) {
    try {
      const d = await metaRequest('GET', `${TH_HOST}/${TH_VERSION}/debug_token`, { input_token: token }, token);
      const info = d.data || {};
      return {
        expiresAt: Number(info.expires_at) > 0 ? Number(info.expires_at) * 1000 : null,
        scopes: Array.isArray(info.scopes) ? info.scopes : null
      };
    } catch {
      return { expiresAt: null, scopes: null };
    }
  }

  /** Instagram por Facebook: token de usuario corto + app → token de página permanente + id de Instagram. */
  async function connectInstagramViaFacebook(token, appId, appSecret) {
    const now = Date.now();
    const gv = `${FB_HOST}/${FB_VERSION}`;
    const ex = await metaRequest('GET', `${gv}/oauth/access_token`, {
      grant_type: 'fb_exchange_token', client_id: appId, client_secret: appSecret, fb_exchange_token: token
    }, null);
    const userToken = ex.access_token;
    if (!userToken) throw new MetaError('Facebook no devolvió el token de larga duración.');
    const acc = await metaRequest('GET', `${gv}/me/accounts`, {
      fields: 'name,access_token,instagram_business_account{id,username}', limit: '50'
    }, userToken);
    const pages = Array.isArray(acc.data) ? acc.data : [];
    const page = pages.find((p) => p.instagram_business_account?.id && p.access_token);
    if (!page) {
      throw new MetaError('No encuentro ninguna página de Facebook con una cuenta de Instagram profesional vinculada. Vincúlalas y genera el token marcando esa página y esa cuenta.');
    }
    const igId = String(page.instagram_business_account.id);
    const me = await metaRequest('GET', `${gv}/${igId}`, { fields: 'username' }, page.access_token);
    return {
      token: page.access_token, userId: igId, username: me.username || page.instagram_business_account.username || '',
      accountType: 'FACEBOOK', kind: 'fb', pageName: page.name || '',
      savedAt: now, refreshedAt: now, expiresAt: null, neverExpires: true, expiresEstimated: false, refreshError: null
    };
  }

  async function connectAccount(network, rawToken, appSecret = '', appId = '') {
    const token = String(rawToken || '').trim();
    if (!/^[A-Za-z0-9_\-|.]{20,2048}$/.test(token)) throw new MetaError('El token no tiene un formato válido.');
    const now = Date.now();
    let account;
    if (network === 'ig' && appId) {
      if (!/^\d{5,25}$/.test(appId)) throw new MetaError('El ID de la app son solo números.');
      if (!appSecret) throw new MetaError('Falta la clave secreta de la app.');
      account = await connectInstagramViaFacebook(token, appId, appSecret);
    } else if (network === 'ig') {
      const me = await metaRequest('GET', `${IG_HOST}/${IG_VERSION}/me`, { fields: 'user_id,username,account_type' }, token);
      const userId = String(me.user_id || me.id || '');
      if (!userId) throw new MetaError('Instagram no devolvió el id de la cuenta.');
      account = {
        token, userId, username: me.username || '', accountType: me.account_type || '',
        savedAt: now, refreshedAt: now, expiresAt: now + 60 * DAY_MS, expiresEstimated: true, refreshError: null
      };
    } else if (network === 'threads') {
      let tok = token;
      let info = await threadsTokenInfo(tok);
      // Token de 1 hora: con la clave secreta de la app se cambia por uno de 60 días
      if (info.expiresAt && info.expiresAt - now < DAY_MS && appSecret) {
        const ex = await metaRequest('GET', `${TH_HOST}/access_token`, { grant_type: 'th_exchange_token', client_secret: appSecret }, tok);
        if (ex.access_token) {
          tok = ex.access_token;
          info = { ...(await threadsTokenInfo(tok)) };
          if (!info.expiresAt && ex.expires_in) info.expiresAt = now + Number(ex.expires_in) * 1000;
        }
      }
      const me = await metaRequest('GET', `${TH_HOST}/${TH_VERSION}/me`, { fields: 'id,username' }, tok);
      if (!me.id) throw new MetaError('Threads no devolvió el id de la cuenta.');
      if (info.scopes && !info.scopes.includes('threads_content_publish')) {
        throw new MetaError('Al token le falta el permiso threads_content_publish.');
      }
      account = {
        token: tok, userId: String(me.id), username: me.username || '',
        savedAt: now, refreshedAt: now,
        expiresAt: info.expiresAt || now + 60 * DAY_MS, expiresEstimated: !info.expiresAt, refreshError: null
      };
    } else {
      throw new MetaError('Red desconocida.');
    }
    secrets = secrets || emptySecrets();
    secrets[network] = account;
    await saveSecrets();
    return account;
  }

  async function refreshToken(network) {
    const acct = secrets?.[network];
    if (!acct?.token || acct.neverExpires) return;
    try {
      const url = network === 'ig' ? `${IG_HOST}/refresh_access_token` : `${TH_HOST}/refresh_access_token`;
      const grant = network === 'ig' ? 'ig_refresh_token' : 'th_refresh_token';
      const d = await metaRequest('GET', url, { grant_type: grant }, acct.token);
      if (!d.access_token) throw new MetaError('Respuesta sin token.');
      acct.token = d.access_token;
      acct.refreshedAt = Date.now();
      acct.expiresAt = Date.now() + (Number(d.expires_in) > 0 ? Number(d.expires_in) * 1000 : 60 * DAY_MS);
      acct.expiresEstimated = !(Number(d.expires_in) > 0);
      acct.refreshError = null;
    } catch (err) {
      acct.refreshError = scrub(err.message, allTokens());
      acct.refreshErrorAt = Date.now();
    }
    await saveSecrets();
  }

  /** Renueva cada semana (Meta exige que el token tenga más de 24 h y no haya caducado). */
  async function maybeRefreshTokens() {
    const now = Date.now();
    if (now - lastTokenCheck < 6 * 60 * 60 * 1000) return;
    lastTokenCheck = now;
    for (const n of NETWORKS) {
      const a = secrets?.[n];
      if (!a?.token || a.neverExpires || isExpired(a, now)) continue;
      const age = now - (a.refreshedAt || a.savedAt || 0);
      const lastFail = a.refreshErrorAt || 0;
      if (age > DAY_MS + 60000 && (age > TOKEN_REFRESH_EVERY_MS || a.expiresAt - now < 20 * DAY_MS)
        && now - lastFail > 6 * 60 * 60 * 1000) {
        await refreshToken(n);
      }
    }
  }

  /* ---------- Imagen pública temporal para que Meta la descargue ---------- */

  function makeImageLink(absPath) {
    const now = Date.now();
    for (const [k, v] of imageLinks) if (v.expires < now) imageLinks.delete(k);
    const token = crypto.randomBytes(24).toString('base64url');
    imageLinks.set(token, { absPath, expires: now + IMAGE_LINK_MS });
    return `${siteUrl}/api/redes/img/${token}.jpg`;
  }

  /** Ruta del archivo de un enlace temporal válido, o null. */
  function resolveImageLink(token) {
    const link = imageLinks.get(String(token || ''));
    if (!link || link.expires < Date.now()) return null;
    return link.absPath;
  }

  /* ---------- Texto del pie ---------- */

  function buildCaption(network, year, day, photoCaption) {
    const s = state.settings;
    if (!s.captionEnabled) return '';
    const date = new Date(Date.UTC(year, 0, day));
    const fecha = `${date.getUTCDate()} de ${MONTHS[date.getUTCMonth()]} de ${year}`;
    const text = String(s.captionTemplate || '')
      .replaceAll('{dia}', String(day))
      .replaceAll('{fecha}', fecha)
      .replaceAll('{texto}', photoCaption || '')
      .replaceAll('{url}', `${siteUrl}/${year}/${day}`)
      .split('\n').map((l) => l.trim()).filter((l, i, arr) => l || (i > 0 && arr[i - 1]))
      .join('\n').trim();
    const limit = CAPTION_LIMITS[network];
    return [...text].length > limit ? [...text].slice(0, limit - 1).join('') + '…' : text;
  }

  /* ---------- Publicar en cada red ---------- */

  async function publishInstagram(acct, imageUrl, caption, onPublishing) {
    const base = acct.kind === 'fb' ? `${FB_HOST}/${FB_VERSION}` : `${IG_HOST}/${IG_VERSION}`;
    const params = { image_url: imageUrl };
    if (caption) params.caption = caption;
    const container = await metaRequest('POST', `${base}/${acct.userId}/media`, params, acct.token);
    if (!container.id) throw new MetaError('Instagram no creó el contenedor.');
    // Espera a que Instagram procese la imagen (máximo unos 4 minutos)
    let status = 'IN_PROGRESS';
    for (let i = 0; i < 24 && status !== 'FINISHED'; i++) {
      await sleep(i === 0 ? 3000 : 10000);
      const d = await metaRequest('GET', `${base}/${container.id}`, { fields: 'status_code' }, acct.token).catch(() => ({}));
      status = d.status_code || status;
      if (status === 'ERROR' || status === 'EXPIRED') throw new MetaError(`Instagram no aceptó la imagen (${status}).`);
    }
    if (status !== 'FINISHED') throw new MetaError('Instagram tardó demasiado en procesar la imagen.');
    await onPublishing();
    // Si aquí no hay respuesta, puede haberse publicado igualmente: quien llama no reintenta solo
    const published = await metaRequest('POST', `${base}/${acct.userId}/media_publish`, { creation_id: container.id }, acct.token);
    const out = { mediaId: String(published.id || ''), permalink: '' };
    if (out.mediaId) {
      const p = await metaRequest('GET', `${base}/${out.mediaId}`, { fields: 'permalink' }, acct.token).catch(() => ({}));
      out.permalink = p.permalink || '';
    }
    return out;
  }

  async function publishThreads(acct, imageUrl, caption, altText, onPublishing) {
    const base = `${TH_HOST}/${TH_VERSION}`;
    const params = { media_type: 'IMAGE', image_url: imageUrl, alt_text: altText };
    if (caption) params.text = caption;
    const container = await metaRequest('POST', `${base}/${acct.userId}/threads`, params, acct.token);
    if (!container.id) throw new MetaError('Threads no creó el contenedor.');
    // Meta recomienda esperar unos 30 s antes de publicar
    let status = 'IN_PROGRESS';
    for (let i = 0; i < 20 && status !== 'FINISHED'; i++) {
      await sleep(i === 0 ? 30000 : 10000);
      const d = await metaRequest('GET', `${base}/${container.id}`, { fields: 'status,error_message' }, acct.token).catch(() => ({}));
      status = d.status || status;
      if (status === 'ERROR' || status === 'EXPIRED') {
        throw new MetaError(`Threads no aceptó la imagen (${d.error_message || status}).`);
      }
    }
    if (status !== 'FINISHED') throw new MetaError('Threads tardó demasiado en procesar la imagen.');
    await onPublishing();
    const published = await metaRequest('POST', `${base}/${acct.userId}/threads_publish`, { creation_id: container.id }, acct.token);
    const out = { mediaId: String(published.id || ''), permalink: '' };
    if (out.mediaId) {
      const p = await metaRequest('GET', `${base}/${out.mediaId}`, { fields: 'permalink' }, acct.token).catch(() => ({}));
      out.permalink = p.permalink || '';
    }
    return out;
  }

  /** Publica una foto en una red. Lanza MetaError si falla. */
  async function publishPhoto(network, year, day, onPublishing) {
    const acct = secrets?.[network];
    if (!acct?.token) throw new MetaError(`${NETWORK_NAMES[network]} no está conectado.`, { permanent: true });
    if (isExpired(acct)) {
      throw new MetaError(`El token de ${NETWORK_NAMES[network]} ha caducado. Conéctalo de nuevo en /admin.`, { permanent: true });
    }
    const photo = await getPhoto(year, day);
    if (!photo?.exists) throw new MetaError('La foto ya no existe.', { permanent: true });
    // Instagram: versión con proporción admitida (4:5); Threads: la foto entera en JPEG
    const file = network === 'ig' ? photo.igPath : photo.redesPath;
    const fresh = network === 'ig' ? photo.igFresh : photo.redesFresh;
    if (!file || !fresh) throw new MetaError('Falta la imagen para redes: abre /admin para que se genere.');
    const imageUrl = makeImageLink(file);
    const caption = buildCaption(network, year, day, photo.caption);
    try {
      if (network === 'ig') return await publishInstagram(acct, imageUrl, caption, onPublishing);
      return await publishThreads(acct, imageUrl, caption, `Fotografía del día ${day} de 365Fotos.es`, onPublishing);
    } catch (err) {
      if (err instanceof MetaError) {
        err.message = scrub(err.message, allTokens());
        throw err;
      }
      throw new MetaError(scrub(err?.message || 'Error desconocido', allTokens()));
    }
  }

  /* ---------- Cola automática ---------- */

  function entryFor(year, day, create = false) {
    const y = String(year);
    if (!state.posts[y]) {
      if (!create) return null;
      state.posts[y] = {};
    }
    if (!state.posts[y][day] && create) state.posts[y][day] = {};
    return state.posts[y][day] || null;
  }

  function autoActive(now = Date.now()) {
    return Boolean(state.settings.auto) && now >= AUTO_FROM;
  }

  async function enqueueNew() {
    const now = Date.now();
    if (!autoActive(now)) return false;
    let changed = false;
    for (const year of await listYears()) {
      for (const day of await listPublicDays(year)) {
        const photo = await getPhoto(year, day);
        if (!photo?.isPublic || !photo.moment) continue;
        if (photo.moment < AUTO_FROM || now - photo.moment > CATCH_UP_MS) continue;
        for (const n of NETWORKS) {
          if (!state.settings[n] || !secrets?.[n]?.token) continue;
          const entry = entryFor(year, day, true);
          if (entry[n]) continue; // ya publicada, en cola o con error: nunca se duplica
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
    for (const { year, day, n, e } of due.slice(0, 4)) {
      // Con la automática desactivada o la red apagada, lo que quede en cola espera
      if (!state.settings.auto || !state.settings[n]) continue;
      const photo = await getPhoto(year, day);
      if (!photo?.exists || !photo.isPublic) {
        if (!photo?.exists) {
          e.status = 'omitida';
          e.error = 'La foto se borró antes de publicarse.';
          await saveState();
        }
        continue;
      }
      e.attempts = (e.attempts || 0) + 1;
      e.lastTryAt = Date.now();
      try {
        const out = await publishPhoto(n, year, day, async () => {
          e.status = 'publicando';
          await saveState();
        });
        Object.assign(e, { status: 'publicada', at: Date.now(), error: null, nextAt: null, ...out });
      } catch (err) {
        e.error = err.message;
        if (err.uncertain && e.status === 'publicando') {
          e.status = 'error';
          e.error = `${err.message} Puede que se haya publicado: mira la red antes de reintentar.`;
        } else if (err.permanent || e.attempts >= MAX_ATTEMPTS) {
          e.status = 'error';
        } else {
          e.status = 'pendiente';
          e.nextAt = Date.now() + RETRY_DELAYS_MS[Math.min(e.attempts - 1, RETRY_DELAYS_MS.length - 1)];
        }
        console.warn(`[redes] ${NETWORK_NAMES[n]} ${year}/${day}: ${e.error}`);
      }
      await saveState();
    }
  }

  async function tick() {
    if (busy) return;
    busy = true;
    try {
      await loadState();
      await loadSecrets();
      await maybeRefreshTokens();
      if (await enqueueNew()) await saveState();
      await processQueue();
    } catch (err) {
      console.warn(`[redes] ${scrub(err?.message, allTokens())}`);
    } finally {
      busy = false;
    }
  }

  /* ---------- API para el panel ---------- */

  function accountView(n, now) {
    const a = secrets?.[n];
    if (!a?.token) return { connected: false };
    return {
      connected: true,
      username: a.username,
      expiresAt: a.expiresAt,
      expiresEstimated: Boolean(a.expiresEstimated),
      refreshedAt: a.refreshedAt,
      refreshError: a.refreshError || null,
      neverExpires: Boolean(a.neverExpires),
      expired: isExpired(a, now),
      expiringSoon: !a.neverExpires && a.expiresAt - now < TOKEN_WARN_MS
    };
  }

  async function getStatus() {
    await loadState();
    await loadSecrets();
    const now = Date.now();
    const accounts = { ig: accountView('ig', now), threads: accountView('threads', now) };
    const warnings = [];
    for (const n of NETWORKS) {
      const a = accounts[n];
      if (!a.connected) continue;
      if (a.expired) warnings.push(`El token de ${NETWORK_NAMES[n]} ha caducado: conéctalo de nuevo.`);
      else if (a.expiringSoon) warnings.push(`El token de ${NETWORK_NAMES[n]} caduca pronto y no se ha podido renovar solo.`);
      else if (a.refreshError) warnings.push(`No se pudo renovar el token de ${NETWORK_NAMES[n]}: ${a.refreshError}`);
    }
    const items = [];
    for (const [y, days] of Object.entries(state.posts)) {
      for (const [d, entry] of Object.entries(days)) {
        for (const n of NETWORKS) {
          const e = entry[n];
          if (!e) continue;
          items.push({ year: Number(y), day: Number(d), network: n, status: e.status, error: e.error || null,
            attempts: e.attempts || 0, nextAt: e.nextAt || null, at: e.at || null, permalink: e.permalink || '' });
          if (e.status === 'error') warnings.push(`${NETWORK_NAMES[n]}: no se pudo publicar el día ${d}${Number(y) !== 2027 ? ` de ${y}` : ''}.`);
        }
      }
    }
    items.sort((a, b) => (b.year - a.year) || (b.day - a.day));
    return {
      settings: state.settings,
      autoFrom: AUTO_FROM,
      autoActive: autoActive(now),
      timeZone,
      accounts,
      warnings,
      items: items.slice(0, 60),
      tests: state.tests.slice(0, MAX_TESTS_KEPT)
    };
  }

  /** Estado resumido por día para las tarjetas del panel. */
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
    for (const k of ['auto', 'ig', 'threads', 'captionEnabled']) {
      if (typeof input[k] === 'boolean') s[k] = input[k];
    }
    if (typeof input.captionTemplate === 'string') {
      const t = input.captionTemplate.replace(/\r\n?/g, '\n').trim();
      if ([...t].length > MAX_TEMPLATE_CHARS) throw new MetaError(`El pie admite como mucho ${MAX_TEMPLATE_CHARS} caracteres.`);
      s.captionTemplate = t;
    }
    state.settings = s;
    await saveState();
    return s;
  }

  async function setAccount(network, token, appSecret, appId) {
    if (!NETWORKS.includes(network)) throw new MetaError('Red desconocida.');
    await loadSecrets();
    try {
      const a = await connectAccount(network, token, appSecret, appId);
      return { username: a.username };
    } catch (err) {
      throw new MetaError(scrub(err.message, [token, appSecret]));
    }
  }

  async function removeAccount(network) {
    if (!NETWORKS.includes(network)) throw new MetaError('Red desconocida.');
    await loadSecrets();
    secrets[network] = null;
    await saveSecrets();
  }

  /** Vuelve a poner en cola una publicación con error (decisión explícita desde el panel). */
  async function retry(year, day, network) {
    await loadState();
    const e = entryFor(year, day)?.[network];
    if (!e || e.status !== 'error') throw new MetaError('No hay nada que reintentar.');
    Object.assign(e, { status: 'pendiente', attempts: 0, nextAt: Date.now(), error: null });
    await saveState();
    setTimeout(tick, 100);
  }

  /** Publicación de prueba: solo desde el panel, siempre a propósito. No marca el día como publicado. */
  async function startTest(year, day, networks) {
    await loadState();
    await loadSecrets();
    const list = NETWORKS.filter((n) => networks.includes(n));
    if (list.length === 0) throw new MetaError('Elige al menos una red.');
    for (const n of list) {
      if (!secrets?.[n]?.token) throw new MetaError(`${NETWORK_NAMES[n]} no está conectado.`);
    }
    const photo = await getPhoto(year, day);
    if (!photo?.exists) throw new MetaError('Ese día no tiene foto.');
    if ([...runningTests.values()].some(Boolean)) throw new MetaError('Ya hay una prueba en marcha.');
    const ids = [];
    for (const n of list) {
      const t = { id: crypto.randomBytes(6).toString('hex'), year, day, network: n, status: 'en curso', startedAt: Date.now() };
      state.tests.unshift(t);
      ids.push(t);
    }
    state.tests = state.tests.slice(0, MAX_TESTS_KEPT);
    await saveState();
    runningTests.set('t', true);
    (async () => {
      try {
        for (const t of ids) {
          try {
            const out = await publishPhoto(t.network, year, day, async () => {
              t.status = 'publicando';
              await saveState();
            });
            Object.assign(t, { status: 'publicada', at: Date.now(), error: null, ...out });
          } catch (err) {
            Object.assign(t, { status: 'error', error: err.message });
          }
          await saveState();
        }
      } finally {
        runningTests.delete('t');
      }
    })();
    return ids.map((t) => t.id);
  }

  async function forgetTest(id) {
    await loadState();
    state.tests = state.tests.filter((t) => t.id !== id || t.status === 'en curso' || t.status === 'publicando');
    await saveState();
  }

  function start() {
    setTimeout(tick, 5000);
    setInterval(tick, TICK_MS).unref();
  }

  return {
    start,
    tick,
    getStatus,
    dayStates,
    updateSettings,
    setAccount,
    removeAccount,
    retry,
    startTest,
    forgetTest,
    resolveImageLink,
    secretsPath: SECRETS_PATH,
    autoFrom: AUTO_FROM
  };
}

export { MetaError };
