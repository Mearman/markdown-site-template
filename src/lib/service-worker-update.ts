/** The parts of the browser that keeping the site up to date touches. */
export interface UpdateHost {
  readonly container: Pick<ServiceWorkerContainer, 'addEventListener' | 'controller' | 'register'>;
  readonly page: Pick<Document, 'addEventListener' | 'visibilityState'>;
  /** Runs a task after the current event, and never once the page has been left. */
  readonly later: (task: () => void) => void;
  readonly reload: () => void;
}

/**
 * Registers the service worker and keeps an open page on the latest build. A new worker is told to take over only while the page is hidden, and the page reloads only while hidden, so reading is never interrupted. The first install reloads nothing.
 * @param host - The browser objects to act on.
 * @returns A promise that settles once the worker is registered.
 * @throws Error - when the browser refuses the registration.
 */
export async function keepUpToDate(host: UpdateHost): Promise<void> {
  const { container, later, page, reload } = host;
  let controlled = container.controller !== null;
  let waiting: ServiceWorker | null = null;
  let stale = false;

  /* Leaving a page also hides it, and a reload started then would replace the page being navigated to, so the work waits for a task that a departing page never runs. */
  const applyWhenHidden = (): void => {
    later(() => {
      if (page.visibilityState !== 'hidden') {
        return;
      }
      if (stale) {
        stale = false;
        reload();
      } else {
        waiting?.postMessage({ type: 'SKIP_WAITING' });
        waiting = null;
      }
    });
  };

  container.addEventListener('controllerchange', () => {
    if (controlled) {
      stale = true;
      applyWhenHidden();
    }
    controlled = true;
  });

  const registration = await container.register('/sw.js', { updateViaCache: 'none' });
  const found = (worker: ServiceWorker | null): void => {
    /* With no worker in control yet this is the first install, which activates by itself. */
    if (worker !== null && container.controller !== null) {
      waiting = worker;
      applyWhenHidden();
    }
  };
  found(registration.waiting);
  registration.addEventListener('updatefound', () => {
    const worker = registration.installing;
    worker?.addEventListener('statechange', () => {
      if (worker.state === 'installed') {
        found(worker);
      }
    });
  });

  /* An installed app can stay open for days without a navigation, which is otherwise when the browser looks for a new worker. */
  page.addEventListener('visibilitychange', () => {
    if (page.visibilityState === 'hidden') {
      applyWhenHidden();
    } else {
      void registration.update();
    }
  });
}
