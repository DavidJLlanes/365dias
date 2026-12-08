/**
 * El Proyecto (/proyecto) y la información legal de 365Fotos.es.
 * La página se abre sobre la portada con un fundido; el modal legal, encima de ella.
 */
import { readBoot } from './config.js?v=42';

const PATH = '/proyecto';
const OPEN_MS = 1100;
const CLOSE_MS = 900;

export class ProjectPage {
  constructor({ audio } = {}) {
    this.audio = audio;
    this.root = document.getElementById('proyecto');
    this.legal = document.getElementById('legal');
    this.link = document.getElementById('intro-project-link');
    if (!this.root || !this.legal) return;

    this.scrollEl = this.root.querySelector('.pj-scroll');
    this.textEl = this.root.querySelector('.pj-text');
    this.portraitEl = this.root.querySelector('.pj-portrait');
    this.portraitImg = this.portraitEl.querySelector('img');
    this.legalScroll = this.legal.querySelector('.lg-scroll');

    this.isOpen = false;
    this.legalOpen = false;
    this.pushedState = false;
    this.returnPath = '/';
    this.lastFocus = null;
    this.data = null;
    this.baseTitle = document.title;

    this.bind();
    window.addEventListener('resize', () => {
      if (this.isOpen) this.fit();
    });

    const boot = readBoot();
    if (boot.page === 'proyecto' || window.location.pathname.replace(/\/+$/, '') === PATH) {
      this.open({ fromRoute: true });
    }
  }

  bind() {
    this.link?.addEventListener('click', (e) => {
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
      e.preventDefault();
      this.audio?.playEffect('click');
      this.open();
    });
    // Cargar el texto y el retrato en cuanto el ratón se acerca al enlace
    this.link?.addEventListener('pointerenter', () => this.load(), { once: true });

    this.root.querySelector('.pj-close').addEventListener('click', () => {
      this.audio?.playEffect('click');
      this.close();
    });
    this.root.querySelector('.pj-legal-link').addEventListener('click', () => {
      this.audio?.playEffect('click');
      this.openLegal();
    });
    this.legal.querySelector('.lg-close').addEventListener('click', () => {
      this.audio?.playEffect('click');
      this.closeLegal();
    });
    this.legal.querySelector('.lg-backdrop').addEventListener('click', () => this.closeLegal());

    window.addEventListener('keydown', (e) => {
      if (e.code !== 'Escape' || (!this.isOpen && !this.legalOpen)) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (this.legalOpen) this.closeLegal();
      else this.close();
    }, true);

    window.addEventListener('popstate', () => {
      const atProject = window.location.pathname.replace(/\/+$/, '') === PATH;
      if (atProject && !this.isOpen) {
        this.open({ fromRoute: true });
      } else if (!atProject && this.isOpen) {
        this.pushedState = false;
        this.close({ fromHistory: true });
      }
    });
  }

  async load() {
    if (this.data) return this.data;
    if (!this.loading) {
      this.loading = fetch('/api/proyecto', { cache: 'no-store' })
        .then((res) => (res.ok ? res.json() : null))
        .catch(() => null)
        .then((data) => {
          if (data) {
            this.data = data;
            this.render(data);
          } else {
            this.loading = null;
          }
          return data;
        });
    }
    return this.loading;
  }

  render(data) {
    const paragraphs = String(data.text || '')
      .split(/\n\s*\n/)
      .map((p) => p.trim())
      .filter(Boolean);
    this.textEl.replaceChildren(...paragraphs.map((t) => {
      const p = document.createElement('p');
      p.textContent = t;
      return p;
    }));
    if (data.photo) {
      this.portraitImg.src = data.photo;
      this.portraitEl.hidden = false;
    } else {
      this.portraitEl.hidden = true;
    }
  }

