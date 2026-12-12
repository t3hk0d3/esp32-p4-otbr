import { act, cleanup, render, screen } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { DeviceStatus, ThreadIdentity } from '../../../src/api/types';
import { TopologyPage } from '../../../src/pages/topology/topology_page';
import { status } from '../../../src/state/board';

const THREAD: ThreadIdentity = {
  role: 'leader',
  network_name: 'MyHome',
  channel: 26,
  pan_id: '0x1234',
  ext_pan_id: 'aa',
};
const ON_NETWORK: DeviceStatus = {
  mode: 'BR_RUNNING',
  app: { version: '0.8.0', slot: 0 },
  zigbee_channel: null,
  otbr_channel: 'builtin-c6',
  fault_reason: null,
  thread: THREAD,
};

beforeEach(() => {
  status.value = ON_NETWORK;
});

afterEach(() => {
  act(() => cleanup());
  status.value = null;
});

describe('TopologyPage', () => {
  describe('On open', () => {
    it('shows the heading "Topology" and the description of B 2.1', () => {
      render(<TopologyPage />);
      expect(screen.getByRole('heading', { level: 1, name: 'Topology' })).toBeTruthy();
      expect(
        screen.getByText(
          'Every Thread device this border router can see, how they connect, and their addresses.',
        ),
      ).toBeTruthy();
    });
  });

  describe('On a board where Thread cannot scan (the gate at level "network")', () => {
    it('shows the gate line with its link', () => {
      status.value = { ...ON_NETWORK, thread: { ...THREAD, role: 'detached' } };
      render(<TopologyPage />);
      expect(screen.getByRole('status').textContent).toBe(
        'This border router is not on a Thread network yet. Form or join one',
      );
      expect(screen.getByRole('link', { name: 'Form or join one' }).getAttribute('href')).toBe(
        '/ui/thread/network',
      );
    });
  });
});
