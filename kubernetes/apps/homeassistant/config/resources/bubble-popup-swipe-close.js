(() => {
  if (window.__bubblePopupSwipeCloseV11) return;
  window.__bubblePopupSwipeCloseV11 = true;
  window.__bubblePopupSwipeCloseV10 = true;
  window.__bubblePopupSwipeCloseV9 = true;
  window.__mobileHomeBubbleSwipeCloseV8 = true;
  window.__mobileHomeBubbleSwipeCloseV7 = true;
  window.__mobileHomeBubbleSwipeCloseV6 = true;
  window.__mobileHomeBubbleSwipeCloseV5 = true;
  window.__mobileHomeBubbleSwipeCloseV4 = true;
  window.__mobileHomeBubbleSwipeCloseV3 = true;
  window.__mobileHomeBubbleSwipeCloseV2 = true;
  window.__mobileHomeBubbleSwipeClose = true;

  const state = {
    locked: false,
    savedScrollY: 0,
    startX: 0,
    startY: 0,
    lastY: 0,
    lastT: 0,
    deltaY: 0,
    dragging: false,
    candidate: null,
    transitionBefore: '',
  };

  const isTouchDevice = () => window.matchMedia('(pointer: coarse)').matches;
  const hasPopupHash = () => window.location.hash.length > 1;

  function allNodes(root = document) {
    const out = [];
    const walk = (node) => {
      if (!node) return;
      if (node.nodeType === Node.ELEMENT_NODE) {
        out.push(node);
        if (node.shadowRoot) walk(node.shadowRoot);
      }
      for (const child of node.children || []) walk(child);
    };
    walk(root.documentElement || root);
    return out;
  }

  function cleanupOldEffects() {
    document.getElementById('mobile-home-room-popup-overlay')?.remove();
    for (const el of allNodes()) {
      if (el.dataset?.mobileHomeDimmed === '1') {
        el.style.filter = el.dataset.mobileHomeFilterBefore || '';
        el.style.transition = el.dataset.mobileHomeTransitionBefore || '';
        delete el.dataset.mobileHomeDimmed;
        delete el.dataset.mobileHomeFilterBefore;
        delete el.dataset.mobileHomeTransitionBefore;
      }
      if (el.dataset?.mobileHomePopupPromoted === '1') {
        el.style.zIndex = el.dataset.mobileHomePopupZIndexBefore || '';
        delete el.dataset.mobileHomePopupPromoted;
        delete el.dataset.mobileHomePopupZIndexBefore;
      }
    }
  }

  function popupScore(el) {
    const rect = el.getBoundingClientRect();
    if (rect.width < 220 || rect.height < 120) return -1;
    if (rect.bottom < 0 || rect.top > window.innerHeight) return -1;

    const cs = getComputedStyle(el);
    const text = `${el.localName} ${el.id || ''} ${el.className || ''}`.toLowerCase();
    let score = 0;

    if (text.includes('bubble') && (text.includes('popup') || text.includes('pop-up'))) score += 90;
    if (text.includes('container')) score += 15;
    if (text.includes('backdrop') || text.includes('background')) score -= 100;
    if (cs.position === 'fixed') score += 35;
    if (Number.parseInt(cs.zIndex, 10) > 10) score += 20;
    if (rect.bottom > window.innerHeight * 0.55) score += 10;
    if (rect.width <= window.innerWidth + 4) score += 8;

    return score;
  }

  function findPopup() {
    return allNodes()
      .map((el) => ({ el, score: popupScore(el) }))
      .filter((item) => item.score > 0)
      .sort((a, b) => b.score - a.score)[0]?.el || null;
  }

  function isBubblePopupOpen() {
    return isTouchDevice() && hasPopupHash() && !!findPopup();
  }

  function closePopup() {
    if (!hasPopupHash()) return;
    const oldUrl = window.location.href;
    const newUrl = `${window.location.pathname}${window.location.search}`;
    window.history.replaceState(window.history.state, '', newUrl);
    window.dispatchEvent(new HashChangeEvent('hashchange', { oldURL: oldUrl, newURL: window.location.href }));
    window.dispatchEvent(new Event('location-changed'));
    syncUi();
  }

  function lockPageScroll() {
    cleanupOldEffects();
    if (state.locked) return;
    state.savedScrollY = window.scrollY;
    document.documentElement.style.overflow = 'hidden';
    document.body.style.overflow = 'hidden';
    document.body.style.position = 'fixed';
    document.body.style.top = `-${state.savedScrollY}px`;
    document.body.style.left = '0';
    document.body.style.right = '0';
    document.body.style.width = '100%';
    state.locked = true;
  }

  function unlockPageScroll() {
    cleanupOldEffects();
    if (!state.locked) return;
    document.documentElement.style.overflow = '';
    document.body.style.overflow = '';
    document.body.style.position = '';
    document.body.style.top = '';
    document.body.style.left = '';
    document.body.style.right = '';
    document.body.style.width = '';
    window.scrollTo(0, state.savedScrollY);
    state.locked = false;
  }

  function syncUi() {
    if (isBubblePopupOpen()) lockPageScroll();
    else unlockPageScroll();
  }

  function scheduleSync() {
    syncUi();
    setTimeout(syncUi, 80);
    setTimeout(syncUi, 240);
    setTimeout(syncUi, 600);
  }

  function resetPopup(animated = true) {
    const popup = state.candidate;
    if (!popup) return;

    popup.style.transition = animated ? 'transform 220ms cubic-bezier(.2, .8, .2, 1)' : state.transitionBefore;
    popup.style.transform = '';

    setTimeout(() => {
      if (popup) popup.style.transition = state.transitionBefore;
    }, 240);
  }

  function targetIsInteractive(event) {
    const path = event.composedPath ? event.composedPath() : [];
    return path.some((el) => {
      if (!el?.localName) return false;
      const tag = el.localName.toLowerCase();
      if (['hui-map-card', 'ha-map'].includes(tag)) return true;
      const cls = typeof el.className === 'string' ? el.className : '';
      if (/\b(leaflet-container|maplibregl-map|maplibregl-canvas)\b/.test(cls)) return true;
      const role = el.getAttribute?.('role');
      return ['ha-slider', 'mwc-slider', 'input', 'select', 'textarea'].includes(tag) || role === 'slider';
    });
  }

  document.addEventListener('touchstart', (event) => {
    if (!isTouchDevice() || !hasPopupHash() || event.touches.length !== 1 || targetIsInteractive(event)) return;

    const popup = findPopup();
    if (!popup) return;

    state.candidate = popup;
    state.transitionBefore = popup.style.transition;
    state.startX = event.touches[0].clientX;
    state.startY = event.touches[0].clientY;
    state.lastY = state.startY;
    state.lastT = performance.now();
    state.deltaY = 0;
    state.dragging = false;
    popup.style.willChange = 'transform';
  }, { capture: true, passive: true });

  document.addEventListener('touchmove', (event) => {
    if (!state.candidate || !hasPopupHash() || event.touches.length !== 1) return;

    const y = event.touches[0].clientY;
    const x = event.touches[0].clientX;
    const deltaX = x - state.startX;
    const rawDeltaY = y - state.startY;

    if (!state.dragging) {
      if (rawDeltaY < 8 || Math.abs(deltaX) > 90) return;
      state.dragging = true;
      state.candidate.style.transition = 'none';
    }

    event.preventDefault();
    state.deltaY = Math.max(0, rawDeltaY);
    const eased = state.deltaY < 260 ? state.deltaY : 260 + (state.deltaY - 260) * 0.32;
    state.candidate.style.transform = `translate3d(0, ${eased}px, 0)`;
    state.lastY = y;
    state.lastT = performance.now();
  }, { capture: true, passive: false });

  document.addEventListener('touchend', () => {
    if (!state.candidate) return;

    const velocity = (state.deltaY - Math.max(0, state.lastY - state.startY)) / Math.max(1, performance.now() - state.lastT);
    const shouldClose = state.dragging && (state.deltaY > 120 || velocity > 0.45);

    if (shouldClose) {
      const popup = state.candidate;
      popup.style.transition = 'transform 180ms cubic-bezier(.32, .72, 0, 1)';
      popup.style.transform = `translate3d(0, ${window.innerHeight}px, 0)`;
      setTimeout(closePopup, 120);
    } else {
      resetPopup(true);
    }

    state.dragging = false;
    state.candidate = null;
  }, { capture: true, passive: true });

  document.addEventListener('touchcancel', () => {
    resetPopup(true);
    state.dragging = false;
    state.candidate = null;
  }, { capture: true, passive: true });

  window.addEventListener('hashchange', scheduleSync);
  window.addEventListener('popstate', scheduleSync);
  window.addEventListener('location-changed', scheduleSync);
  document.addEventListener('visibilitychange', scheduleSync);

  setInterval(syncUi, 500);
  scheduleSync();
})();