  async open({ fromRoute = false } = {}) {
    if (this.isOpen) return;
    this.isOpen = true;
    clearTimeout(this.hideTimer);
    this.lastFocus = document.activeElement;

    if (!fromRoute && window.location.protocol !== 'file:') {
      this.returnPath = window.location.pathname + window.location.search;
      window.history.pushState({ proyecto: true }, '', PATH);
      this.pushedState = true;
    }
    document.title = 'El Proyecto — 365Fotos.es';
    // Entrando directamente por /proyecto, la página no espera a que cargue la sala
    if (fromRoute) document.getElementById('cine-veil')?.classList.add('is-lifted');

    // Espera al texto (y a que el retrato esté decodificado) para que todo entre a la vez
    const data = await this.load();
    if (data?.photo && this.portraitImg.decode) {
      await Promise.race([this.portraitImg.decode().catch(() => {}), new Promise((r) => setTimeout(r, 600))]);
    }
    if (!this.isOpen) return;

    this.root.hidden = false;
    this.fit();
    this.root.inert = false;
    this.root.setAttribute('aria-hidden', 'false');
    void this.root.offsetWidth;
    requestAnimationFrame(() => {
      this.root.classList.add('is-open');
      setTimeout(() => {
        if (this.isOpen) this.root.querySelector('.pj-close').focus({ preventScroll: true });
      }, OPEN_MS * 0.5);
    });
  }

  close({ fromHistory = false } = {}) {
    if (!this.isOpen) return;
    if (this.legalOpen) this.closeLegal(true);
    this.isOpen = false;
    this.root.classList.remove('is-open');
    this.root.inert = true;
    this.root.setAttribute('aria-hidden', 'true');
    document.title = this.baseTitle || '365Fotos.es — Una foto cada día';

    if (!fromHistory && window.location.protocol !== 'file:') {
      if (this.pushedState) {
        this.pushedState = false;
        window.history.back();
      } else {
        window.history.replaceState(null, '', this.returnPath || '/');
      }
    }

    clearTimeout(this.hideTimer);
    this.hideTimer = setTimeout(() => {
      if (!this.isOpen) this.root.hidden = true;
    }, CLOSE_MS);
    this.lastFocus?.focus?.({ preventScroll: true });
  }

  /** Todo en una pantalla: si el contenido no cabe, reduce --pj-fit hasta que quepa. */
  fit() {
    const el = this.scrollEl;
    el.style.setProperty('--pj-fit', '1');
    let fit = 1;
    // Medidas sin transform (la entrada escalonada desplaza los bloques unos píxeles)
    const inner = this.root.querySelector('.pj-inner');
    const foot = this.root.querySelector('.pj-foot');
    const overflows = () => {
      const last = this.textEl.offsetTop + this.textEl.offsetHeight;
      return last > inner.offsetTop + inner.clientHeight + 1 || foot.offsetTop + foot.offsetHeight > el.clientHeight + 1;
    };
    for (let i = 0; i < 12 && overflows() && fit > 0.55; i++) {
      fit -= 0.04;
      el.style.setProperty('--pj-fit', fit.toFixed(2));
    }
  }

  openLegal() {
    if (this.legalOpen) return;
    this.legalOpen = true;
    clearTimeout(this.legalTimer);
    this.legalScroll.scrollTop = 0;
    this.legal.hidden = false;
    this.legal.inert = false;
    this.legal.setAttribute('aria-hidden', 'false');
    this.root.inert = true;
    this.root.classList.add('has-legal');
    void this.legal.offsetWidth;
    requestAnimationFrame(() => {
      this.legal.classList.add('is-open');
      this.legal.querySelector('.lg-close').focus({ preventScroll: true });
    });
  }

  closeLegal(immediate = false) {
    if (!this.legalOpen) return;
    this.legalOpen = false;
    this.legal.classList.remove('is-open');
    this.legal.inert = true;
    this.root.classList.remove('has-legal');
    this.legal.setAttribute('aria-hidden', 'true');
    if (this.isOpen) {
      this.root.inert = false;
      this.root.querySelector('.pj-legal-link').focus({ preventScroll: true });
    }
    clearTimeout(this.legalTimer);
    this.legalTimer = setTimeout(() => {
      if (!this.legalOpen) this.legal.hidden = true;
    }, immediate ? 0 : 800);
  }
}
