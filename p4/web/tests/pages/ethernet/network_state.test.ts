import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  blocked,
  edit,
  eth,
  fillDraftOnce,
  openReview,
  resetEthernet,
  setAck,
} from '../../../src/pages/ethernet/network_state';
import { network } from '../../../src/state/board';
import { holdOperation } from '../../../src/state/operation';
import { NET_SPLIT_TRIAL, NETWORK } from './fixtures';

beforeEach(() => {
  network.value = null;
  resetEthernet();
});
afterEach(() => {
  network.value = null;
});

const STATIC = {
  ...NETWORK,
  active: {
    mode: 'single',
    single: { vlan: 0, ipv4: { dhcp: false, addr: '10.0.0.2', mask: '255.255.255.0' } },
  },
};

describe('network_state', () => {
  describe('fillDraftOnce', () => {
    describe('on the first network answer', () => {
      it('fills the draft from trial ?? active', () => {
        fillDraftOnce(NET_SPLIT_TRIAL);
        expect(eth.draft.value?.mode).toBe('split');
        expect(eth.draft.value?.thread_bb.cidr).toBe('192.168.20.2/24');
        expect(eth.cur.value).toEqual(eth.draft.value);
      });
      it('follows the store', () => {
        network.value = NETWORK;
        expect(eth.draft.value?.mode).toBe('single');
      });
    });

    describe('on a later answer', () => {
      it('updates the running config, never the draft', () => {
        fillDraftOnce(NETWORK);
        edit((d) => {
          d.single.dhcp = false;
          d.single.cidr = '10.0.0.9/24';
        });
        fillDraftOnce(STATIC);
        expect(eth.draft.value?.single.cidr).toBe('10.0.0.9/24');
        expect(eth.cur.value?.single.cidr).toBe('10.0.0.2/24');
      });
    });

    describe('on an answer showing a changed running config while reviewing', () => {
      it('closes the review and clears the tick', () => {
        fillDraftOnce(NETWORK);
        edit((d) => {
          d.mode = 'split';
        });
        openReview();
        setAck(true);
        expect(eth.review.value).toBe(true);
        fillDraftOnce(STATIC);
        expect(eth.review.value).toBe(false);
        expect(eth.ack.value).toBe(false);
      });
      it('keeps the review when the running config did not change', () => {
        fillDraftOnce(NETWORK);
        edit((d) => {
          d.mode = 'split';
        });
        openReview();
        fillDraftOnce({ ...NETWORK, interfaces: [] });
        expect(eth.review.value).toBe(true);
      });
    });
  });

  describe('edit', () => {
    describe('on any draft edit', () => {
      it('closes the review and clears the tick', () => {
        fillDraftOnce(NETWORK);
        edit((d) => {
          d.mode = 'split';
        });
        openReview();
        setAck(true);
        edit((d) => {
          d.mgmt.vlan = '11';
        });
        expect([eth.review.value, eth.ack.value]).toEqual([false, false]);
      });
    });
    describe('while an operation runs or a TREL PUT is in flight', () => {
      it('is ignored', () => {
        fillDraftOnce(NETWORK);
        const hold = holdOperation('x');
        edit((d) => {
          d.mode = 'split';
        });
        hold?.release();
        eth.trelSending.value = true;
        edit((d) => {
          d.mode = 'split';
        });
        expect(eth.draft.value?.mode).toBe('single');
      });
    });
  });

  describe('blocked', () => {
    it('is true while an operation runs or network.trial is set', () => {
      expect(blocked.value).toBe(false);
      const hold = holdOperation('x');
      expect(blocked.value).toBe(true);
      hold?.release();
      network.value = NET_SPLIT_TRIAL;
      expect(blocked.value).toBe(true);
      network.value = NETWORK;
      expect(blocked.value).toBe(false);
    });
  });
});
