import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { DeviceNetwork } from '../../../src/api/types';
import { changes, type Draft, reviewWarnings, trelOnly } from '../../../src/pages/ethernet/logic';
import {
  addNetwork,
  backToEditing,
  blocked,
  discard,
  edit,
  eth,
  fillDraftOnce,
  openReview,
  removeNetwork,
  resetEthernet,
  setAck,
  setBackbone,
  toggleEditing,
  toggleRole,
} from '../../../src/pages/ethernet/network_state';
import { network } from '../../../src/state/board';
import { holdOperation } from '../../../src/state/operation';
import { BB_ROLES, MGMT_ROLES, NET_ISSUE83, NET_SPLIT_TRIAL, NETWORK } from './fixtures';

beforeEach(() => {
  network.value = null;
  resetEthernet();
});
afterEach(() => {
  network.value = null;
});

const STATIC: DeviceNetwork = {
  ...NETWORK,
  active: {
    vlans: [
      {
        vlan: 0,
        ipv4: { dhcp: false, addr: '10.0.0.2', mask: '255.255.255.0' },
        roles: NETWORK.active?.vlans[0]?.roles ?? [],
      },
    ],
  },
};

const draftVlans = () => eth.draft.value?.vlans ?? [];
const keyAt = (i: number) => draftVlans()[i]?.key ?? -1;

/** A running single network with a second one added by the page. */
function withSecond(): number {
  fillDraftOnce(NETWORK);
  addNetwork();
  return keyAt(1);
}

