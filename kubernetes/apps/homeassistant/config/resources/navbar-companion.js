// Companion of the navbar-card on `home-dash`: what its config and CSS cannot do.
(() => {
  if (window.__navbarCompanion) return;
  window.__navbarCompanion = true;

  // navbar-card evaluates `selected` only when it renders, so a changed hash has to trigger a render.
  const cards = new Set();
  const refresh = () => {
    for (const card of cards) {
      if (card.isConnected) card.requestUpdate();
      else cards.delete(card);
    }
  };
  for (const event of ['location-changed', 'hashchange', 'popstate']) window.addEventListener(event, refresh);

  // Bubble closes the open pop-up on a click outside of it with an asynchronous history.back(), which can
  // undo the navigation to the pop-up of the tapped item. Its listener is on window, so end the click here.
  const endClick = (event) => event.stopPropagation();

  customElements.whenDefined('navbar-card').then((NavbarCard) => {
    const { updated } = NavbarCard.prototype;
    NavbarCard.prototype.updated = function (changed) {
      updated.call(this, changed);
      cards.add(this);
      this.addEventListener('click', endClick);
      for (const route of this.renderRoot.querySelectorAll('.route')) {
        route.setAttribute('role', 'button');
        route.setAttribute('aria-current', String(route.classList.contains('active')));
      }
    };
  });

  // Keep Bubble pop-ups out of the iPhone Duo's one-sided system bar, where the navigation bar sits.
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(`
    :host {
      --inset-left: var(--safe-area-inset-left, env(safe-area-inset-left, 0px));
      --inset-right: var(--safe-area-inset-right, env(safe-area-inset-right, 0px));
    }
    @container (style(--inset-right > 70px) and style(--inset-left < 20px)) or (style(--inset-left > 70px) and style(--inset-right < 20px)) {
      @media (max-width: 599px) {
        .bubble-pop-up:not(.editor) {
          width: calc(100% - var(--inset-left) - var(--inset-right));
          inset-inline-start: calc(7px + var(--inset-left));
        }
      }
      /* From 600px Bubble centres a fixed width in the window: centre it in the free part instead */
      @media (min-width: 600px) {
        .bubble-pop-up:not(.editor) { translate: calc((var(--inset-left) - var(--inset-right)) / 2); }
      }
    }
  `);
  customElements.whenDefined('bubble-card').then((BubbleCard) => {
    // Runs on connect and on every state change. Lifecycle callbacks cannot be patched after define().
    const { updateBubbleCard } = BubbleCard.prototype;
    BubbleCard.prototype.updateBubbleCard = function (...args) {
      const result = updateBubbleCard.apply(this, args);
      const root = this.shadowRoot;
      if (root && !root.adoptedStyleSheets.includes(sheet)) root.adoptedStyleSheets.push(sheet);
      return result;
    };
  });
})();
