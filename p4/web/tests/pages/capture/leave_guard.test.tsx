import { signal } from '@preact/signals';
import { act, cleanup, render, screen } from '@testing-library/preact';
import { LocationProvider, Route, Router } from 'preact-iso';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { captureSession } from '../../../src/pages/capture/capture_session';
import { frameOpen, openFrame, useLeaveGuard } from '../../../src/pages/capture/leave_guard';
import { leave, pageDropped } from '../../../src/state/leave';
import { fakeHistory } from './fake_history';

const discard = vi.hoisted(() => vi.fn());
vi.mock('../../../src/pages/capture/capture_session', async (original) => ({
  ...(await original<object>()),
  discard,
}));

const CAPTURE = '/ui/capture';
const armed = signal(false);
let guard: ReturnType<typeof useLeaveGuard>;
let tab: ReturnType<typeof fakeHistory>;

function Capture() {
  guard = useLeaveGuard(armed.value);
  return (
    <p>
      the capture <a href="/ui/other">other</a>
      <a href="/ui/other" target="_blank" rel="noopener">
        new tab
      </a>
      <a href="/ui/file" download>
        file
      </a>
      <a href={CAPTURE}>this page</a>
      <a href="https://example.com/">outside</a>
    </p>
  );
}
const shownPages = signal(true);

const settle = () =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(20);
  });
async function open(url: string) {
  tab = fakeHistory(url);
  render(
    <LocationProvider scope="/ui/">
      {shownPages.value ? (
        <Router>
          <Route path="/ui/" component={() => <a href={CAPTURE}>capture</a>} />
          <Route path="/ui/other" component={() => <p>the other page</p>} />
          <Route path={CAPTURE} component={Capture} />
        </Router>
      ) : (
        <p>login</p>
      )}
    </LocationProvider>,
  );
  await settle();
}
const click = async (name: string, init: MouseEventInit = {}) => {
  const event = new MouseEvent('click', {
    bubbles: true,
    cancelable: true,
    composed: true,
    ...init,
  });
  await act(async () => {
    screen.getByText(name).dispatchEvent(event);
  });
  await settle();
  return event;
};
const go = async (steps: number) => {
  history.go(steps);
  await settle();
};
const arm = async (on = true) => {
  await act(async () => {
    armed.value = on;
    captureSession.phase.value = on ? 'capturing' : 'none';
  });
  await settle();
};
const page = () => location.pathname;
const captureShown = () => screen.queryByText('the capture') !== null;
const press = async (button: 'stay' | 'leaveAndDiscard') => {
  await act(async () => {
    if (button === 'leaveAndDiscard') captureSession.phase.value = 'none';
    guard[button]();
    if (button === 'leaveAndDiscard') armed.value = false;
  });
  await settle();
};
/** Home, then the capture page with a running capture. */
async function capturing() {
  await open('/ui/');
  await click('capture');
  await arm();
}

