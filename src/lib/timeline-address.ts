/** The attribute on the empty element that sits at the scroll position where the timeline has finished opening. */
export const listOpenAttribute = 'data-list-open';

/** The id of the same element, so the timeline page can be opened at it with scripts off. */
export const listOpenId = 'list';

/** The attribute on the root element that holds the list fully open while the browser puts the reader back deep in it. */
export const restoringAttribute = 'data-list-restoring';

interface PageAddress {
  readonly path: string;
  readonly title: string;
}

/* The home page and the timeline page are one document that differ in where it starts: the timeline page starts scrolled to where the list is open. This lands there, and keeps the address and title on whichever of the two the reader is looking at. 
 *
 * A browser restores a position before the list has opened, when the page is too short to hold one past where it opens, and would stop short. So leaving from there is remembered, and arriving again holds the list open until the position is back. A link to a heading in the list needs the same. It runs as its own source text, so it names nothing outside itself. */
function followTimeline(attribute: string, restoring: string, home: PageAddress, list: PageAddress): void {
  const mark = document.querySelector(`[${attribute}]`);
  if (mark === null) {
    return;
  }
  const openAt = (): number => mark.getBoundingClientRect().top + window.scrollY;
  /* A reload or a step through history restores the reader's own position, so only a fresh arrival is moved. */
  const arrived = performance.getEntriesByType('navigation').some((entry) => 'type' in entry && entry.type === 'navigate');
  const remembered = (): string => `${restoring}:${window.location.pathname}`;
  if (window.location.hash !== '' || (!arrived && window.sessionStorage.getItem(remembered()) !== null)) {
    document.documentElement.setAttribute(restoring, '');
    /* Two frames after the page is shown, the browser has scrolled. */
    window.addEventListener('pageshow', () => {
      window.requestAnimationFrame(() => {
        window.requestAnimationFrame(() => {
          document.documentElement.removeAttribute(restoring);
        });
      });
    }, { once: true });
  } else if (arrived && window.location.pathname === list.path) {
    window.scrollTo({ behavior: 'instant', top: openAt() });
  }
  window.addEventListener('pagehide', () => {
    if (window.scrollY > openAt()) {
      window.sessionStorage.setItem(remembered(), '');
    } else {
      window.sessionStorage.removeItem(remembered());
    }
  });
  /* The two addresses are one document, so a plain click from one to the other scrolls there and lets the list open or close on the way, instead of loading the page again. Without motion or scroll-driven animation the link loads as usual. */
  const glides = window.matchMedia('(prefers-reduced-motion: no-preference)').matches && CSS.supports('animation-timeline: scroll()');
  /* Where a click is taking the reader, while it does: the address is already the destination's, and must not follow the positions passed on the way. */
  let destination: number | undefined;
  document.addEventListener(
    'click',
    (event) => {
      if (!glides || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || !(event.target instanceof Element)) {
        return;
      }
      const link = event.target.closest('a');
      if (link?.origin !== window.location.origin || link.target !== '' || link.search !== '' || link.hash !== '') {
        return;
      }
      const page = [home, list].find((candidate) => candidate.path === link.pathname);
      if (page === undefined) {
        return;
      }
      event.preventDefault();
      const top = page === list ? openAt() : 0;
      if (window.location.pathname !== page.path) {
        window.history.pushState(null, '', page.path);
        document.title = page.title;
      }
      /* A scroll of less than a pixel fires no event to end the journey. */
      destination = Math.abs(window.scrollY - top) < 1 ? undefined : top;
      window.scrollTo({ behavior: 'smooth', top });
    },
    /* Before the router's own handler, which leaves a click already dealt with alone. */
    true,
  );
  /* The reader taking over ends the journey. */
  for (const type of ['wheel', 'touchstart', 'pointerdown', 'keydown']) {
    window.addEventListener(type, () => {
      destination = undefined;
    }, { passive: true });
  }
  window.addEventListener(
    'scroll',
    () => {
      if (destination !== undefined) {
        if (Math.abs(window.scrollY - destination) < 1) {
          destination = undefined;
        }

        return;
      }
      const shown = window.scrollY >= openAt() / 2 ? list : home;
      if (window.location.pathname !== shown.path) {
        /* Replaced, not pushed, so scrolling adds nothing to the back button. The null state has Next's router take up the new path, which the navigation highlights from. */
        window.history.replaceState(null, '', `${shown.path}${window.location.search}`);
      }
      /* Checked apart from the path: a step through history restores the address but leaves the title of the page first loaded. */
      if (document.title !== shown.title) {
        document.title = shown.title;
      }
    },
    { passive: true },
  );
}

/**
 * The script for the home and timeline pages, which must run after the element carrying `listOpenAttribute` and the list it measures.
 * @param home - The home page's path and title.
 * @param list - The timeline page's path and title.
 * @returns The script's source.
 */
export function timelineAddressScript(home: PageAddress, list: PageAddress): string {
  return `(${followTimeline.toString()})(${[listOpenAttribute, restoringAttribute, home, list].map((argument) => JSON.stringify(argument)).join(',')})`;
}
