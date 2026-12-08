/**
 * Panel de Redes (Instagram y Threads) dentro de /admin.
 * Los tokens nunca vuelven al navegador: solo se envían al conectar.
 */

const NAMES = { ig: 'Instagram', threads: 'Threads' };
const STATUS = {
  publicada: 'publicada',
  pendiente: 'pendiente',
  publicando: 'publicando…',
  'en curso': 'en curso…',
  error: 'error',
  omitida: 'omitida'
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
    this.data = null;
    this.testConfirm = false;
    this.testTimer = null;
    this.pollTimer = null;
    this.dirty = false;

    this.modeEl = document.getElementById('redes-mode');
    this.warnEl = document.getElementById('redes-warnings');
    this.logEl = document.getElementById('redes-log');
    this.autoEl = document.getElementById('redes-auto');
    this.igEl = document.getElementById('redes-ig');
    this.thEl = document.getElementById('redes-threads');
    this.capOnEl = document.getElementById('redes-caption-on');
    this.capEl = document.getElementById('redes-caption');
    this.saveBtn = document.getElementById('redes-save');
    this.testDayEl = document.getElementById('redes-test-day');
    this.testIgEl = document.getElementById('redes-test-ig');
    this.testThEl = document.getElementById('redes-test-threads');
    this.testBtn = document.getElementById('redes-test-btn');
    if (!this.modeEl) return;

    for (const el of [this.autoEl, this.igEl, this.thEl, this.capOnEl]) {
      el.addEventListener('change', () => this.markDirty());
    }
    this.capEl.addEventListener('input', () => this.markDirty());
    this.saveBtn.addEventListener('click', () => this.saveSettings());
    this.testBtn.addEventListener('click', () => this.onTestClick());
    for (const el of [this.testDayEl, this.testIgEl, this.testThEl]) {
      el.addEventListener('change', () => this.resetTestConfirm());
    }

    for (const box of document.querySelectorAll('.redes-account')) {
      const red = box.dataset.red;
      const form = box.querySelector('[data-role="form"]');
      box.querySelector('[data-role="connect"]').addEventListener('click', () => {
        form.hidden = !form.hidden;
        if (!form.hidden) form.querySelector('input').focus();
      });
      box.querySelector('[data-role="disconnect"]').addEventListener('click', (e) => this.onDisconnect(red, e.currentTarget));
      form.addEventListener('submit', (e) => {
        e.preventDefault();
        this.connect(red, form);
      });
    }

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
    } catch (err) {
      this.modeEl.textContent = 'No disponible';
    }
  }

  onPhotos() {
    if (!this.testDayEl) return;
    const prev = this.testDayEl.value;
    this.testDayEl.innerHTML = '';
    const year = this.app.year;
    for (const p of this.app.photos) {
      if (!p.hasPhoto) continue;
      const opt = document.createElement('option');
      opt.value = `${year}:${p.day}`;
      opt.textContent = `${p.fullLabel} ${year}`;
      this.testDayEl.appendChild(opt);
    }
    if (prev && [...this.testDayEl.options].some((o) => o.value === prev)) this.testDayEl.value = prev;
    this.updateTestButton();
  }

  markDirty() {
    this.dirty = true;
    this.saveBtn.disabled = false;
    this.capEl.disabled = !this.capOnEl.checked;
  }

  render(data) {
    this.data = data;
    const s = data.settings;
    const from = fmtDate(data.autoFrom);
    this.modeEl.textContent = !s.auto
      ? 'Automática desactivada'
      : data.autoActive ? 'Automática activa' : `Automática desde el ${from}`;

    // Avisos
    this.warnEl.innerHTML = '';
    for (const w of data.warnings) {
      const li = document.createElement('li');
      li.textContent = w;
      this.warnEl.appendChild(li);
    }
    this.warnEl.hidden = data.warnings.length === 0;

    // Cuentas
    for (const box of document.querySelectorAll('.redes-account')) {
      const a = data.accounts[box.dataset.red] || {};
      const stateEl = box.querySelector('[data-role="state"]');
      stateEl.classList.toggle('is-warn', Boolean(a.expired || a.expiringSoon || a.refreshError));
      stateEl.textContent = a.connected
        ? `@${a.username || '¿?'} · ${a.expired ? 'caducado' : a.neverExpires ? 'no caduca' : `caduca ${a.expiresEstimated ? 'hacia el ' : 'el '}${fmtDate(a.expiresAt)}`}`
        : 'Sin conectar';
      box.querySelector('[data-role="connect"]').textContent = a.connected ? 'Cambiar token' : 'Conectar';
      box.querySelector('[data-role="disconnect"]').hidden = !a.connected;
    }

    // Ajustes (sin pisar lo que se esté escribiendo)
    if (!this.dirty) {
      this.autoEl.checked = Boolean(s.auto);
      this.igEl.checked = Boolean(s.ig);
      this.thEl.checked = Boolean(s.threads);
      this.capOnEl.checked = Boolean(s.captionEnabled);
      this.capEl.value = s.captionTemplate || '';
      this.capEl.disabled = !s.captionEnabled;
      this.saveBtn.disabled = true;
    }

    // Prueba: solo redes conectadas
    this.testIgEl.disabled = !data.accounts.ig?.connected;
    this.testThEl.disabled = !data.accounts.threads?.connected;
    if (this.testIgEl.disabled) this.testIgEl.checked = false;
    if (this.testThEl.disabled) this.testThEl.checked = false;
    this.updateTestButton();

    this.renderLog(data);

    const running = data.tests.some((t) => t.status === 'en curso' || t.status === 'publicando')
      || data.items.some((i) => i.status === 'publicando');
    clearTimeout(this.pollTimer);
    if (running) this.pollTimer = setTimeout(() => this.load(), 5000);
  }

  renderLog(data) {
    this.logEl.innerHTML = '';
    const rows = [
      ...data.tests.map((t) => ({ ...t, test: true, sortAt: t.at || t.startedAt || 0 })),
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
      if (r.status === 'publicada' && r.at) text += ` · ${fmtDate(r.at, true)}`;
      if (r.status === 'pendiente' && r.attempts > 0 && r.nextAt) text += ` · reintento ${fmtDate(r.nextAt, true)}`;
      st.textContent = text;
      li.append(label, st);

      if (r.permalink) {
        const a = document.createElement('a');
        a.href = r.permalink;
        a.target = '_blank';
        a.rel = 'noopener';
        a.className = 'redes-row-link';
        a.textContent = 'Ver ↗';
        li.appendChild(a);
      }
      if (r.error) {
        const err = document.createElement('span');
        err.className = 'redes-row-error';
        err.textContent = r.error;
        li.appendChild(err);
      }
      if (!r.test && r.status === 'error') {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'btn btn-ghost btn-sm';
        btn.textContent = 'Reintentar';
        btn.addEventListener('click', () => this.retry(r));
        li.appendChild(btn);
      }
      if (r.test && r.status !== 'en curso' && r.status !== 'publicando') {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'btn btn-ghost btn-sm';
        btn.textContent = 'Quitar de la lista';
        btn.title = 'Solo la quita de esta lista; en la red bórrala tú';
        btn.addEventListener('click', () => this.forgetTest(r.id));
        li.appendChild(btn);
      }
      this.logEl.appendChild(li);
    }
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

  async connect(red, form) {
    const token = form.elements.token.value.trim();
    if (!token) return;
    const btn = form.querySelector('button[type="submit"]');
    btn.disabled = true;
    btn.textContent = 'Comprobando…';
    try {
      const data = await this.request('/api/admin/redes/cuenta', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ network: red, token, appId: form.elements.appId?.value.trim() || '', appSecret: form.elements.appSecret?.value.trim() || '' })
      });
      form.reset();
      form.hidden = true;
      this.render(data);
      this.app.showToast(`${NAMES[red]} conectado como @${data.accounts[red]?.username || ''}`, 'ok');
    } catch (err) {
      this.app.showToast(err.message, 'error');
    } finally {
      btn.disabled = false;
      btn.textContent = 'Guardar';
    }
  }

  async onDisconnect(red, btn) {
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
    try {
      this.render(await this.request(`/api/admin/redes/cuenta?red=${red}`, { method: 'DELETE' }));
      this.app.showToast(`${NAMES[red]} desconectado`, 'ok');
    } catch (err) {
      this.app.showToast(err.message, 'error');
    }
  }

  selectedTestNetworks() {
    const out = [];
    if (this.testIgEl.checked && !this.testIgEl.disabled) out.push('ig');
    if (this.testThEl.checked && !this.testThEl.disabled) out.push('threads');
    return out;
  }

  updateTestButton() {
    if (!this.testBtn) return;
    this.testBtn.disabled = !this.testDayEl.value || this.selectedTestNetworks().length === 0;
    if (this.testBtn.disabled) this.resetTestConfirm();
  }

  resetTestConfirm() {
    clearTimeout(this.testTimer);
    this.testConfirm = false;
    this.testBtn.textContent = 'Probar publicación en redes';
    this.testBtn.classList.remove('btn-danger');
    this.testBtn.disabled = !this.testDayEl.value || this.selectedTestNetworks().length === 0;
  }

  /** Dos pasos: el primer clic avisa, el segundo publica de verdad. */
  async onTestClick() {
    const networks = this.selectedTestNetworks();
    if (!this.testDayEl.value || networks.length === 0) return;
    if (!this.testConfirm) {
      this.testConfirm = true;
      const names = networks.map((n) => NAMES[n]).join(' y ');
      this.testBtn.textContent = `Confirmar: se publicará en ${names}`;
      this.testBtn.classList.add('btn-danger');
      this.testTimer = setTimeout(() => this.resetTestConfirm(), 6000);
      return;
    }
    const [year, day] = this.testDayEl.value.split(':').map(Number);
    this.resetTestConfirm();
    this.testBtn.disabled = true;
    try {
      this.render(await this.request('/api/admin/redes/prueba', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ year, day, networks })
      }));
      this.app.showToast('Prueba en marcha: tarda alrededor de un minuto', 'ok');
    } catch (err) {
      this.app.showToast(err.message, 'error');
      this.updateTestButton();
    }
  }

  async retry(r) {
    try {
      this.render(await this.request('/api/admin/redes/reintentar', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ year: r.year, day: r.day, network: r.network })
      }));
      this.app.showToast('Se reintentará en un momento', 'ok');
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
