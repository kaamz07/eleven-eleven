// A small pretend web page for the leak test. It runs in plain Node, with no real browser.
// It hands the chart everything it expects from a page (elements, a canvas, listeners, observers,
// timers, animation frames) and keeps count of what is still held, so the test can prove that
// destroying a chart gives everything back.

/* eslint-disable @typescript-eslint/no-explicit-any */
type Fn = (...args: any[]) => any;

export interface Held {
  /** Event listeners still attached, anywhere on the page. */
  listeners: number;
  /** Elements still being watched by a Resize/Mutation/Intersection observer. */
  observed: number;
  /** setTimeout and setInterval timers that were started and neither fired nor cancelled. */
  timers: number;
  /** Animation frames that were requested and neither ran nor were cancelled. */
  frames: number;
  /** Elements still attached to the page under the body (the test's own container not counted). */
  nodes: number;
}

export interface FakePage {
  /** A fresh, sized element attached to the page, for the chart to live in. */
  container(width?: number, height?: number): any;
  held(): Held;
  /** Where each kind of listener is still attached, for a readable failure message. */
  describeListeners(): string[];
  /** Run the animation frames that are waiting (and any they request, `rounds` times). */
  runFrames(rounds?: number): void;
  /** Fire every waiting setTimeout once, and every setInterval once. */
  runTimers(): void;
  /** Send a pretend event to every listener of that type on the target. Returns how many heard it. */
  dispatch(target: any, type: string, init?: Record<string, unknown>): number;
  /** Every element under the body that has at least one listener of this type. */
  targetsListeningTo(type: string): any[];
  /** Change the container's size and tell the resize observers. */
  resizeTo(el: any, width: number, height: number): void;
  window: any;
  document: any;
  /** Put the real globals back. */
  uninstall(): void;
}

interface ListenerRecord { type: string; fn: Fn | { handleEvent: Fn }; capture: boolean; once: boolean }

