import { act, cleanup, render, screen } from '@testing-library/preact';
import type { ComponentType } from 'preact';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { pages } from '../../src/pages/thread_pages';
import { reachable, status } from '../../src/state/board';
import { STATUS } from './network/fixtures';
import { board, calls, settle, setUp, tearDown } from './network/harness';

beforeEach(() => {
  setUp();
  status.value = null;
  reachable.value = true;
});
afterEach(() => {
  act(() => cleanup());
  reachable.value = true;
  tearDown();
});

const page = (id: string) => pages[id] as ComponentType;
const heading = () => screen.queryByRole('heading', { level: 1, name: 'Network' });

async function open(id = 'thread-network') {
  const Page = page(id);
  const view = render(<Page />);
  await settle();
  return view;
}

describe('thread_pages', () => {
  describe('On a Thread page opened before the first status answer', () => {
    it('shows nothing of the page', async () => {
      await open();
      expect(heading()).toBeNull();
    });

    it('sends no request', async () => {
      await open();
      await settle(20000);
      expect(board.fetchMock).not.toHaveBeenCalled();
    });

    for (const id of ['console', 'mesh-tools', 'routing'])
      it(`holds the ${id} page too`, async () => {
        const { container } = await open(id);
        expect(container.innerHTML).toBe('');
        expect(board.fetchMock).not.toHaveBeenCalled();
      });
  });

  describe('On the first status answer with Thread running', () => {
    it('the page appears and reads the network at once', async () => {
      await open();
      act(() => {
        status.value = STATUS;
      });
      await settle();
      expect(heading()).toBeTruthy();
      expect(calls('/get_properties')).toHaveLength(1);
    });
  });

  describe('On the first status answer with a packet capture running', () => {
    it('the page shows the capture line and sends no Thread request', async () => {
      await open();
      act(() => {
        status.value = { ...STATUS, mode: 'SNIFFER', thread: null };
      });
      await settle(20000);
      expect(screen.getByText(/A packet capture is running/)).toBeTruthy();
      expect(calls('/get_properties')).toHaveLength(0);
      expect(calls('/node')).toHaveLength(0);
    });
  });

  describe('On a board that counts as unreachable before any status answer', () => {
    it('the page appears, so its own errors show', async () => {
      await open();
      act(() => {
        reachable.value = false;
      });
      await settle();
      expect(heading()).toBeTruthy();
    });
  });

  describe('On the Zigbee page before the first status answer', () => {
    it('the page appears: it does not depend on Thread', async () => {
      await open('zigbee');
      expect(screen.getByRole('heading', { level: 1 })).toBeTruthy();
    });
  });
});
