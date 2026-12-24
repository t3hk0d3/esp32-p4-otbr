import { useEffect, useRef, useState } from 'preact/hooks';
import { createToken, getAuth } from '../api/auth';
import { outcomeUnknown, request } from '../api/client';
import type { DeviceNames } from '../api/types';
import { errorMessage } from '../lib/errors';
import { haView, zhaAddress } from '../lib/ha_addresses';
import { networkForRole, threadMgmtCarrier, withRole } from '../lib/network_roles';
import {
  nameProblem,
  type PairingResult,
  PURPOSES,
  pairingResult,
  TOKENS_MAX,
  type TokenPurpose,
  tokenPurpose,
} from '../lib/pairing';
import { hrefFor } from '../shell/nav';
import { network, status } from '../state/board';
import { locked } from '../state/lock';
import { Button } from './button';
import { CopyField } from './copy_field';
import { Field } from './field';
import { MessageLine } from './message_line';
import { Modal } from './modal';
import styles from './token_dialog.module.css';

const NO_ADDRESS = 'No address to give yet.';
const CHOOSE = 'Choose what the token is for.';
/** The token may be on the board, and nobody has its text. */
const LOST =
  'The connection was lost, so the token may have been created. If the Security page lists it, delete it there and create a new one.';

/** The token was on screen when the login ended. */
const hiddenByLogin = (name: string) =>
  `The token "${name}" is on the board, but its text is not shown again. If you did not copy it, delete the token on the Security page and create a new one.`;

type Address = { url: string | null; note: string };

/** Where Home Assistant reaches the board, by the networks' roles; `note` says why there is no address. */
function addressFor(purpose: TokenPurpose, names: DeviceNames | null): Address {
  const net = network.value;
  if (purpose === 'zha') {
    const zha = zhaAddress(net, location.host);
    return { url: zha.path, note: zha.note ?? NO_ADDRESS };
  }
  const ha = haView({ status: status.value, network: net, names });
  // The host name would stand in, but the board refuses Thread changes on every network.
  if (threadMgmtCarrier(net).wording === 'none') return { url: null, note: ha.note ?? NO_ADDRESS };
  return { url: ha.url, note: NO_ADDRESS };
}

/** The tag of the network whose address addressFor() gives; undefined while the networks are not known. */
function networkOf(purpose: TokenPurpose): number | undefined {
  const net = network.value;
  if (purpose === 'zha') return networkForRole(net, 'zigbee', location.host)?.vlan;
  return threadMgmtCarrier(net).iface?.vlan;
}

/** Whether the network still carries what the purpose needs. */
function stillCarries(purpose: TokenPurpose, vlan: number | undefined): boolean {
  const carriers = withRole(network.value, purpose === 'zha' ? 'zigbee' : 'thread-mgmt');
  return carriers.some((i) => i.vlan === vlan);
}

type TokenDialogProps = {
  open: boolean;
  /** Chosen when the dialog opens, if the board has an address for it. */
  purpose?: TokenPurpose;
  onClose: () => void;
};

/**
 * Creates an API token and shows it once, for Home Assistant as the address with the token in it. The secret is only
 * in the state of the open dialog: it is gone when the dialog closes, the page changes or a login is needed. So a page
 * renders it at its top level, never in a part that goes away with the board's data or the layout.
 */
export function TokenDialog({ open, purpose, onClose }: TokenDialogProps) {
  return open ? <OpenDialog purpose={purpose ?? 'thread'} onClose={onClose} /> : null;
}

