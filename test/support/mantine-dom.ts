import { vi } from 'vitest';

/**
 * Gives jsdom the browser features Mantine's components read: the colour scheme through `matchMedia`, popover and input sizing through `ResizeObserver`, and the highlighted option scrolled into view. A test that renders a Mantine component imports this module first, and the stubs stay for the rest of its file.
 */
Object.defineProperty(window, 'matchMedia', {
  configurable: true,
  value: (query: string) => ({
    addEventListener: (): void => undefined,
    matches: false,
    media: query,
    removeEventListener: (): void => undefined,
  }),
});
Reflect.set(Element.prototype, 'scrollIntoView', vi.fn());
Reflect.set(globalThis, 'ResizeObserver', class {
  public disconnect = vi.fn();

  public observe = vi.fn();

  public unobserve = vi.fn();
});