describe('network_state', () => {
  describe('fillDraftOnce', () => {
    describe('on the first network answer', () => {
      it('fills the draft from trial ?? active', () => {
        fillDraftOnce(NET_SPLIT_TRIAL);
        expect(draftVlans().map((n) => n.vlan)).toEqual(['10', '20']);
        expect(draftVlans()[1]?.cidr).toBe('192.168.20.2/24');
        expect(eth.cur.value).toEqual(eth.draft.value);
      });
      it('follows the store', () => {
        network.value = NETWORK;
        expect(draftVlans()).toHaveLength(1);
      });
    });

    describe('on a later answer', () => {
      it('updates the running config, never the draft', () => {
        fillDraftOnce(NETWORK);
        edit((d) => {
          const n = d.vlans[0];
          if (n) {
            n.dhcp = false;
            n.cidr = '10.0.0.9/24';
          }
        });
        fillDraftOnce(STATIC);
        expect(draftVlans()[0]?.cidr).toBe('10.0.0.9/24');
        expect(eth.cur.value?.vlans[0]?.cidr).toBe('10.0.0.2/24');
      });
    });

    describe('on a changed running config that says what the draft says (an applied trial)', () => {
      it("takes the running config's keys and closes the editors", () => {
        withSecond();
        edit((d) => {
          const n = d.vlans[1];
          if (n) n.vlan = '20';
        });
        setBackbone(keyAt(1));
        expect(keyAt(1)).toBeGreaterThan(100);
        fillDraftOnce(NET_ISSUE83);
        expect(eth.draft.value).toEqual(eth.cur.value);
        expect(keyAt(1)).toBe(2);
        expect(eth.editing.value).toEqual({});
      });
    });

    describe('on a changed running config that differs from the draft', () => {
      it('keeps the draft and its keys', () => {
        const key = withSecond();
        fillDraftOnce(STATIC);
        expect(keyAt(1)).toBe(key);
        expect(eth.editing.value).toEqual({ [key]: true });
      });
    });

    describe('on a trial undone: the old running config back, the draft still the trial', () => {
      /** The page's trial, as the board lists it: Admin's network (VLAN 20) first. */
      const TRIAL: DeviceNetwork = {
        ...NETWORK,
        mode: 'split',
        trial: {
          vlans: [
            { vlan: 20, ipv4: { dhcp: true }, roles: MGMT_ROLES },
            { vlan: 0, ipv4: { dhcp: true }, roles: BB_ROLES },
          ],
          trel: true,
          remaining_s: 200,
        },
      };
      /** The page sends the trial, the board runs it, then goes back to one untagged network. */
      function undone(): { cur: Draft; d: Draft } {
        fillDraftOnce(NETWORK);
        addNetwork();
        const added = keyAt(1);
        edit((d) => {
          const n = d.vlans[1];
          if (n) n.vlan = '20';
        });
        for (const role of MGMT_ROLES) {
          if (!BB_ROLES.includes(role)) toggleRole(keyAt(0), role);
          toggleRole(added, role);
        }
        fillDraftOnce(TRIAL);
        expect(eth.draft.value).toEqual(eth.cur.value); // the trial's keys: VLAN 20 is key 1
        fillDraftOnce(NETWORK);
        return { cur: eth.cur.value as Draft, d: eth.draft.value as Draft };
      }
      it("the untagged network takes the running network's key", () => {
        const { cur, d } = undone();
        expect(d.vlans.find((n) => !n.tagged)?.key).toBe(cur.vlans[0]?.key);
      });
      it('VLAN 20 gets a key no running network has', () => {
        const { cur, d } = undone();
        const key = d.vlans.find((n) => n.tagged)?.key;
        expect(cur.vlans.map((c) => c.key)).not.toContain(key);
      });
      it('keeps the trial in the draft', () => {
        const { d } = undone();
        expect(d.vlans.map((n) => [n.tagged, n.vlan, n.roles])).toEqual([
          [true, '20', MGMT_ROLES],
          [false, '', BB_ROLES],
        ]);
      });
      it('the review shows Admin, USB/IP and Zigbee moving from Untagged to VLAN 20', () => {
        const { cur, d } = undone();
        const rows = changes(cur, d);
        for (const what of ['Admin', 'USB/IP', 'Zigbee'])
          expect(rows).toContainEqual({ what, from: 'Untagged', to: 'VLAN 20' });
      });
      it('the review has no row for the untagged IPv4 or the Thread roles that stay', () => {
        const { cur, d } = undone();
        const what = changes(cur, d).map((r) => r.what);
        expect(what).not.toContain('Untagged IPv4');
        expect(what).not.toContain('Thread management');
        expect(what).not.toContain('Thread backbone');
      });
      it('warns of no backbone move', () => {
        const { cur, d } = undone();
        expect(reviewWarnings(cur, d, false, null)).toEqual([]);
      });
    });

    describe('on a changed running config while the draft has other edits', () => {
      /** NET_ISSUE83 listed the other way round, TREL off. */
      const REORDERED: DeviceNetwork = {
        ...NET_ISSUE83,
        active: {
          vlans: [...(NET_ISSUE83.active?.vlans ?? [])].reverse(),
          trel: false,
        },
      };
      function edited(): void {
        fillDraftOnce(NET_ISSUE83);
        edit((d) => {
          const n = d.vlans[1];
          if (n) {
            n.dhcp = false;
            n.cidr = '192.168.20.5/24';
          }
        });
        toggleEditing(2);
        fillDraftOnce(REORDERED);
      }
      it('each network takes the key of the running network with its tag', () => {
        edited();
        expect(draftVlans().map((n) => [n.vlan, n.key])).toEqual([
          ['', 2],
          ['20', 1],
        ]);
      });
      it('keeps the edits', () => {
        edited();
        expect(draftVlans()[1]?.cidr).toBe('192.168.20.5/24');
        expect(eth.draft.value?.trel).toBe(true);
      });
      it('the open editor follows its network', () => {
        edited();
        expect(eth.editing.value).toEqual({ 1: true });
      });
    });

    describe('on an answer showing a changed running config while reviewing', () => {
      it('closes the review and clears the tick', () => {
        fillDraftOnce(NETWORK);
        addNetwork();
        openReview();
        setAck(true);
        expect(eth.review.value).toBe(true);
        fillDraftOnce(STATIC);
        expect(eth.review.value).toBe(false);
        expect(eth.ack.value).toBe(false);
      });
      it('keeps the review when the running config did not change', () => {
        fillDraftOnce(NETWORK);
        addNetwork();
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
        openReview();
        setAck(true);
        edit((d) => {
          d.trel = false;
        });
        expect([eth.review.value, eth.ack.value]).toEqual([false, false]);
      });
      it('takes a returned draft in place of the edited one', () => {
        fillDraftOnce(NETWORK);
        edit((d) => ({ ...d, trel: false }));
        expect(eth.draft.value?.trel).toBe(false);
      });
    });
    describe('while an operation runs or a TREL PUT is in flight', () => {
      it('is ignored', () => {
        fillDraftOnce(NETWORK);
        const hold = holdOperation('x');
        addNetwork();
        hold?.release();
        eth.trelSending.value = true;
        addNetwork();
        expect(draftVlans()).toHaveLength(1);
      });
    });
  });

  describe('addNetwork', () => {
    describe('with one network', () => {
      it('adds a tagged network without roles and opens its editor', () => {
        const key = withSecond();
        expect(draftVlans()[1]).toMatchObject({ tagged: true, vlan: '', roles: [] });
        expect(eth.editing.value).toEqual({ [key]: true });
      });
    });
    describe('with two networks', () => {
      it('changes nothing', () => {
        fillDraftOnce(NET_ISSUE83);
        addNetwork();
        expect(draftVlans()).toHaveLength(2);
        expect(eth.editing.value).toEqual({});
      });
    });
  });

  describe('removeNetwork', () => {
    describe('the second of two networks', () => {
      it('leaves one network with every role and closes its editor', () => {
        const key = withSecond();
        removeNetwork(key);
        expect(draftVlans()).toHaveLength(1);
        expect(draftVlans()[0]?.roles).toHaveLength(6);
        expect(eth.editing.value).toEqual({});
      });
    });
  });

  describe('toggleEditing', () => {
    describe('on a closed editor', () => {
      it('opens it and closes the review', () => {
        fillDraftOnce(NETWORK);
        openReview();
        toggleEditing(keyAt(0));
        expect(eth.editing.value).toEqual({ [keyAt(0)]: true });
        expect(eth.review.value).toBe(false);
      });
    });
    describe('on an open editor', () => {
      it('closes it', () => {
        fillDraftOnce(NETWORK);
        toggleEditing(keyAt(0));
        toggleEditing(keyAt(0));
        expect(eth.editing.value).toEqual({ [keyAt(0)]: false });
      });
    });
  });

  describe('toggleRole', () => {
    describe('on two networks', () => {
      it('flips the role on that network', () => {
        const key = withSecond();
        toggleRole(key, 'zigbee');
        expect(draftVlans()[1]?.roles).toEqual(['zigbee']);
        toggleRole(key, 'zigbee');
        expect(draftVlans()[1]?.roles).toEqual([]);
      });
    });
  });

  describe('setBackbone', () => {
    describe('on the other network', () => {
      it('moves the Thread backbone there', () => {
        const key = withSecond();
        setBackbone(key);
        expect(draftVlans()[1]?.roles).toEqual(['thread-backbone']);
        expect(draftVlans()[0]?.roles).not.toContain('thread-backbone');
      });
    });
  });

  describe('discard', () => {
    it('goes back to the running config and closes every editor and the review', () => {
      withSecond();
      openReview();
      discard();
      expect(eth.draft.value).toEqual(eth.cur.value);
      expect([eth.editing.value, eth.review.value]).toEqual([{}, false]);
    });
  });

  describe('openReview and backToEditing', () => {
    it('the review closes every editor; back leaves the review', () => {
      withSecond();
      openReview();
      expect(eth.editing.value).toEqual({});
      expect(eth.review.value).toBe(true);
      backToEditing();
      expect(eth.review.value).toBe(false);
    });
  });

  describe('a change of IPv6 alone', () => {
    it('is one reviewed change, which is not sent at once as a TREL switch is', () => {
      fillDraftOnce(NET_ISSUE83);
      edit((d) => {
        const n = d.vlans[0];
        if (n) n.ipv6 = 'off';
        return d;
      });
      const [cur, next] = [eth.cur.value as Draft, eth.draft.value as Draft];
      expect(changes(cur, next).map((r) => r.what)).toEqual(['Untagged IPv6']);
      expect(trelOnly(cur, next)).toBe(false);
      openReview();
      expect(eth.review.value).toBe(true);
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