function OpenDialog({ purpose, onClose }: { purpose: TokenPurpose; onClose: () => void }) {
  const [chosen, setChosen] = useState(purpose);
  /** The name as edited; null while it follows the purpose. */
  const [edited, setEdited] = useState<string | null>(null);
  const [names, setNames] = useState<DeviceNames | null>(null);
  const [full, setFull] = useState(false);
  const [busy, setBusy] = useState(false);
  const [nameError, setNameError] = useState('');
  const [error, setError] = useState('');
  const [result, setResult] = useState<PairingResult | null>(null);
  /** The name of the token in `result`. */
  const created = useRef('');
  const creating = useRef(false);
  const body = useRef<HTMLDivElement>(null);
  const nameInput = useRef<HTMLInputElement>(null);
  /** The last addresses given: each stands in while its network has none for a moment (a restart of the network). */
  const kept = useRef<Partial<Record<TokenPurpose, { url: string; vlan: number | undefined }>>>({});
  const isLocked = locked.value;

  const isHa = (id: TokenPurpose) => id === 'thread' || id === 'zha';
  const addressOf = (id: TokenPurpose): Address => {
    const now = addressFor(id, names);
    const last = kept.current[id];
    if (now.url !== null) kept.current[id] = { url: now.url, vlan: networkOf(id) };
    else if (last && stillCarries(id, last.vlan)) return { ...now, url: last.url };
    return now;
  };
  const available = (id: TokenPurpose) => !isHa(id) || addressOf(id).url !== null;
  const name = edited ?? tokenPurpose(chosen).name;

  useEffect(() => {
    // Runs after the Modal's own effect has opened it.
    body.current?.querySelector<HTMLInputElement>('input:checked')?.focus();
    void getAuth().then((r) => {
      if (r.ok && (r.data?.tokens?.length ?? 0) >= TOKENS_MAX) setFull(true);
    });
    // The host name stands in for an address that is not known.
    if (addressFor('thread', null).url === null)
      void request<DeviceNames>('GET', '/device/names').then((r) => {
        if (r.ok && r.data) setNames(r.data);
      });
  }, []);

  useEffect(() => {
    if (result) body.current?.querySelector('button')?.focus();
  }, [result]);

  useEffect(() => {
    if (!isLocked || !result) return;
    setResult(null);
    setError(hiddenByLogin(created.current));
  }, [isLocked]);

  const close = () => {
    // The answer brings the only copy of the secret.
    if (!creating.current) onClose();
  };

  const create = async () => {
    if (creating.current) return;
    setError('');
    setNameError('');
    if (!available(chosen)) {
      setError(CHOOSE);
      return;
    }
    const problem = nameProblem(name);
    if (problem) {
      setNameError(problem);
      nameInput.current?.focus();
      return;
    }
    const address = isHa(chosen) ? addressOf(chosen).url : null;
    creating.current = true;
    setBusy(true);
    const r = await createToken(name.trim(), tokenPurpose(chosen).scope);
    creating.current = false;
    setBusy(false);
    if (!r.ok) {
      if (r.error === 'too_many_tokens') setFull(true);
      else setError(outcomeUnknown(r) ? LOST : errorMessage(r));
    } else if (typeof r.data?.token === 'string' && !locked.peek()) {
      created.current = name.trim();
      setResult(pairingResult(chosen, r.data.token, address));
    } else setError(LOST);
  };

  if (result && !isLocked)
    return (
      <Modal
        open
        title={result.title}
        // Only Done closes it: Escape or Android's Back by accident would lose the token.
        onClose={() => {}}
        footer={
          <Button variant="primary" onClick={close}>
            Done
          </Button>
        }
      >
        <div ref={body}>
          <CopyField label={result.label} value={result.value} />
          <p class={styles.warn} role="alert">
            Copy it now. It is not shown again.
          </p>
          <p class={styles.hint}>{result.steps}</p>
          {result.guides?.map((g) => (
            <section key={g.title}>
              <h3 class={styles.guide}>{g.title}</h3>
              {g.warning && <p class={styles.warn}>{g.warning}</p>}
              <ol class={styles.steps}>
                {g.steps.map((step) => (
                  <li key={step}>{step}</li>
                ))}
              </ol>
              {g.caution && <p class={styles.warn}>{g.caution}</p>}
            </section>
          ))}
        </div>
      </Modal>
    );

  if (full)
    return (
      <Modal open title="New token" onClose={close} footer={<Button onClick={close}>Close</Button>}>
        <p class={styles.warn} role="alert">
          {`There are ${TOKENS_MAX} tokens already, the most this board keeps. Delete one first: `}
          <a href={hrefFor('security')} onClick={close}>
            Security
          </a>
        </p>
      </Modal>
    );

  return (
    <Modal
      open
      title="New token"
      onClose={close}
      footer={
        <>
          <Button onClick={close}>Cancel</Button>
          <Button variant="primary" aria-disabled={busy} onClick={create}>
            {busy ? 'Creating…' : 'Create token'}
          </Button>
        </>
      }
    >
      <div ref={body}>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void create();
          }}
        >
          <fieldset class={styles.purposes}>
            <legend>What is it for?</legend>
            {PURPOSES.map((p) => {
              const can = available(p.id);
              return (
                <label key={p.id} class={styles.purpose}>
                  <input
                    type="radio"
                    name="token-purpose"
                    checked={can && p.id === chosen}
                    disabled={!can}
                    onChange={() => setChosen(p.id)}
                  />
                  <span>
                    {p.label}{' '}
                    <span class={styles.about}>{can ? p.hint : addressOf(p.id).note}</span>
                  </span>
                </label>
              );
            })}
          </fieldset>
          <Field label="Name" error={nameError || undefined}>
            <input
              ref={nameInput}
              type="text"
              autocomplete="off"
              value={name}
              onInput={(e) => setEdited(e.currentTarget.value)}
            />
          </Field>
        </form>
        <MessageLine text={error} tone="error" />
      </div>
    </Modal>
  );
}
