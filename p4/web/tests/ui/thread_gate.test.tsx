import { act, cleanup, render, screen } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { DeviceStatus } from '../../src/api/types';
import { status } from '../../src/state/board';
import { ThreadGate } from '../../src/ui/thread_gate';

const RUNNING: DeviceStatus = {
  mode: 'BR_RUNNING',
  app: { version: '0.7.0', slot: 0 },
  zigbee_channel: null,
  otbr_channel: 'builtin-c6',
  fault_reason: null,
  thread: { role: 'router', network_name: 'n', channel: 15, pan_id: '0xbbc1', ext_pan_id: 'aa' },
};

beforeEach(() => {
  status.value = RUNNING;
});
afterEach(() => {
  act(() => cleanup());
});

const view = () =>
  render(
    <ThreadGate level="running">
      <p>page content</p>
    </ThreadGate>,
  );

describe('ThreadGate', () => {
  describe('On an open gate', () => {
    it('renders the children and no status line', () => {
      view();
      expect(screen.getByText('page content')).toBeTruthy();
      expect(screen.queryByRole('status')).toBeNull();
    });
  });

  describe('On a gate', () => {
    it('renders the line and its link, and not the children', () => {
      status.value = { ...RUNNING, mode: 'SNIFFER' };
      view();
      expect(screen.getByRole('status').textContent).toBe(
        'A packet capture is running: the Thread network is stopped until it ends. Open Packet capture',
      );
      expect(screen.getByRole('link', { name: 'Open Packet capture' }).getAttribute('href')).toBe(
        '/ui/capture',
      );
      expect(screen.queryByText('page content')).toBeNull();
    });

    it('a gate without a link renders the text alone', () => {
      status.value = { ...RUNNING, mode: 'STARTING' };
      view();
      expect(screen.getByRole('status').textContent).toBe('The Thread stack is starting.');
      expect(screen.queryByRole('link')).toBeNull();
    });
  });

  describe("On the store's status changing to a gated mode", () => {
    it('replaces the children with the line', () => {
      view();
      act(() => {
        status.value = { ...RUNNING, mode: 'RADIO_FAULT', fault_reason: 'rcp timeout' };
      });
      expect(screen.queryByText('page content')).toBeNull();
      expect(screen.getByRole('status').textContent).toContain(
        'The radio is not working (rcp timeout)',
      );
    });
  });

  describe('On a hostile fault_reason', () => {
    it('renders it as text', () => {
      status.value = {
        ...RUNNING,
        mode: 'RADIO_FAULT',
        fault_reason: '<img src=x onerror=alert(1)>',
      };
      const { container } = view();
      expect(container.querySelector('img')).toBeNull();
      expect(screen.getByRole('status').textContent).toContain('<img src=x onerror=alert(1)>');
    });
  });
});
