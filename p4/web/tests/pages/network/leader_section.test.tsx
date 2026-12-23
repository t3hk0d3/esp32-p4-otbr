import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { LeaderSection } from '../../../src/pages/network/leader_section';
import { holdOperation } from '../../../src/state/operation';
import { json } from './fixtures';
import { board, bodies, calls, settle, setUp, tearDown } from './harness';

beforeEach(setUp);
afterEach(() => {
  act(() => cleanup());
  tearDown();
});

async function open() {
  render(<LeaderSection />);
  await settle();
}
const slider = () => screen.getByRole('slider') as HTMLInputElement;
const save = () => screen.getByRole('button', { name: 'Save' }) as HTMLButtonElement;
const become = () => screen.getByRole('button', { name: 'Become leader' }) as HTMLButtonElement;
const dialog = () => screen.queryByRole('dialog', { name: 'Become leader?' });
const reads = () => calls('/device/thread').length + calls('/node').length;

describe('LeaderSection', () => {
  describe('On load', () => {
    it('shows the role, both weights, the breakdown, the verdict and the hint', async () => {
      await open();
      expect(screen.getByText('Role:').parentElement?.textContent).toContain('router');
      expect(within(screen.getByTestId('leader-own')).getByText('73')).toBeTruthy();
      expect(screen.getByTestId('leader-own').textContent).toContain('65 base · +8 adjustment');
      expect(within(screen.getByTestId('leader-other')).getByText('65')).toBeTruthy();
      expect(screen.getByTestId('leader-other').textContent).toContain('router 0x2c00');
      expect(
        screen.getByText('Higher than the leader: this board wins the next merge.'),
      ).toBeTruthy();
      expect(
        screen.getByText('Takes over now. The mesh reattaches for a few seconds.'),
      ).toBeTruthy();
      expect(slider().value).toBe('8');
      expect(save().disabled).toBe(true);
      expect(become().disabled).toBe(false);
    });

    it('reads both every 5 s while the page is visible', async () => {
      await open();
      expect(reads()).toBe(2);
      await settle(10500);
      expect(reads()).toBe(6);
    });

    it('explains what Become leader does, with the leader named', async () => {
      await open();
      expect(
        screen.getByText('This board starts a new partition with itself as leader.'),
      ).toBeTruthy();
      expect(screen.getByText(/the current leader \(router 0x2c00\) included/)).toBeTruthy();
    });
  });

  describe('On moving the slider', () => {
    it('shows the would-be weight, enables Save and disables Become leader', async () => {
      board.thread = { leader_weight_adjustment: 0, leader_weight: 65, leader_weight_base: 65 };
      await open();
      fireEvent.input(slider(), { target: { value: '8' } });
      expect(screen.getByLabelText(/^Weight adjustment:/).id).toBe('leader-weight');
      expect(document.querySelector('label[for=leader-weight]')?.textContent).toBe(
        'Weight adjustment: +8  (weight 73, not saved)',
      );
      expect(save().disabled).toBe(false);
      expect(become().disabled).toBe(true);
      expect(screen.getByText('Save the adjustment first.')).toBeTruthy();
    });
  });

  describe('On Save', () => {
    it('sends the adjustment once, shows the reply and "Saved."', async () => {
      board.thread = { leader_weight_adjustment: 0, leader_weight: 65, leader_weight_base: 65 };
      await open();
      fireEvent.input(slider(), { target: { value: '8' } });
      fireEvent.click(save());
      await settle();
      expect(bodies('/device/thread')).toEqual([{ leader_weight_adjustment: 8 }]);
      expect(within(screen.getByTestId('leader-own')).getByText('73')).toBeTruthy();
      expect(save().disabled).toBe(true);
      expect(screen.getByText('Saved.')).toBeTruthy();
    });

    it('a refusal shows the detail; the slider keeps the value and Save stays enabled', async () => {
      await open();
      fireEvent.input(slider(), { target: { value: '3' } });
      board.routes['/device/thread'] = (init) =>
        init?.method === 'PUT'
          ? json({ error: 'invalid_config', detail: 'must be between -16 and 16' }, 400)
          : json(board.thread);
      fireEvent.click(save());
      await settle();
      expect(screen.getByText('must be between -16 and 16')).toBeTruthy();
      expect(slider().value).toBe('3');
      expect(save().disabled).toBe(false);
    });
  });

  describe('On Become leader', () => {
    it('opens the dialog with both weights and the leader name; nothing is sent', async () => {
      await open();
      fireEvent.click(become());
      const d = dialog() as HTMLElement;
      expect(d).not.toBeNull();
      expect(d.textContent).toContain('(weight 73)');
      expect(d.textContent).toContain('router 0x2c00 (weight 65)');
      expect(d.textContent).toContain('router 0x2c00 becomes a normal router');
      expect(bodies('/device/thread')).toEqual([]);
    });

    it('Cancel and Escape close it without a request', async () => {
      await open();
      fireEvent.click(become());
      fireEvent.click(within(dialog() as HTMLElement).getByRole('button', { name: 'Cancel' }));
      expect(dialog()).toBeNull();
      fireEvent.click(become());
      fireEvent(dialog() as HTMLElement, new Event('cancel', { cancelable: true }));
      await settle();
      expect(dialog()).toBeNull();
      expect(bodies('/device/thread')).toEqual([]);
    });
  });

  describe('On confirming', () => {
    it('sends {become_leader: true}, shows the watch line and ends when the board leads', async () => {
      await open();
      fireEvent.click(become());
      fireEvent.click(
        within(dialog() as HTMLElement).getByRole('button', { name: 'Become leader' }),
      );
      await settle();
      expect(bodies('/device/thread')).toEqual([{ become_leader: true }]);
      expect(screen.getByText('Taking over: the mesh is reattaching ...')).toBeTruthy();
      expect(become().disabled).toBe(true);
      const before = reads();
      await settle(3000);
      expect(reads() - before).toBe(6);
      board.node = {
        ...board.node,
        state: 'leader',
        leaderData: { weighting: 73, leaderRouterId: 30 },
      };
      await settle(1000);
      expect(screen.getByText('This board is the leader now.')).toBeTruthy();
      expect(screen.getByText('This board is the leader.')).toBeTruthy();
      expect(screen.getByText('Role:').parentElement?.textContent).toContain('leader');
    });

    it('a refusal shows the detail and reads both again at once', async () => {
      await open();
      fireEvent.click(become());
      board.routes['/device/thread'] = (init) =>
        init?.method === 'PUT'
          ? json({ error: 'cannot_take_over', detail: 'weight not higher' }, 409)
          : json(board.thread);
      const before = reads();
      fireEvent.click(
        within(dialog() as HTMLElement).getByRole('button', { name: 'Become leader' }),
      );
      await settle();
      expect(screen.getByText('weight not higher')).toBeTruthy();
      // The state reads both again, and so does the page poller once the lock is free.
      expect(reads() - before).toBeGreaterThanOrEqual(2);
      expect(dialog()).toBeNull();
    });
  });

  describe('On leaving the page during the watch and coming back', () => {
    it('the watch line is still shown and the controls stay disabled', async () => {
      await open();
      fireEvent.click(become());
      fireEvent.click(
        within(dialog() as HTMLElement).getByRole('button', { name: 'Become leader' }),
      );
      await settle();
      act(() => cleanup());
      await settle(2000);
      await open();
      expect(screen.getByText('Taking over: the mesh is reattaching ...')).toBeTruthy();
      expect(become().disabled).toBe(true);
      expect(slider().disabled).toBe(true);
      await settle(31000);
    });
  });

  describe('On /node failing while /device/thread answers', () => {
    it('hides the comparison, says so, and the weight can still be saved', async () => {
      board.routes['/node'] = () => json({ ErrorMessage: 'x' }, 503);
      await open();
      expect(slider().value).toBe('8');
      expect(screen.queryByTestId('leader-own')).toBeNull();
      expect(become().disabled).toBe(true);
      expect(screen.getByText('Could not read the Thread state just now.')).toBeTruthy();
      fireEvent.input(slider(), { target: { value: '3' } });
      fireEvent.click(save());
      await settle();
      expect(bodies('/device/thread')).toEqual([{ leader_weight_adjustment: 3 }]);
      expect(slider().value).toBe('3');
    });
  });

  describe('On another operation running', () => {
    it('the slider, Save and Become leader are disabled', async () => {
      await open();
      act(() => {
        holdOperation('Firmware install');
      });
      expect(slider().disabled).toBe(true);
      expect(save().disabled).toBe(true);
      expect(become().disabled).toBe(true);
    });
  });
});
