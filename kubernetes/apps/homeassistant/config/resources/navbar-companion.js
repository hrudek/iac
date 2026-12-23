// Companion of the navbar-card on `home-dash`: what its config and CSS cannot do.
(() => {
  if (window.__navbarCompanion) return;
  window.__navbarCompanion = true;

  // Drop the history entries of open Bubble pop-ups, so that Back does not open them again.
  const leavePopups = async () => {
    const isPopup = ({ url }) => {
      const { pathname, hash } = new URL(url);
      return pathname === location.pathname && hash !== '';
    };
    const entries = navigation.entries().slice(0, navigation.currentEntry.index + 1);
    const below = entries.findLastIndex((entry) => !isPopup(entry));
    const hasPage = below >= 0 && new URL(entries[below].url).pathname === location.pathname;
    const target = entries[hasPage ? below : below + 1];
    if (target.key !== navigation.currentEntry.key) await navigation.traverseTo(target.key).finished;
    if (!hasPage) {
      history.replaceState(null, '', location.pathname + location.search);
      window.dispatchEvent(new Event('location-changed'));
    }
  };

  let tapped = null;
  const onBarClick = async (event) => {
    if (!tapped && (!location.hash || !window.navigation)) return; // the Navigation API needs iOS 26.2
    event.stopPropagation();
    const route = event.composedPath().find((node) => node.matches?.('.route'));
    if (!route) return;
    const leaving = tapped !== null;
    tapped = route;
    if (leaving) return;
    try {
      await leavePopups();
    } finally {
      const last = tapped;
      tapped = null;
      last.click();
    }
  };

  customElements.whenDefined('navbar-card').then((NavbarCard) => {
    const { updated } = NavbarCard.prototype;
    NavbarCard.prototype.updated = function (changed) {
      updated.call(this, changed);
      this.addEventListener('click', onBarClick, { capture: true });
      for (const route of this.renderRoot.querySelectorAll('.route')) {
        route.setAttribute('role', 'button');
        route.setAttribute('aria-current', route.classList.contains('active') ? 'page' : 'false');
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
