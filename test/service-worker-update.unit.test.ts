import { describe, expect, it } from 'vitest';

import { keepUpToDate } from '../src/lib/service-worker-update';

interface Options {
  readonly controlled: boolean;
  readonly waiting: boolean;
}

type Recorder = (entry: string) => void;

class FakeWorker extends EventTarget {
  constructor(private readonly record: Recorder) {
    super();
  }

  postMessage(): void {
    this.record('skip');
  }
}

class FakeRegistration extends EventTarget {
  readonly installing = null;

  constructor(private readonly record: Recorder, readonly waiting: FakeWorker | null) {
    super();
  }

  async update(): Promise<void> {
    this.record('update');
    await Promise.resolve();
  }
}

class FakeContainer extends EventTarget {
  constructor(readonly controller: FakeWorker | null, private readonly registration: FakeRegistration) {
    super();
  }

  async register(): Promise<FakeRegistration> {
    return await Promise.resolve(this.registration);
  }
}

class FakePage extends EventTarget {
  visibilityState = 'visible';
}

async function start({ controlled, waiting }: Options): Promise<{ container: EventTarget; hide: () => void; show: () => void; log: string[] }> {
  const log: string[] = [];
  const record: Recorder = (entry) => { log.push(entry); };
  const worker = new FakeWorker(record);
  const container = new FakeContainer(controlled ? worker : null, new FakeRegistration(record, waiting ? worker : null));
  const page = new FakePage();
  const change = (visibilityState: string): void => {
    page.visibilityState = visibilityState;
    page.dispatchEvent(new Event('visibilitychange'));
  };
  await keepUpToDate({
    // The fakes implement only the members `keepUpToDate` reads, which the DOM types cannot express.
    container: container as never,
    later: (task) => { task(); },
    page: page as never,
    reload: () => { record('reload'); },
  });

  return { container, hide: () => { change('hidden'); }, log, show: () => { change('visible'); } };
}

describe('keeping the site up to date', () => {
  it('switches to a waiting worker once the page is hidden, then reloads it', async () => {
    const { container, hide, log } = await start({ controlled: true, waiting: true });
    expect(log).toEqual([]);
    hide();
    container.dispatchEvent(new Event('controllerchange'));

    expect(log).toEqual(['skip', 'reload']);
  });

  it('holds the reload of a visible page until it is hidden', async () => {
    const { container, hide, log } = await start({ controlled: true, waiting: false });
    container.dispatchEvent(new Event('controllerchange'));
    expect(log).toEqual([]);
    hide();

    expect(log).toEqual(['reload']);
  });

  it('reloads nothing on the first install', async () => {
    const { container, hide, log } = await start({ controlled: false, waiting: false });
    container.dispatchEvent(new Event('controllerchange'));
    hide();

    expect(log).toEqual([]);
  });

  it('looks for a new worker when the page is shown again', async () => {
    const { hide, show, log } = await start({ controlled: true, waiting: false });
    hide();
    show();

    expect(log).toEqual(['update']);
  });
});
