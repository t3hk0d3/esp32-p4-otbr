import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { changeState } from '../../../src/pages/network/change_state';
import { DatasetSection } from '../../../src/pages/network/dataset_section';
import { status } from '../../../src/state/board';
import { holdOperation } from '../../../src/state/operation';
import { OTHER_DATASET } from './dataset_fixture';
import { STATUS } from './fixtures';
import { board, calls, OWN_DATASET, settle, setUp, tearDown } from './harness';

beforeEach(setUp);
afterEach(() => {
  act(() => cleanup());
  tearDown();
});

const box = () => screen.getByLabelText('Active dataset TLVs (hex)') as HTMLTextAreaElement;
const join = () => screen.getByRole('button', { name: 'Join' }) as HTMLButtonElement;
const fold = () => screen.getByRole('button', { name: /This board's dataset/ });
const own = () => screen.getByTestId('own-dataset');

describe('DatasetSection', () => {
  describe('On load', () => {
    it('Join is disabled and nothing is read', () => {
      render(<DatasetSection />);
      expect(join().disabled).toBe(true);
      expect(calls('/node/dataset/active')).toHaveLength(0);
    });
  });

  describe('On typing a valid dataset', () => {
    it('shows the network and enables Join', () => {
      render(<DatasetSection />);
      fireEvent.input(box(), { target: { value: OTHER_DATASET } });
      expect(screen.getByText('Network: Other (channel 20, PAN 0xbeef)')).toBeTruthy();
      expect(join().disabled).toBe(false);
    });
  });

  describe('On typing a bad dataset', () => {
    it('shows the parse problem and keeps Join disabled', () => {
      render(<DatasetSection />);
      fireEvent.input(box(), { target: { value: 'xyz' } });
      expect(screen.getByText('Not a hex string')).toBeTruthy();
      expect(join().disabled).toBe(true);
    });
  });

  describe('On Join', () => {
    it('asks with both networks; confirming stores the dataset and ends with the network named', async () => {
      render(<DatasetSection />);
      board.role = 'detached';
      fireEvent.input(box(), { target: { value: ` ${OTHER_DATASET.toUpperCase()} ` } });
      fireEvent.click(join());
      const ask = screen.getByRole('dialog', { name: 'Replace the network?' });
      expect(ask.textContent).toContain(
        'This board is on MyHome (channel 15, PAN 0x1234). That network is replaced by Other (channel 20, PAN 0xbeef). Continue?',
      );
      fireEvent.click(within(ask).getByRole('button', { name: 'Join' }));
      await settle();
      const put = calls('/node/dataset/active', 'PUT')[0]?.[1] as RequestInit;
      expect(put.body).toBe(OTHER_DATASET);
      expect(screen.getByText('Dataset stored — attaching...')).toBeTruthy();
      expect(join().disabled).toBe(true);
      board.role = 'router';
      act(() => {
        status.value = { ...STATUS, thread: { ...STATUS.thread, network_name: 'Other' } as never };
      });
      await settle(2000);
      expect(screen.getByText('Joined Other as router.')).toBeTruthy();
      expect(box().value).toBe('');
    });

    it('Cancel sends nothing', () => {
      render(<DatasetSection />);
      fireEvent.input(box(), { target: { value: OTHER_DATASET } });
      fireEvent.click(join());
      fireEvent.click(
        within(screen.getByRole('dialog', { name: 'Replace the network?' })).getByRole('button', {
          name: 'Cancel',
        }),
      );
      expect(calls('/node/dataset/active', 'PUT')).toHaveLength(0);
    });
  });

  describe('On opening "This board\'s dataset"', () => {
    it('reads it once; the box shows dots until Show; Copy copies the dataset', async () => {
      const writeText = vi.fn(async () => {});
      vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
      render(<DatasetSection />);
      fireEvent.click(fold());
      await settle();
      expect(calls('/node/dataset/active')).toHaveLength(1);
      expect(
        screen.getByText(
          'The active dataset holds the network key: anyone with it can join the network.',
        ),
      ).toBeTruthy();
      expect(own().textContent).not.toContain(OWN_DATASET);
      expect(own().textContent).toContain('•');
      fireEvent.click(screen.getByRole('button', { name: 'Copy' }));
      await settle();
      expect(writeText).toHaveBeenCalledWith(OWN_DATASET);
      fireEvent.click(screen.getByRole('button', { name: 'Show' }));
      expect(own().textContent).toBe(OWN_DATASET);
      fireEvent.click(screen.getByRole('button', { name: 'Hide' }));
      expect(own().textContent).not.toContain(OWN_DATASET);
    });
  });

  describe('On no dataset on the board', () => {
    it('says the board has no network yet, with no Show or Copy', async () => {
      board.routes['/node/dataset/active'] = () => new Response(null, { status: 204 });
      render(<DatasetSection />);
      fireEvent.click(fold());
      await settle();
      expect(screen.getByText('This board has no network yet.')).toBeTruthy();
      expect(screen.queryByRole('button', { name: 'Show' })).toBeNull();
    });
  });

  describe('On closing the fold or leaving the page', () => {
    it('the box is emptied', async () => {
      render(<DatasetSection />);
      fireEvent.click(fold());
      await settle();
      fireEvent.click(fold());
      expect(changeState.ownDataset.value.text).toBe('');
      fireEvent.click(fold());
      await settle();
      expect(changeState.ownDataset.value.text).toBe(OWN_DATASET);
      fireEvent.input(box(), { target: { value: OTHER_DATASET } });
      act(() => cleanup());
      expect(changeState.ownDataset.value.text).toBe('');
      expect(changeState.datasetText.value).toBe('');
    });
  });

  describe('On another operation running', () => {
    it('Join is disabled', () => {
      render(<DatasetSection />);
      fireEvent.input(box(), { target: { value: OTHER_DATASET } });
      act(() => {
        holdOperation('Firmware install');
      });
      expect(join().disabled).toBe(true);
    });
  });
});
