import type { DeviceRouting, DeviceStatus } from '../../api/types';
import { Row } from '../../ui/row';
import { type Draft, methodHint, pdRows } from './logic';
import { PickCard } from './pick_card';
import styles from './routing_page.module.css';
import { edit } from './routing_state';

const CARDS = [
  {
    method: 'pd',
    name: 'DHCPv6 PD',
    text: 'Asks your router for a prefix over DHCPv6. The router then routes it here by itself. Right for most homes.',
  },
  {
    method: 'ripng',
    name: 'RIPng',
    text: 'Announces the prefixes below to routers on the backbone every 30 seconds. Nothing to set up on the board.',
  },
  {
    method: 'bgp',
    name: 'BGP',
    text: 'Announces the prefixes below to one or two BGP peers, for routers that already speak BGP.',
  },
  {
    method: 'off',
    name: 'Off',
    text: 'Nothing. Use this if you add a static route on your router yourself.',
  },
];

type MethodPanelProps = {
  state: DeviceRouting;
  draft: Draft;
  pd: DeviceStatus['pd'];
  error?: string;
  disabled: boolean;
};

/** The route method: four choices, what the stored one does now, and the prefix delegation client. */
export function MethodPanel({ state, draft, pd, error, disabled }: MethodPanelProps) {
  const rows = pdRows(pd);
  return (
    <>
      <div class={styles.picks}>
        {CARDS.map((c) => (
          <PickCard
            key={c.method}
            name={c.name}
            text={c.text}
            pressed={draft.method === c.method}
            inUse={state.method === c.method}
            disabled={disabled}
            onPick={() => edit((d) => ({ ...d, method: c.method }), 'method')}
          />
        ))}
      </div>
      <p class={styles.text} role="status">
        {methodHint(state, pd)}
      </p>
      {error && (
        <p class={styles.error} role="alert">
          {error}
        </p>
      )}
      <div class={styles.facts}>
        <Row label="Client" value={rows.client} />
        <Row label="Delegated prefix" value={rows.prefix} />
      </div>
    </>
  );
}
