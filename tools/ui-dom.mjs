/* 最小 DOM 影子：够 screens.js / ui.js / bridge.js 在 Node 里跑起来做「渲染自检」。
 *
 * 不是浏览器，也不打算是。目标只有一个：用真机夹具把每个页面渲染一遍，抓异常、
 * 抓「该出现的文字没出现」。真实观感仍以管理器里的 WebUI 为准。
 */

class ClassList {
  constructor(el) { this.el = el; }
  _get() { return String(this.el.className || '').split(/\s+/).filter(Boolean); }
  _set(list) { this.el.className = list.join(' '); }
  add(...names) { const l = this._get(); names.forEach((n) => { if (!l.includes(n)) l.push(n); }); this._set(l); }
  remove(...names) { this._set(this._get().filter((n) => !names.includes(n))); }
  contains(name) { return this._get().includes(name); }
  toggle(name, force) {
    const has = this.contains(name);
    const on = force === undefined ? !has : !!force;
    if (on && !has) this.add(name);
    if (!on && has) this.remove(name);
    return on;
  }
  get length() { return this._get().length; }
}

function matchSimple(el, sel) {
  sel = String(sel).trim();
  if (!sel) return false;
  if (sel.includes(' ')) {
    // 只支持「祖先 后代」的单层匹配，够本仓库用
    const [a, b] = sel.split(/\s+/, 2);
    let p = el.parentNode;
    while (p) {
      if (p.matches && p.matches(a)) return !!(el.matches && el.matches(b));
      p = p.parentNode;
    }
    return false;
  }
  const m = sel.match(/^([a-zA-Z][\w-]*)?(#[-\w]+)?((?:\.[-\w]+)*)$/);
  if (!m) return false;
  const [, tag, id, classes] = m;
  if (tag && el.tagName.toLowerCase() !== tag.toLowerCase()) return false;
  if (id && el.id !== id.slice(1)) return false;
  if (classes) {
    for (const c of classes.split('.').filter(Boolean)) {
      if (!el.classList.contains(c)) return false;
    }
  }
  return true;
}

class Node {
  constructor(tag) {
    this.tagName = String(tag || '').toUpperCase();
    this.nodeType = 1;
    this.children = [];
    this.childNodes = this.children;
    this.parentNode = null;
    this.attributes = {};
    this.style = {};
    this.dataset = {};
    this.className = '';
    this.classList = new ClassList(this);
    this._text = '';
    this._listeners = {};
    this.scrollTop = 0;
    this.value = '';
    this.checked = false;
  }
  get id() { return this.attributes.id || ''; }
  set id(v) { this.setAttribute('id', v); }
  get textContent() {
    let out = this._text;
    for (const c of this.children) out += c.textContent;
    return out;
  }
  set textContent(v) {
    this.children.length = 0;
    this._text = v == null ? '' : String(v);
    for (const c of this.children) c.parentNode = null;
  }
  get innerHTML() { return this.textContent; }
  set innerHTML(v) { this.textContent = v; }
  get firstChild() { return this.children[0] || null; }
  get lastChild() { return this.children[this.children.length - 1] || null; }
  get nextSibling() {
    if (!this.parentNode) return null;
    const i = this.parentNode.children.indexOf(this);
    return this.parentNode.children[i + 1] || null;
  }
  appendChild(c) {
    if (!c) return c;
    if (c.parentNode) c.parentNode.removeChild(c);
    c.parentNode = this;
    this.children.push(c);
    if (this.isConnected) connectTree(c);
    for (const mo of this._observers || []) {
      try { mo.cb([{ type: 'childList', target: this, addedNodes: [c], removedNodes: [] }], mo); } catch (e) { /* 影子 DOM 不抛 */ }
    }
    return c;
  }
  insertBefore(c, ref) {
    if (!ref) return this.appendChild(c);
    const i = this.children.indexOf(ref);
    if (i < 0) return this.appendChild(c);
    c.parentNode = this;
    this.children.splice(i, 0, c);
    return c;
  }
  removeChild(c) {
    const i = this.children.indexOf(c);
    if (i >= 0) {
      this.children.splice(i, 1);
      c.parentNode = null;
    }
    return c;
  }
  replaceChildren(...nodes) {
    this.children.length = 0;
    nodes.forEach((n) => this.appendChild(n));
  }
  remove() { if (this.parentNode) this.parentNode.removeChild(this); }
  setAttribute(k, v) {
    const old = this.attributes[k];
    const val = String(v);
    this.attributes[k] = val;
    if (k.startsWith('data-')) this.dataset[k.slice(5)] = val;
    if (k === 'class') this.className = val;
    if (k === 'style') this.style.cssText = val;
    const observed = this.constructor && this.constructor.observedAttributes;
    if (old !== val && observed && observed.includes(k) && this.attributeChangedCallback) {
      this.attributeChangedCallback(k, old === undefined ? null : old, val);
    }
  }
  getAttribute(k) { return Object.prototype.hasOwnProperty.call(this.attributes, k) ? this.attributes[k] : null; }
  hasAttribute(k) { return Object.prototype.hasOwnProperty.call(this.attributes, k); }
  removeAttribute(k) { delete this.attributes[k]; }
  toggleAttribute(k, force) {
    const has = this.hasAttribute(k);
    const on = force === undefined ? !has : !!force;
    if (on && !has) this.setAttribute(k, '');
    if (!on && has) this.removeAttribute(k);
    return on;
  }
  addEventListener(type, fn) { (this._listeners[type] = this._listeners[type] || []).push(fn); }
  removeEventListener(type, fn) {
    const l = this._listeners[type];
    if (l) this._listeners[type] = l.filter((f) => f !== fn);
  }
  dispatchEvent(ev) {
    const e = Object.assign({ type: '', target: this, preventDefault() {}, stopPropagation() {} }, ev);
    (this._listeners[e.type] || []).forEach((fn) => fn.call(this, e));
    if (this['on' + e.type]) this['on' + e.type](e);
    return true;
  }
  click() { this.dispatchEvent({ type: 'click' }); }
  focus() {}
  blur() {}
  getBoundingClientRect() { return { top: 0, left: 0, right: 320, bottom: 40, width: 320, height: 40, x: 0, y: 0 }; }
  querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
  querySelectorAll(sel) {
    const out = [];
    const walk = (n) => {
      for (const c of n.children) {
        if (c.nodeType === 1 && matchSimple(c, sel)) out.push(c);
        walk(c);
      }
    };
    walk(this);
    return out;
  }
  get isConnected() {
    const doc = globalThis.document;
    if (!doc) return false;
    let p = this;
    while (p.parentNode) p = p.parentNode;
    return p === doc.documentElement || p === doc.body;
  }
  /* 真实 DOM 有 closest：页面里用它找滚动容器，影子 DOM 也得有，否则渲染直接抛。 */
  closest(sel) {
    let n = this;
    while (n && n.nodeType === 1) {
      if (n.matches && n.matches(sel)) return n;
      n = n.parentNode;
    }
    return null;
  }
}

class TextNode extends Node {  constructor(text) {
    super('#text');
    this.nodeType = 3;
    this._text = String(text);
  }
  get textContent() { return this._text; }
  set textContent(v) { this._text = String(v); }
}

class HTMLElement extends Node {
  constructor() {
    super(globalThis.__klCurrentTag || 'div');
    if (this.constructor.observedAttributes) {
      // 已注册组件的 observedAttributes 只在属性变化时回调，这里不主动触发
    }
  }
}

class MutationObserver {
  constructor(cb) { this.cb = cb; this._target = null; }
  observe(t) {
    this._target = t;
    (t._observers = t._observers || []).push(this);
  }
  disconnect() {
    if (this._target && this._target._observers) {
      this._target._observers = this._target._observers.filter((o) => o !== this);
    }
    this._target = null;
  }
  takeRecords() { return []; }
}

// 浏览器在节点插进文档时会对整棵子树触发 connectedCallback；这里补上
function connectTree(node) {
  if (!node || node.nodeType !== 1) return;
  if (!node._klConnected) {
    node._klConnected = true;
    if (typeof node.connectedCallback === 'function') node.connectedCallback();
  }
  for (const c of node.children.slice()) connectTree(c);
}

const registry = new Map();

function createElement(tag) {
  const name = String(tag).toLowerCase();
  const Cls = registry.get(name);
  if (Cls) {
    globalThis.__klCurrentTag = name;
    const el = new Cls();
    globalThis.__klCurrentTag = '';
    return el;
  }
  return new Node(name);
}

function install(globals) {
  const head = new Node('head');
  const body = new Node('body');
  const documentElement = new Node('html');
  /* head 也要挂进文档树：动态取色会往 head 塞 <style>，自检要能用 #kl-dynamic 找到它。 */
  documentElement.appendChild(head);
  documentElement.appendChild(body);

  const document = {
    documentElement,
    body,
    head,
    createElement,
    createElementNS: (_ns, tag) => createElement(tag),
    createTextNode: (t) => new TextNode(t),
    getElementById: (id) => documentElement.querySelector('#' + id),
    querySelector: (sel) => documentElement.querySelector(sel),
    querySelectorAll: (sel) => documentElement.querySelectorAll(sel),
    addEventListener() {},
    removeEventListener() {},
    readyState: 'complete',
  };

  const store = new Map();
  const localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
    clear: () => store.clear(),
  };

  const customElements = {
    define: (name, cls) => registry.set(String(name).toLowerCase(), cls),
    get: (name) => registry.get(String(name).toLowerCase()),
    whenDefined: () => Promise.resolve(),
  };

  const win = {
    document,
    localStorage,
    customElements,
    MutationObserver,
    HTMLElement,
    Node,
    Text: TextNode,
    requestAnimationFrame: (fn) => setTimeout(() => fn(Date.now()), 0),
    cancelAnimationFrame: (id) => clearTimeout(id),
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
    getComputedStyle: () => ({ getPropertyValue: () => '' }),
    addEventListener() {},
    removeEventListener() {},
    navigator: { userAgent: 'keylens-render-test' },
  };

  // 真浏览器里 pushState/popstate 是路由的基础，这里给一份最小实现，
  // 好让「返回键回到上一页」这类逻辑能在自检里被测到。
  const listeners = new Map();
  const entries = [{ url: '' }];
  let rawHash = '';
  /* location.hash 的赋值在真浏览器里会「压一条历史 + 先 hashchange 再 popstate」。
     这一条以前漏了，于是「深链接被打回主页」这个 bug 在自检里永远看不见。 */
  const location = {
    search: '',
    get hash() { return rawHash; },
    set hash(value) {
      const s = String(value || '');
      const next = s === '' ? '' : (s.startsWith('#') ? s : '#' + s);
      if (next === rawHash) return;
      rawHash = next;
      entries.push({ url: next });
      win.dispatchEvent({ type: 'hashchange' });
      win.dispatchEvent({ type: 'popstate' });
    },
    get href() { return 'http://localhost/' + rawHash; },
    replace(url) {
      const s = String(url || '');
      const i = s.indexOf('#');
      rawHash = i >= 0 ? s.slice(i) : '';
      entries[entries.length - 1] = { url: rawHash };
    },
  };
  const syncHash = (url) => {
    const s = String(url || '');
    const i = s.indexOf('#');
    rawHash = i >= 0 ? s.slice(i) : '';
  };
  win.addEventListener = (type, fn) => {
    const list = listeners.get(type) || [];
    list.push(fn);
    listeners.set(type, list);
  };
  win.removeEventListener = (type, fn) => {
    const list = listeners.get(type) || [];
    listeners.set(type, list.filter((f) => f !== fn));
  };
  win.dispatchEvent = (ev) => {
    const list = listeners.get(ev && ev.type) || [];
    for (const fn of list) fn(ev);
    return true;
  };
  const history = {
    get length() { return entries.length; },
    get state() { return null; },
    pushState(_state, _title, url) {
      entries.push({ url: String(url || '') });
      syncHash(url);
      return true;
    },
    replaceState(_state, _title, url) {
      entries[entries.length - 1] = { url: String(url || '') };
      syncHash(url);
      return true;
    },
    back() {
      return this.go(-1);
    },
    go(delta) {
      const n = Number(delta) || 0;
      if (n >= 0) return false;
      let moved = false;
      for (let i = 0; i < -n; i += 1) {
        if (entries.length <= 1) break;
        entries.pop();
        syncHash(entries[entries.length - 1].url);
        win.dispatchEvent({ type: 'popstate' });
        moved = true;
      }
      return moved;
    },
  };
  win.location = location;

  const wanted = {
    document,
    window: win,
    localStorage,
    customElements,
    MutationObserver,
    HTMLElement,
    Node,
    Text: TextNode,
    requestAnimationFrame: win.requestAnimationFrame,
    cancelAnimationFrame: win.cancelAnimationFrame,
    matchMedia: win.matchMedia,
    getComputedStyle: win.getComputedStyle,
    navigator: win.navigator,
    location: win.location,
    history,
  };
  // Node 24 把 navigator 之类做成了只读 getter，只能 defineProperty
  for (const [k, v] of Object.entries(wanted)) {
    try {
      Object.defineProperty(globals, k, { value: v, writable: true, configurable: true });
    } catch (e) { /* 真只读就跳过，用现成的 */ }
  }
  globals.window.document = document;
  return { document, window: win, body, documentElement };
}

export { install, Node, HTMLElement, TextNode, createElement, registry };
