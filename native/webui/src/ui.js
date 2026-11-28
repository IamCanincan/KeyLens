/* KeyLens WebUI 轻量原语：替代 MD3E 的 Lit 组件。
 * 全部是 light DOM + 原生事件，没有 shadow root、没有 adoptedStyleSheets。
 * 保留和 MD3E 相同的标签名/属性/属性值，screens.js 不用改调用方式。 */

const MOVED = 'slot';

function moveSlotted(host, target, slotName) {
  Array.from(host.children).forEach(function (c) {
    if (c.getAttribute && c.getAttribute(MOVED) === slotName) target.appendChild(c);
  });
}

class KlCard extends HTMLElement {}
class KlList extends HTMLElement {}

class KlTopBar extends HTMLElement {
  static get observedAttributes() { return ['headline', 'title']; }
  connectedCallback() {
    if (this._built) { this._sync(); return; }
    this._built = true;
    const bar = document.createElement('div'); bar.className = 'bar';
    const lead = document.createElement('div'); lead.className = 'lead';
    const titles = document.createElement('div'); titles.className = 'titles';
    const headline = document.createElement('span'); headline.className = 'headline';
    titles.appendChild(headline);
    bar.appendChild(lead); bar.appendChild(titles);
    this.appendChild(bar);
    this._lead = lead; this._headline = headline;
    moveSlotted(this, lead, 'leading');
    const self = this;
    this._mo = new MutationObserver(function (muts) {
      muts.forEach(function (m) {
        Array.prototype.forEach.call(m.addedNodes, function (n) {
          if (n.nodeType === 1 && n.getAttribute(MOVED) === 'leading') lead.appendChild(n);
        });
      });
    });
    this._mo.observe(this, { childList: true });
    this._sync();
  }
  disconnectedCallback() { if (this._mo) { this._mo.disconnect(); this._mo = null; } }
  attributeChangedCallback() { this._sync(); }
  _sync() {
    if (!this._headline) return;
    this._headline.textContent = this.getAttribute('headline') || this.getAttribute('title') || '';
  }
}

class KlListItem extends HTMLElement {
  static get observedAttributes() {
    return ['headline', 'supporting-text', 'trailing-text', 'icon', 'interactive', 'data-tone', 'data-mono'];
  }
  connectedCallback() {
    if (this._built) { this._sync(); return; }
    this._built = true;
    const start = document.createElement('span'); start.className = 'li-start';
    const content = document.createElement('div'); content.className = 'li-content';
    const headline = document.createElement('span'); headline.className = 'li-headline';
    const support = document.createElement('span'); support.className = 'li-support';
    const end = document.createElement('span'); end.className = 'li-end';
    content.appendChild(headline); content.appendChild(support);
    moveSlotted(this, start, 'start'); moveSlotted(this, end, 'end');
    this.appendChild(start); this.appendChild(content); this.appendChild(end);
    this._start = start; this._content = content; this._headline = headline;
    this._support = support; this._end = end;
    const self = this;
    this._mo = new MutationObserver(function (muts) {
      muts.forEach(function (m) {
        Array.prototype.forEach.call(m.addedNodes, function (n) {
          if (n.nodeType !== 1) return;
          const slot = n.getAttribute(MOVED);
          if (slot === 'start') start.appendChild(n);
          if (slot === 'end') end.appendChild(n);
        });
      });
    });
    this._mo.observe(this, { childList: true });
    this.addEventListener('keydown', function (e) {
      if (!self.hasAttribute('interactive')) return;
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); self.click(); }
    });
    this._sync();
  }
  disconnectedCallback() { if (this._mo) { this._mo.disconnect(); this._mo = null; } }
  attributeChangedCallback() { this._sync(); }
  _sync() {
    if (!this._headline) return;
    this._headline.textContent = this.getAttribute('headline') || '';
    const support = this.getAttribute('supporting-text') || '';
    this._support.textContent = support;
    this._support.hidden = !support;
    if (!this._trail) {
      this._trail = document.createElement('span'); this._trail.className = 'li-trail';
      this._end.insertBefore(this._trail, this._end.firstChild);
    }
    const trail = this.getAttribute('trailing-text') || '';
    this._trail.textContent = trail;
    this._trail.hidden = !trail;
    const icon = this.getAttribute('icon') || '';
    if (icon && !this._icon) {
      this._icon = document.createElement('span'); this._icon.className = 'li-icon';
      this._icon.setAttribute('aria-hidden', 'true');
      this._start.insertBefore(this._icon, this._start.firstChild);
    }
    if (this._icon) { this._icon.textContent = icon; this._icon.hidden = !icon; }
    if (this.hasAttribute('interactive')) { this.setAttribute('role', 'button'); this.tabIndex = 0; }
    else { this.removeAttribute('role'); this.removeAttribute('tabindex'); }
  }
}

