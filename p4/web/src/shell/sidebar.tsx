import type { DeviceStatus, DeviceZigbee } from '../api/types';
import { Icon, type IconName } from '../ui/icons';
import { Led } from '../ui/led';
import { itemForPath, NAV } from './nav';
import styles from './sidebar.module.css';
import { groupHealth, HEALTH_WORD } from './status_logic';

const ICONS: Record<string, IconName> = {
  overview: 'overview',
  board: 'board',
  'thread-network': 'network',
  topology: 'topology',
  routing: 'routing',
  'mesh-tools': 'tools',
  console: 'console',
  zigbee: 'zigbee',
  radios: 'radios',
  ethernet: 'ethernet',
  usbip: 'usbip',
  firmware: 'firmware',
  security: 'security',
  logs: 'logs',
  capture: 'capture',
  about: 'about',
};

type SidebarProps = {
  path: string;
  /** null while the board does not answer: the group lights then say unknown. */
  status: DeviceStatus | null;
  zigbee: DeviceZigbee | null;
  updateAvailable: boolean;
};

/** Every page, grouped as on the phone list; wide shows labels, tablet icons with the labels as tooltips. */
export function Sidebar({ path, status, zigbee, updateAvailable }: SidebarProps) {
  const current = itemForPath(path);
  return (
    <nav class={styles.sidebar} aria-label="Pages">
      {NAV.map((g) => {
        const health = groupHealth(g, status, zigbee);
        const off = health === 'off';
        const word = health ? HEALTH_WORD[health] : '';
        return (
          <div key={g.id} class={styles.group} data-group={g.id}>
            {g.label && (
              <h2 class={styles.head} title={health ? `${g.label} ${word}` : g.label}>
                {health && <Led health={health} />}
                <span class={styles.headLabel}>{g.label}</span>
                {health && (
                  <span class={health === 'ok' ? 'visually-hidden' : styles.word}> {word}</span>
                )}
              </h2>
            )}
            {off && <p class={styles.offLine}>{`No radio runs ${g.label}`}</p>}
            <ul class={styles.items}>
              {g.items.map((i) => (
                <li key={i.id}>
                  <a
                    href={i.route}
                    class={off ? `${styles.item} ${styles.dim}` : styles.item}
                    aria-current={current?.id === i.id ? 'page' : undefined}
                    data-state={off ? 'off' : undefined}
                    title={i.label}
                  >
                    <Icon name={ICONS[i.id] ?? 'about'} />
                    <span class={styles.label}>{i.label}</span>
                    {i.id === 'firmware' && updateAvailable && (
                      <span class={styles.dot} data-dot>
                        <span class="visually-hidden"> (update available)</span>
                      </span>
                    )}
                  </a>
                </li>
              ))}
            </ul>
          </div>
        );
      })}
    </nav>
  );
}