beforeEach(() => {
  vi.useFakeTimers();
  discard.mockClear();
});
afterEach(() => {
  act(() => {
    armed.value = false;
    shownPages.value = true;
    captureSession.phase.value = 'none';
  });
  cleanup();
  frameOpen.value = false;
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('leave_guard', () => {
  describe('leaving', () => {
    describe('A link in the UI, a search result, or Back, during a capture', () => {
      it.each([
        ['a link', () => click('other')],
        [
          'a search result',
          () => act(async () => leave(() => history.pushState(null, '', '/ui/other'))),
        ],
        ['Back', () => go(-1)],
      ])('%s asks, and stays on the page until answered', async (_, way) => {
        await capturing();
        expect(guard.asking).toBe(false);
        await way();
        expect(guard.asking).toBe(true);
        expect(page()).toBe(CAPTURE);
        expect(captureShown()).toBe(true);
        expect(discard).not.toHaveBeenCalled();
      });
    });

    describe('Back again while it asks, or two steps back at once', () => {
      it('stays on the page and goes on asking', async () => {
        await capturing();
        await go(-1);
        await go(-1);
        expect(guard.asking).toBe(true);
        expect(captureShown()).toBe(true);
        await go(-2);
        expect(guard.asking).toBe(true);
        expect(captureShown()).toBe(true);
        expect(page()).toBe(CAPTURE);
      });
    });

    describe('Leave and discard', () => {
      it.each([
        ['a link', () => click('other'), '/ui/other'],
        ['Back', () => go(-1), '/ui/'],
        ['Back twice', () => go(-1).then(() => go(-1)), '/ui/'],
        ['two steps back at once', () => go(-2), '/ui/'],
      ])('after %s discards the capture and goes to that page', async (_, way, to) => {
        await capturing();
        await way();
        await press('leaveAndDiscard');
        expect(discard).toHaveBeenCalledTimes(1);
        expect(page()).toBe(to);
        expect(captureShown()).toBe(false);
      });
    });

    describe('Leave and discard on a page opened directly', () => {
      it('discards the capture, and the next capture is guarded again', async () => {
        await open(CAPTURE);
        await arm();
        await go(-1);
        await press('leaveAndDiscard');
        expect(discard).toHaveBeenCalledTimes(1);
        expect(captureShown()).toBe(true);
        await arm();
        await go(-1);
        expect(guard.asking).toBe(true);
        expect(captureShown()).toBe(true);
      });
    });

    describe('Stay', () => {
      it('changes nothing, and asks again the next time', async () => {
        await capturing();
        await go(-1);
        await press('stay');
        expect(guard.asking).toBe(false);
        expect(discard).not.toHaveBeenCalled();
        await go(-1);
        expect(guard.asking).toBe(true);
        expect(captureShown()).toBe(true);
      });
    });

    describe('Second capture on the same page', () => {
      it('one Back asks, and one leave goes', async () => {
        await capturing();
        await arm(false);
        await arm();
        expect(tab.entries()).toEqual(['/ui/', CAPTURE, CAPTURE]);
        await go(-1);
        expect(guard.asking).toBe(true);
        await press('leaveAndDiscard');
        expect(page()).toBe('/ui/');
      });
    });

    describe('Page reloaded while on the guard entry', () => {
      it('one Back leaves', async () => {
        await capturing();
        await act(async () => {
          armed.value = false;
          captureSession.phase.value = 'none';
          shownPages.value = false;
        });
        cleanup();
        shownPages.value = true;
        render(
          <LocationProvider scope="/ui/">
            <Router>
              <Route path="/ui/" component={() => <p>home</p>} />
              <Route path={CAPTURE} component={Capture} />
            </Router>
          </LocationProvider>,
        );
        await settle();
        expect(captureShown()).toBe(true);
        await go(-1);
        expect(page()).toBe('/ui/');
        expect(captureShown()).toBe(false);
      });
    });

    describe('Click that opens a new tab, saves a file, or stays here', () => {
      it.each([
        ['new tab', {}],
        ['file', {}],
        ['other', { ctrlKey: true }],
        ['other', { button: 1 }],
        ['this page', {}],
        ['outside', {}],
      ])('"%s" %o does not ask', async (name, init) => {
        await capturing();
        // The test page must not follow what the browser would.
        window.addEventListener('click', (e) => e.preventDefault(), { once: true });
        await click(name, init);
        expect(guard.asking).toBe(false);
        expect(captureShown()).toBe(true);
      });
    });

    describe('Closing or reloading the tab', () => {
      const asks = () => {
        const e = new Event('beforeunload', { cancelable: true });
        window.dispatchEvent(e);
        return e.defaultPrevented;
      };
      it('the browser asks during a capture, and not after it', async () => {
        await capturing();
        expect(asks()).toBe(true);
        await arm(false);
        expect(asks()).toBe(false);
      });
    });

    describe('Nothing to lose any more', () => {
      it('does not ask, and one Back leaves the page', async () => {
        await capturing();
        await arm(false);
        await go(-1);
        expect(page()).toBe('/ui/');
        expect(captureShown()).toBe(false);
        expect(discard).not.toHaveBeenCalled();
      });

      it('takes the question back when that happens while it asks', async () => {
        await capturing();
        await go(-1);
        await arm(false);
        expect(guard.asking).toBe(false);
        expect(captureShown()).toBe(true);
      });
    });

    describe('Back from one frame on a phone', () => {
      it.each([true, false])(
        'returns to the list and does not ask (capture runs: %s)',
        async (on) => {
          await capturing();
          await arm(on);
          await act(async () => openFrame());
          expect(frameOpen.value).toBe(true);
          await go(-1);
          expect(frameOpen.value).toBe(false);
          expect(guard.asking).toBe(false);
          expect(captureShown()).toBe(true);
          await go(-1);
          expect(guard.asking).toBe(on);
          expect(page()).toBe(on ? CAPTURE : '/ui/');
        },
      );

      it('leaves with one Back also when no capture ever ran on this entry', async () => {
        await open('/ui/');
        await click('capture');
        await act(async () => openFrame());
        await go(-1);
        expect(frameOpen.value).toBe(false);
        expect(captureShown()).toBe(true);
        await go(-1);
        expect(page()).toBe('/ui/');
      });
    });

    describe('Forward after that', () => {
      it('opens the selected frame again', async () => {
        await capturing();
        await act(async () => openFrame());
        await go(-1);
        await go(1);
        expect(frameOpen.value).toBe(true);
        expect(guard.asking).toBe(false);
      });
    });

    describe('Page entered on the entry of a frame', () => {
      it('shows the list, and one Back leaves', async () => {
        await open('/ui/');
        await click('capture');
        await act(async () => openFrame());
        await go(-1);
        await go(-1);
        expect(page()).toBe('/ui/');
        await go(2);
        expect(captureShown()).toBe(true);
        expect(frameOpen.value).toBe(false);
        await go(-1);
        expect(page()).toBe('/ui/');
      });
    });

    describe('Login screen takes the page’s place', () => {
      it('discards the capture', async () => {
        await capturing();
        cleanup();
        expect(discard).toHaveBeenCalledTimes(1);
      });

      it('leaves an ended capture alone', async () => {
        await capturing();
        captureSession.phase.value = 'ended';
        cleanup();
        expect(discard).not.toHaveBeenCalled();
      });
    });

    describe('Log out', () => {
      it('discards the capture, and nothing asks', async () => {
        await capturing();
        pageDropped();
        expect(discard).toHaveBeenCalledTimes(1);
        const went = vi.fn();
        leave(went);
        expect(went).toHaveBeenCalledTimes(1);
      });
    });
  });
});