class KlButton extends HTMLElement {
  static get observedAttributes() { return ['disabled', 'variant']; }
  connectedCallback() {
    if (this._built) { this._sync(); return; }
    this._built = true;
    this.setAttribute('role', 'button');
    const self = this;
    this.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); self.click(); }
    });
    this._sync();
  }
  attributeChangedCallback() { this._sync(); }
  _sync() {
    const off = this.hasAttribute('disabled');
    this.tabIndex = off ? -1 : 0;
    this.setAttribute('aria-disabled', off ? 'true' : 'false');
  }
  click() { if (this.hasAttribute('disabled')) return; HTMLElement.prototype.click.call(this); }
}

class KlChip extends HTMLElement {
  static get observedAttributes() { return ['label', 'selected']; }
  connectedCallback() {
    if (!this._built) { this._built = true; this.setAttribute('role', 'button'); this.tabIndex = 0; }
    this._sync();
  }
  attributeChangedCallback() { this._sync(); }
  _sync() {
    if (!this._built) return;
    const label = this.getAttribute('label');
    if (label != null && this.textContent !== label) this.textContent = label;
    this.setAttribute('aria-pressed', this.hasAttribute('selected') ? 'true' : 'false');
  }
}

class KlIconButton extends HTMLElement {
  static get observedAttributes() { return ['icon', 'label']; }
  connectedCallback() {
    if (!this._built) { this._built = true; this.setAttribute('role', 'button'); this.tabIndex = 0; }
    this._sync();
  }
  attributeChangedCallback() { this._sync(); }
  _sync() {
    if (!this._built) return;
    const label = this.getAttribute('label');
    if (label) this.setAttribute('aria-label', label);
  }
}

class KlSwitch extends HTMLElement {
  static get observedAttributes() { return ['checked']; }
  connectedCallback() {
    if (!this._built) {
      this._built = true;
      this.setAttribute('role', 'switch');
      this.tabIndex = 0;
      const thumb = document.createElement('span'); thumb.className = 'thumb';
      this.appendChild(thumb);
      const self = this;
      this.addEventListener('click', function () {
        self.checked = !self.checked;
        self.dispatchEvent(new Event('change', { bubbles: true }));
      });
      this.addEventListener('keydown', function (e) {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          self.checked = !self.checked;
          self.dispatchEvent(new Event('change', { bubbles: true }));
        }
      });
    }
    this._sync();
  }
  get checked() { return this.hasAttribute('checked'); }
  set checked(v) {
    const on = !!v;
    if (this.checked === on) return;
    this.toggleAttribute('checked', on);
  }
  attributeChangedCallback() { this._sync(); }
  _sync() {
    if (!this._built) return;
    this.setAttribute('aria-checked', this.checked ? 'true' : 'false');
    this.classList.toggle('checked', this.checked);
  }
}

class KlTextField extends HTMLElement {
  static get observedAttributes() { return ['label', 'supporting-text', 'placeholder']; }
  connectedCallback() {
    if (this._built) { this._syncLabel(); return; }
    this._built = true;
    const label = document.createElement('label'); label.className = 'md-label';
    const multiline = !this.hasAttribute('single-line');
    const input = document.createElement(multiline ? 'textarea' : 'input');
    input.className = 'md-input';
    if (!multiline) input.type = 'text';
    if (multiline) {
      input.rows = parseInt(this.getAttribute('min-lines'), 10) || 3;
    }
    const support = document.createElement('span'); support.className = 'md-support';
    this.appendChild(label); this.appendChild(input); this.appendChild(support);
    this._label = label; this._input = input; this._support = support;
    if (this._pending != null) { input.value = this._pending; this._pending = null; }
    this._syncLabel();
  }
  get value() { return this._input ? this._input.value : (this._pending || ''); }
  set value(v) {
    const s = v == null ? '' : String(v);
    if (this._input) this._input.value = s;
    else this._pending = s;
  }
  attributeChangedCallback() { this._syncLabel(); }
  _syncLabel() {
    if (!this._label) return;
    const label = this.getAttribute('label') || '';
    this._label.textContent = label;
    this._label.hidden = !label;
    const support = this.getAttribute('supporting-text') || '';
    this._support.textContent = support;
    this._support.hidden = !support;
    this._input.placeholder = this.getAttribute('placeholder') || '';
  }
}

class KlSnackbar extends HTMLElement {
  connectedCallback() {
    if (this._built) return;
    this._built = true;
    const box = document.createElement('div'); box.className = 'snack';
    this.appendChild(box);
    this._box = box;
  }
  show(text, action, duration) {
    if (!this._built) this.connectedCallback();
    this._box.textContent = String(text == null ? '' : text);
    this.setAttribute('open', '');
    clearTimeout(this._timer);
    const self = this;
    this._timer = setTimeout(function () { self.removeAttribute('open'); }, duration || 2600);
  }
  disconnectedCallback() { clearTimeout(this._timer); }
}

customElements.define('md-card', KlCard);
customElements.define('md-list', KlList);
customElements.define('md-list-item', KlListItem);
customElements.define('md-top-app-bar', KlTopBar);
customElements.define('md-button', KlButton);
customElements.define('md-chip', KlChip);
customElements.define('md-icon-button', KlIconButton);
customElements.define('md-switch', KlSwitch);
customElements.define('md-text-field', KlTextField);
customElements.define('md-snackbar', KlSnackbar);
