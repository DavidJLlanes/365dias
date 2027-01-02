/**
 * Sección «Redes» de /admin: publica en Instagram y Threads a través de Buffer.
 * La clave de Buffer solo se envía al conectar; el servidor nunca la devuelve.
 */

const NAMES = { ig: 'Instagram', threads: 'Threads' };
const STATUS = {
  pendiente: 'pendiente',
  publicando: 'enviando…',
  'en curso': 'en curso…',
  enviada: 'enviada a Buffer',
  publicada: 'publicada',
  'sin confirmar': 'sin confirmar',
  error: 'error'
};

async function readJson(res) {
  const text = await res.text().catch(() => '');
  try {
    return text ? JSON.parse(text) : {};
  } catch {
    return { error: `Respuesta inesperada del servidor (${res.status}).` };
  }
}

function fmtDate(ms, withTime = false) {
  if (!ms) return '';
  const opts = withTime
    ? { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Madrid' }
    : { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Europe/Madrid' };
  return new Intl.DateTimeFormat('es-ES', opts).format(new Date(ms));
}

export class RedesPanel {
  constructor(app) {
    this.app = app;
    this.dirty = false;
    this.confirming = null; // 'test' | 'publish'
    this.confirmTimer = null;
    this.pollTimer = null;
    const $ = (id) => document.getElementById(id);
    this.modeEl = $('redes-mode');
    if (!this.modeEl) return;
    this.warnEl = $('redes-warnings');
    this.logEl = $('redes-log');
    this.accountEl = $('redes-account-state');
    this.keyForm = $('redes-key-form');
    this.keyEl = $('redes-key');
    this.disconnectBtn = $('redes-disconnect');
    this.autoEl = $('redes-auto');
    this.autoNote = $('redes-auto-note');
    this.igEl = $('redes-ig');
    this.thEl = $('redes-threads');
    this.capOnEl = $('redes-caption-on');
    this.capEl = $('redes-caption');
    this.saveBtn = $('redes-save');
    this.dayEl = $('redes-test-day');
    this.testIgEl = $('redes-test-ig');
    this.testThEl = $('redes-test-threads');
    this.testBtn = $('redes-test-btn');
    this.publishBtn = $('redes-publish-btn');

    for (const el of [this.autoEl, this.igEl, this.thEl, this.capOnEl]) el.addEventListener('change', () => this.markDirty());
    this.capEl.addEventListener('input', () => this.markDirty());
    this.saveBtn.addEventListener('click', () => this.saveSettings());
    this.keyForm.addEventListener('submit', (e) => {
      e.preventDefault();
      this.connect();
    });
    this.disconnectBtn.addEventListener('click', () => this.onDisconnect());
    this.testBtn.addEventListener('click', () => this.onSend('test'));
    this.publishBtn.addEventListener('click', () => this.onSend('publish'));
    for (const el of [this.dayEl, this.testIgEl, this.testThEl]) el.addEventListener('change', () => this.resetConfirm());

    this.onPhotos();
    this.load();
  }

  async request(url, options = {}) {
    const res = await fetch(url, { cache: 'no-store', ...options });
    const data = await readJson(res);
    if (!res.ok) throw new Error(data.error || 'Error en redes');
    return data;
  }

  async load() {
    try {
      this.render(await this.request('/api/admin/redes'));
    } catch {
      this.modeEl.textContent = 'No disponible';
    }
  }

  /** Cada vez que el panel recarga las fotos: solo las que ya son públicas se pueden enviar. */
  onPhotos() {
    if (!this.dayEl) return;
    const prev = this.dayEl.value;
    const year = this.app.year;
    this.dayEl.innerHTML = '';
    for (const p of this.app.photos) {
      if (!p.hasPhoto || p.publishAt) continue;
      const opt = document.createElement('option');
      opt.value = `${year}:${p.day}`;
      opt.textContent = `${p.fullLabel} ${year}`;
      this.dayEl.appendChild(opt);
    }
    const has = (v) => [...this.dayEl.options].some((o) => o.value === v);
    if (prev && has(prev)) this.dayEl.value = prev;
    else if (this.dayEl.options.length) this.dayEl.selectedIndex = this.dayEl.options.length - 1;
    this.updateButtons();
  }

  markDirty() {
    this.dirty = true;
    this.saveBtn.disabled = false;
    this.capEl.disabled = !this.capOnEl.checked;
  }

  render(data) {
    this.data = data;
    const s = data.settings;
    this.modeEl.textContent = !data.connected
      ? 'Sin conectar'
      : s.auto ? `Automática desde el ${fmtDate(s.autoSince, true)}` : 'Automática desactivada';

    this.warnEl.innerHTML = '';
    for (const w of data.warnings) {
      const li = document.createElement('li');
      li.textContent = w;
      this.warnEl.appendChild(li);
    }
    this.warnEl.hidden = data.warnings.length === 0;

    const names = ['ig', 'threads'].map((n) => `${NAMES[n]}: ${data.channels[n] ? '@' + data.channels[n].replace(/^@/, '') : 'no conectado en Buffer'}`);
    this.accountEl.textContent = data.connected ? names.join(' · ') : 'Sin conectar';
    this.accountEl.classList.toggle('is-warn', data.connected && (!data.channels.ig || !data.channels.threads));
    this.keyForm.hidden = data.connected;
    this.disconnectBtn.hidden = !data.connected;

    if (!this.dirty) {
      this.autoEl.checked = Boolean(s.auto);
      this.igEl.checked = Boolean(s.ig);
      this.thEl.checked = Boolean(s.threads);
      this.capOnEl.checked = Boolean(s.captionEnabled);
      this.capEl.value = s.captionTemplate || '';
      this.capEl.disabled = !s.captionEnabled;
      this.saveBtn.disabled = true;
    }
    this.autoEl.disabled = !data.connected;
    this.autoNote.textContent = s.auto
      ? 'Solo se publican las fotos que se hagan públicas después de activarla, y solo las de hoy o ayer.'
      : 'Desactivada: no se publica nada solo. Al activarla, solo contarán las fotos que se hagan públicas a partir de ese momento.';

    this.testIgEl.disabled = !data.channels.ig;
    this.testThEl.disabled = !data.channels.threads;
    if (this.testIgEl.disabled) this.testIgEl.checked = false;
    if (this.testThEl.disabled) this.testThEl.checked = false;
    this.updateButtons();
    this.renderLog(data);

    const running = data.tests.some((t) => ['en curso', 'publicando', 'enviada'].includes(t.status))
      || data.items.some((i) => ['pendiente', 'publicando', 'enviada'].includes(i.status));
    clearTimeout(this.pollTimer);
    if (running) this.pollTimer = setTimeout(() => this.load(), 8000);
  }

  renderLog(data) {
    this.logEl.innerHTML = '';
    const rows = [
      ...data.tests.map((t) => ({ ...t, test: true, sortAt: t.sentAt || t.startedAt || 0 })),
      ...data.items.map((i) => ({ ...i, sortAt: i.at || i.nextAt || 0 }))
    ].sort((a, b) => b.sortAt - a.sortAt).slice(0, 30);

    for (const r of rows) {
      const li = document.createElement('li');
      li.className = `redes-row is-${r.status.replace(/\s+/g, '-')}`;
      const label = document.createElement('span');
      label.className = 'redes-row-label';
      label.textContent = `${r.test ? 'Prueba · ' : ''}Día ${r.day}${r.year !== 2027 ? ` de ${r.year}` : ''} · ${NAMES[r.network]}`;
      const st = document.createElement('span');
      st.className = 'redes-row-status';
      let text = STATUS[r.status] || r.status;
      const when = r.at || r.sentAt;
      if ((r.status === 'publicada' || r.status === 'enviada') && when) text += ` · ${fmtDate(when, true)}`;
      if (r.status === 'pendiente' && r.attempts > 0 && r.nextAt) text += ` · reintento ${fmtDate(r.nextAt, true)}`;
      st.textContent = text;
      li.append(label, st);
      const extra = r.error || r.note;
      if (extra) {
        const err = document.createElement('span');
        err.className = 'redes-row-error';
        err.textContent = extra;
        li.appendChild(err);
      }
      if (!r.test && r.status === 'error') li.appendChild(this.button('Reintentar', () => this.retry(r)));
      if (r.test && !['en curso', 'publicando'].includes(r.status)) {
        li.appendChild(this.button('Quitar de la lista', () => this.forgetTest(r.id), 'Solo la quita de esta lista; en la red bórrala tú'));
      }
      this.logEl.appendChild(li);
    }
  }

  button(text, onClick, title = '') {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'btn btn-ghost btn-sm';
    b.textContent = text;
    if (title) b.title = title;
    b.addEventListener('click', onClick);
    return b;
  }

  async saveSettings() {
    this.saveBtn.disabled = true;
    try {
      const data = await this.request('/api/admin/redes/ajustes', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          auto: this.autoEl.checked,
          ig: this.igEl.checked,
          threads: this.thEl.checked,
          captionEnabled: this.capOnEl.checked,
          captionTemplate: this.capEl.value
        })
      });
      this.dirty = false;
      this.render(data);
      this.app.showToast('Ajustes de redes guardados', 'ok');
    } catch (err) {
      this.saveBtn.disabled = false;
      this.app.showToast(err.message, 'error');
    }
  }

  async connect() {
    const apiKey = this.keyEl.value.trim();
    if (!apiKey) return;
    const btn = this.keyForm.querySelector('button');
    btn.disabled = true;
    btn.textContent = 'Comprobando…';
    try {
      const data = await this.request('/api/admin/redes/cuenta', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ apiKey })
      });
      this.keyForm.reset();
      this.render(data);
      this.app.showToast('Buffer conectado', 'ok');
    } catch (err) {
      this.app.showToast(err.message, 'error', 7000);
    } finally {
      btn.disabled = false;
      btn.textContent = 'Conectar';
    }
  }

  onDisconnect() {
    const btn = this.disconnectBtn;
    if (btn.dataset.confirm !== '1') {
      btn.dataset.confirm = '1';
      btn.textContent = 'Confirmar';
      btn.classList.add('btn-danger');
      setTimeout(() => {
        btn.dataset.confirm = '';
        btn.textContent = 'Desconectar';
        btn.classList.remove('btn-danger');
      }, 4000);
      return;
    }
    this.request('/api/admin/redes/cuenta', { method: 'DELETE' })
      .then((data) => {
        this.dirty = false;
        btn.dataset.confirm = '';
        btn.textContent = 'Desconectar';
        btn.classList.remove('btn-danger');
        this.render(data);
        this.app.showToast('Buffer desconectado', 'ok');
      })
      .catch((err) => this.app.showToast(err.message, 'error'));
  }

  /** ¿Esa foto ya salió como prueba en alguna de esas redes? */
  testedOn(year, day, networks) {
    const live = ['en curso', 'publicando', 'enviada', 'publicada', 'sin confirmar'];
    return (this.data?.tests || []).some((t) => t.year === year && t.day === day && networks.includes(t.network) && live.includes(t.status));
  }

  networks() {
    const out = [];
    if (this.testIgEl.checked && !this.testIgEl.disabled) out.push('ig');
    if (this.testThEl.checked && !this.testThEl.disabled) out.push('threads');
    return out;
  }

  updateButtons() {
    if (!this.testBtn) return;
    const off = !this.dayEl.value || this.networks().length === 0;
    this.testBtn.disabled = off;
    this.publishBtn.disabled = off;
    if (off) this.resetConfirm(false);
  }

  resetConfirm(refresh = true) {
    clearTimeout(this.confirmTimer);
    this.confirming = null;
    this.testBtn.textContent = 'Probar publicación en redes';
    this.publishBtn.textContent = 'Publicar';
    this.testBtn.classList.remove('btn-danger');
    this.publishBtn.classList.remove('btn-danger');
    if (refresh) this.updateButtons();
  }

  /** Dos pasos: el primer clic avisa, el segundo envía de verdad. */
  async onSend(kind) {
    const networks = this.networks();
    if (!this.dayEl.value || !networks.length) return;
    const btn = kind === 'test' ? this.testBtn : this.publishBtn;
    if (this.confirming !== kind) {
      this.resetConfirm(false);
      this.confirming = kind;
      const [y0, d0] = this.dayEl.value.split(':').map(Number);
      const tested = kind === 'publish' && this.testedOn(y0, d0, networks);
      btn.textContent = tested
        ? 'Ya salió como prueba: confirmar y publicar'
        : `Confirmar: se enviará a ${networks.map((n) => NAMES[n]).join(' y ')}`;
      btn.classList.add('btn-danger');
      this.confirmTimer = setTimeout(() => this.resetConfirm(), 6000);
      return;
    }
    const [year, day] = this.dayEl.value.split(':').map(Number);
    this.resetConfirm(false);
    btn.disabled = true;
    try {
      this.render(await this.request(`/api/admin/redes/${kind === 'test' ? 'prueba' : 'publicar'}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ year, day, networks, confirmTest: kind === 'publish' && this.testedOn(year, day, networks) })
      }));
      this.app.showToast('En marcha: tarda un par de minutos', 'ok');
    } catch (err) {
      this.app.showToast(err.message, 'error', 7000);
    }
    this.updateButtons();
  }

  async retry(r) {
    try {
      this.render(await this.request('/api/admin/redes/reintentar', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ year: r.year, day: r.day, network: r.network })
      }));
      setTimeout(() => this.load(), 8000);
    } catch (err) {
      this.app.showToast(err.message, 'error');
    }
  }

  async forgetTest(id) {
    try {
      this.render(await this.request(`/api/admin/redes/prueba?id=${encodeURIComponent(id)}`, { method: 'DELETE' }));
    } catch (err) {
      this.app.showToast(err.message, 'error');
    }
  }
}