export function installFakePage(): FakePage {
  const targets = new Set<FakeTarget>();
  let now = 1_000_000;

  class FakeTarget {
    __listeners: ListenerRecord[] = [];
    __name = 'target';
    addEventListener(type: string, fn: any, opts?: any): void {
      if (!fn) return;
      const capture = typeof opts === 'boolean' ? opts : !!opts?.capture;
      if (this.__listeners.some((l) => l.type === type && l.fn === fn && l.capture === capture)) return;
      this.__listeners.push({ type, fn, capture, once: !!opts?.once });
      targets.add(this);
      const signal = opts?.signal;
      if (signal) {
        if (signal.aborted) this.removeEventListener(type, fn, opts);
        else signal.addEventListener('abort', () => this.removeEventListener(type, fn, opts), { once: true });
      }
    }
    removeEventListener(type: string, fn: any, opts?: any): void {
      const capture = typeof opts === 'boolean' ? opts : !!opts?.capture;
      this.__listeners = this.__listeners.filter((l) => !(l.type === type && l.fn === fn && l.capture === capture));
      if (this.__listeners.length === 0) targets.delete(this);
    }
    dispatchEvent(event: any): boolean {
      for (const l of [...this.__listeners]) {
        if (l.type !== event.type) continue;
        if (l.once) this.removeEventListener(l.type, l.fn, l.capture);
        if (typeof l.fn === 'function') l.fn.call(this, event);
        else l.fn.handleEvent(event);
      }
      return !event.defaultPrevented;
    }
  }

  function makeStyle(): any {
    const store: Record<string, string> = {};
    return new Proxy(store, {
      get(t, p) {
        if (p === 'setProperty') return (k: string, v: string) => { t[k] = String(v); };
        if (p === 'removeProperty') return (k: string) => { delete t[k]; };
        if (p === 'getPropertyValue') return (k: string) => t[k] ?? '';
        return typeof p === 'string' ? t[p] ?? '' : undefined;
      },
      set(t, p, v) { if (typeof p === 'string') t[p] = String(v); return true; },
    });
  }

  function makeContext(canvas: any): any {
    const state: Record<string | symbol, any> = {
      canvas, font: '10px sans-serif', fillStyle: '#000', strokeStyle: '#000', lineWidth: 1,
      globalAlpha: 1, textAlign: 'start', textBaseline: 'alphabetic', lineCap: 'butt', lineJoin: 'miter',
      lineDashOffset: 0, globalCompositeOperation: 'source-over', imageSmoothingEnabled: true,
      shadowBlur: 0, shadowColor: 'transparent', direction: 'ltr',
    };
    const special: Record<string, Fn> = {
      measureText: (s: string) => ({
        width: String(s).length * 6, actualBoundingBoxAscent: 8, actualBoundingBoxDescent: 2,
        fontBoundingBoxAscent: 9, fontBoundingBoxDescent: 3,
      }),
      createLinearGradient: () => ({ addColorStop() {} }),
      createRadialGradient: () => ({ addColorStop() {} }),
      createPattern: () => ({}),
      getLineDash: () => [],
      getTransform: () => ({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }),
      getImageData: (_x: number, _y: number, w: number, h: number) => ({ width: w, height: h, data: new Uint8ClampedArray(4) }),
      isPointInPath: () => false,
    };
    return new Proxy(state, {
      get(t, p) {
        if (p in t) return t[p];
        if (typeof p === 'string' && special[p]) return special[p];
        return () => undefined; // every drawing call is accepted and does nothing
      },
      set(t, p, v) { t[p] = v; return true; },
    });
  }

  class FakeElement extends FakeTarget {
    tagName: string;
    nodeType = 1;
    style = makeStyle();
    dataset: Record<string, string> = {};
    children: FakeElement[] = [];
    parentNode: FakeElement | null = null;
    attributes: Record<string, string> = {};
    textContent = '';
    className = '';
    id = '';
    hidden = false;
    tabIndex = -1;
    title = '';
    width = 300;
    height = 150;
    scrollLeft = 0;
    scrollTop = 0;
    __w = 0;
    __h = 0;
    __ctx: any = null;
    __captured = new Set<number>();
    ownerDocument: any;
    constructor(tag: string) {
      super();
      this.tagName = tag.toUpperCase();
      this.__name = tag.toLowerCase();
      this.ownerDocument = documentObj;
    }
    get classList(): any {
      const el = this;
      const list = () => el.className.split(/\s+/).filter(Boolean);
      return {
        add(...c: string[]) { el.className = [...new Set([...list(), ...c])].join(' '); },
        remove(...c: string[]) { el.className = list().filter((x) => !c.includes(x)).join(' '); },
        toggle(c: string, force?: boolean) {
          const has = list().includes(c);
          const want = force ?? !has;
          if (want) this.add(c); else this.remove(c);
          return want;
        },
        contains: (c: string) => list().includes(c),
      };
    }
    get parentElement(): FakeElement | null { return this.parentNode; }
    get childNodes(): FakeElement[] { return this.children; }
    get firstChild(): FakeElement | null { return this.children[0] ?? null; }
    get lastChild(): FakeElement | null { return this.children[this.children.length - 1] ?? null; }
    get firstElementChild(): FakeElement | null { return this.firstChild; }
    get isConnected(): boolean {
      let n: FakeElement | null = this;
      while (n) { if (n === bodyEl || n === htmlEl) return true; n = n.parentNode; }
      return false;
    }
    get clientWidth(): number { return this.__size().w; }
    get clientHeight(): number { return this.__size().h; }
    get offsetWidth(): number { return this.__size().w; }
    get offsetHeight(): number { return this.__size().h; }
    get offsetLeft(): number { return 0; }
    get offsetTop(): number { return 0; }
    get innerHTML(): string { return ''; }
    set innerHTML(_v: string) { for (const c of [...this.children]) this.removeChild(c); }
    get innerText(): string { return this.textContent; }
    set innerText(v: string) { this.textContent = v; }
    __size(): { w: number; h: number } {
      let n: FakeElement | null = this;
      while (n) { if (n.__w || n.__h) return { w: n.__w, h: n.__h }; n = n.parentNode; }
      return { w: 0, h: 0 };
    }
    getBoundingClientRect(): any {
      const { w, h } = this.__size();
      return { x: 0, y: 0, left: 0, top: 0, right: w, bottom: h, width: w, height: h, toJSON() {} };
    }
    getClientRects(): any[] { return [this.getBoundingClientRect()]; }
    appendChild<T extends FakeElement>(child: T): T {
      child.parentNode?.removeChild(child);
      child.parentNode = this;
      this.children.push(child);
      return child;
    }
    append(...nodes: any[]): void { for (const n of nodes) if (n instanceof FakeElement) this.appendChild(n); }
    prepend(...nodes: any[]): void {
      for (const n of nodes.reverse()) if (n instanceof FakeElement) this.insertBefore(n, this.children[0] ?? null);
    }
    insertBefore<T extends FakeElement>(child: T, before: FakeElement | null): T {
      child.parentNode?.removeChild(child);
      child.parentNode = this;
      const i = before ? this.children.indexOf(before) : -1;
      if (i < 0) this.children.push(child); else this.children.splice(i, 0, child);
      return child;
    }
    removeChild<T extends FakeElement>(child: T): T {
      const i = this.children.indexOf(child);
      if (i >= 0) { this.children.splice(i, 1); child.parentNode = null; }
      return child;
    }
    replaceChildren(...nodes: any[]): void { this.innerHTML = ''; this.append(...nodes); }
    remove(): void { this.parentNode?.removeChild(this); }
    contains(other: any): boolean {
      let n: FakeElement | null = other;
      while (n) { if (n === this) return true; n = n.parentNode; }
      return false;
    }
    setAttribute(k: string, v: string): void { this.attributes[k] = String(v); }
    getAttribute(k: string): string | null { return this.attributes[k] ?? null; }
    hasAttribute(k: string): boolean { return k in this.attributes; }
    removeAttribute(k: string): void { delete this.attributes[k]; }
    toggleAttribute(k: string, force?: boolean): boolean {
      const want = force ?? !(k in this.attributes);
      if (want) this.attributes[k] = ''; else delete this.attributes[k];
      return want;
    }
    querySelector(): null { return null; }
    querySelectorAll(): any[] { return []; }
    closest(): null { return null; }
    matches(): boolean { return false; }
    focus(): void {}
    blur(): void {}
    click(): void { this.dispatchEvent(makeEvent('click', this)); }
    scrollIntoView(): void {}
    setPointerCapture(id: number): void { this.__captured.add(id); }
    releasePointerCapture(id: number): void { this.__captured.delete(id); }
    hasPointerCapture(id: number): boolean { return this.__captured.has(id); }
    getContext(kind: string): any {
      if (kind !== '2d') return null;
      return (this.__ctx ??= makeContext(this));
    }
    toDataURL(): string { return 'data:,'; }
    getRootNode(): any { return documentObj; }
    cloneNode(): FakeElement { return new FakeElement(this.tagName); }
    animate(): any { return { cancel() {}, finished: Promise.resolve(), onfinish: null }; }
  }

  function makeEvent(type: string, target: any, init: Record<string, unknown> = {}): any {
    const e: any = {
      type, target, currentTarget: target, timeStamp: now, defaultPrevented: false, isTrusted: true,
      bubbles: true, cancelable: true, isPrimary: true,
      clientX: 0, clientY: 0, pageX: 0, pageY: 0, offsetX: 0, offsetY: 0, screenX: 0, screenY: 0,
      movementX: 0, movementY: 0, deltaX: 0, deltaY: 0, deltaZ: 0, deltaMode: 0,
      button: 0, buttons: 0, pointerId: 1, pointerType: 'mouse', width: 1, height: 1, pressure: 0,
      ctrlKey: false, shiftKey: false, altKey: false, metaKey: false, key: '', code: '', repeat: false,
      touches: [], changedTouches: [], targetTouches: [], detail: 0, scale: 1,
      preventDefault() { e.defaultPrevented = true; },
      stopPropagation() {}, stopImmediatePropagation() {},
      composedPath: () => [target],
      getCoalescedEvents: () => [],
      ...init,
    };
    if (init.clientX !== undefined && init.offsetX === undefined) e.offsetX = init.clientX;
    if (init.clientY !== undefined && init.offsetY === undefined) e.offsetY = init.clientY;
    if (init.clientX !== undefined && init.pageX === undefined) e.pageX = init.clientX;
    if (init.clientY !== undefined && init.pageY === undefined) e.pageY = init.clientY;
    return e;
  }

  // --- observers -------------------------------------------------------------------------------
  const observers = new Set<FakeObserver>();
  class FakeObserver {
    __targets = new Set<any>();
    __cb: Fn;
    constructor(cb: Fn) { this.__cb = cb; }
    observe(target: any): void { this.__targets.add(target); observers.add(this); }
    unobserve(target: any): void { this.__targets.delete(target); if (!this.__targets.size) observers.delete(this); }
    disconnect(): void { this.__targets.clear(); observers.delete(this); }
    takeRecords(): any[] { return []; }
  }
  class FakeResizeObserver extends FakeObserver {}
  class FakeMutationObserver extends FakeObserver {}
  class FakeIntersectionObserver extends FakeObserver {}

  // --- timers and frames -----------------------------------------------------------------------
  let nextId = 1;
  const timeouts = new Map<number, Fn>();
  const intervals = new Map<number, Fn>();
  const frames = new Map<number, Fn>();
  const fakeSetTimeout = (fn: Fn, _ms?: number, ...args: any[]): number => {
    const id = nextId++; timeouts.set(id, () => fn(...args)); return id;
  };
  const fakeSetInterval = (fn: Fn, _ms?: number, ...args: any[]): number => {
    const id = nextId++; intervals.set(id, () => fn(...args)); return id;
  };
  const fakeClear = (id: any): void => { timeouts.delete(id); intervals.delete(id); };
  const fakeRaf = (fn: Fn): number => { const id = nextId++; frames.set(id, fn); return id; };
  const fakeCancelRaf = (id: number): void => { frames.delete(id); };

  // --- the page --------------------------------------------------------------------------------
  const documentObj: any = new FakeTarget();
  documentObj.__name = 'document';
  const htmlEl = new FakeElement('html');
  const bodyEl = new FakeElement('body');
  const headEl = new FakeElement('head');
  htmlEl.__w = 1024; htmlEl.__h = 768;
  htmlEl.appendChild(headEl);
  htmlEl.appendChild(bodyEl);
  Object.assign(documentObj, {
    nodeType: 9, documentElement: htmlEl, body: bodyEl, head: headEl, hidden: false,
    visibilityState: 'visible', activeElement: bodyEl, readyState: 'complete', fullscreenElement: null,
    createElement: (tag: string) => new FakeElement(tag),
    createElementNS: (_ns: string, tag: string) => new FakeElement(tag),
    createTextNode: (text: string) => { const n = new FakeElement('#text'); n.textContent = text; return n; },
    createDocumentFragment: () => new FakeElement('#fragment'),
    getElementById: () => null, querySelector: () => null, querySelectorAll: () => [],
    hasFocus: () => true, elementFromPoint: () => null,
    fonts: Object.assign(new FakeTarget(), { ready: Promise.resolve(), check: () => true, load: () => Promise.resolve([]) }),
  });
  documentObj.fonts.__name = 'document.fonts';

  const windowObj: any = new FakeTarget();
  windowObj.__name = 'window';
  const visualViewport: any = Object.assign(new FakeTarget(), { width: 1024, height: 768, scale: 1, offsetLeft: 0, offsetTop: 0 });
  visualViewport.__name = 'visualViewport';
  const orientation: any = Object.assign(new FakeTarget(), { type: 'landscape-primary', angle: 0 });
  orientation.__name = 'screen.orientation';

  const matchMedia = (query: string): any => {
    const mql: any = new FakeTarget();
    mql.__name = `matchMedia(${query})`;
    mql.media = query;
    mql.matches = false;
    mql.onchange = null;
    mql.addListener = (fn: Fn) => mql.addEventListener('change', fn);
    mql.removeListener = (fn: Fn) => mql.removeEventListener('change', fn);
    return mql;
  };

  const performanceObj = { now: () => now, timeOrigin: 0, mark() {}, measure() {} };

  const pageGlobals: Record<string, any> = {
    document: documentObj,
    navigator: { userAgent: 'fake-page', maxTouchPoints: 0, platform: 'test', language: 'en', languages: ['en'], hardwareConcurrency: 4 },
    screen: { width: 1024, height: 768, availWidth: 1024, availHeight: 768, orientation },
    visualViewport,
    devicePixelRatio: 2,
    innerWidth: 1024, innerHeight: 768, scrollX: 0, scrollY: 0, pageXOffset: 0, pageYOffset: 0,
    matchMedia,
    getComputedStyle: (el: any) => el?.style ?? makeStyle(),
    requestAnimationFrame: fakeRaf, cancelAnimationFrame: fakeCancelRaf,
    setTimeout: fakeSetTimeout, clearTimeout: fakeClear, setInterval: fakeSetInterval, clearInterval: fakeClear,
    performance: performanceObj,
    ResizeObserver: FakeResizeObserver, MutationObserver: FakeMutationObserver, IntersectionObserver: FakeIntersectionObserver,
    Node: FakeElement, Element: FakeElement, HTMLElement: FakeElement, HTMLCanvasElement: FakeElement, HTMLDivElement: FakeElement,
    Path2D: class { addPath() {} moveTo() {} lineTo() {} closePath() {} rect() {} arc() {} },
  };
  Object.assign(windowObj, pageGlobals);
  // Bare `addEventListener(...)` in page code means the window.
  pageGlobals.addEventListener = (...a: [string, any, any?]) => windowObj.addEventListener(...a);
  pageGlobals.removeEventListener = (...a: [string, any, any?]) => windowObj.removeEventListener(...a);
  pageGlobals.dispatchEvent = (e: any) => windowObj.dispatchEvent(e);
  windowObj.window = windowObj; windowObj.self = windowObj; windowObj.top = windowObj; windowObj.parent = windowObj;
  windowObj.globalThis = windowObj;
  documentObj.defaultView = windowObj;
  pageGlobals.window = windowObj;
  pageGlobals.self = windowObj;

  const g = globalThis as any;
  const saved = new Map<string, PropertyDescriptor | undefined>();
  for (const [k, v] of Object.entries(pageGlobals)) {
    saved.set(k, Object.getOwnPropertyDescriptor(g, k));
    Object.defineProperty(g, k, { value: v, configurable: true, writable: true, enumerable: false });
  }

  const containers = new Set<FakeElement>();
  const countNodes = (el: FakeElement): number => el.children.reduce((n, c) => n + 1 + countNodes(c), 0);

  return {
    window: windowObj,
    document: documentObj,
    container(width = 800, height = 400) {
      const el = new FakeElement('div');
      el.__w = width; el.__h = height;
      bodyEl.appendChild(el);
      containers.add(el);
      return el;
    },
    held() {
      let listeners = 0;
      for (const t of targets) listeners += t.__listeners.length;
      let observed = 0;
      for (const o of observers) observed += o.__targets.size;
      let attachedContainers = 0;
      for (const c of containers) if (c.isConnected) attachedContainers++;
      return {
        listeners, observed,
        timers: timeouts.size + intervals.size,
        frames: frames.size,
        nodes: countNodes(bodyEl) + countNodes(headEl) - attachedContainers,
      };
    },
    describeListeners() {
      const out: string[] = [];
      for (const t of targets) {
        const byType = new Map<string, number>();
        for (const l of t.__listeners) byType.set(l.type, (byType.get(l.type) ?? 0) + 1);
        for (const [type, n] of byType) out.push(`${t.__name}: ${type} x${n}`);
      }
      return out;
    },
    runFrames(rounds = 1) {
      for (let r = 0; r < rounds; r++) {
        now += 16;
        const batch = [...frames.entries()];
        frames.clear();
        for (const [, fn] of batch) fn(now);
      }
    },
    runTimers() {
      now += 1000;
      const batch = [...timeouts.values()];
      timeouts.clear();
      for (const fn of batch) fn();
      for (const fn of [...intervals.values()]) fn();
    },
    dispatch(target, type, init) {
      now += 8;
      const n = (target as FakeTarget).__listeners.filter((l) => l.type === type).length;
      if (n) target.dispatchEvent(makeEvent(type, target, init));
      return n;
    },
    targetsListeningTo(type) {
      const out: any[] = [];
      for (const t of targets) if (t.__listeners.some((l) => l.type === type)) out.push(t);
      return out;
    },
    resizeTo(el, width, height) {
      el.__w = width; el.__h = height;
      for (const o of [...observers]) {
        if (!(o instanceof FakeResizeObserver)) continue;
        const entries = [...o.__targets].filter((t) => t === el || el.contains(t)).map((t) => {
          const rect = t.getBoundingClientRect();
          const size = [{ inlineSize: rect.width, blockSize: rect.height }];
          return { target: t, contentRect: rect, contentBoxSize: size, borderBoxSize: size, devicePixelContentBoxSize: size };
        });
        if (entries.length) o.__cb(entries, o);
      }
      windowObj.dispatchEvent(makeEvent('resize', windowObj));
    },
    uninstall() {
      for (const [k, d] of saved) {
        if (d) Object.defineProperty(g, k, d); else delete g[k];
      }
    },
  };
}
