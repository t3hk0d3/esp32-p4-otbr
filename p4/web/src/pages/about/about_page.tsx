import { useEffect, useState } from 'preact/hooks';
import { request } from '../../api/client';
import type { DeviceNames, GetProperties } from '../../api/types';
import { errorMessage } from '../../lib/errors';
import { status } from '../../state/board';
import { Button } from '../../ui/button';
import { MessageLine } from '../../ui/message_line';
import { Panel } from '../../ui/panel';
import { Row } from '../../ui/row';
import styles from './about_page.module.css';
import { aboutRows, LICENCES, LOADED_LICENCES } from './logic';

const REPO = 'https://github.com/t3hk0d3/esp32-p4-otbr';
const RESOURCES = [
  { label: 'Source code and releases', text: 'github.com/t3hk0d3/esp32-p4-otbr', href: REPO },
  { label: 'Documentation', text: 'docs/README.md', href: `${REPO}/blob/master/docs/README.md` },
  {
    label: 'Home Assistant setup',
    text: 'docs/home-assistant.md',
    href: `${REPO}/blob/master/docs/home-assistant.md`,
  },
  {
    label: 'Troubleshooting',
    text: 'docs/troubleshooting.md',
    href: `${REPO}/blob/master/docs/troubleshooting.md`,
  },
  {
    label: 'esp-thread-br (upstream)',
    text: 'github.com/espressif/esp-thread-br',
    href: 'https://github.com/espressif/esp-thread-br',
  },
  { label: 'OpenThread', text: 'openthread.io', href: 'https://openthread.io' },
];
/** Fetched on demand: not part of the first screen. */
const LICENCE_TEXTS = '/ui/licenses.txt';

/**
 * About: the firmware's versions, links, and the licences of the bundled components. Reads the Thread GUI's
 * properties once (dashes while Thread is not running) and the names once; status comes from the store.
 */
export function AboutPage() {
  const [props, setProps] = useState<GetProperties | null>(null);
  const [names, setNames] = useState<DeviceNames | null>(null);
  const [texts, setTexts] = useState<string | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    void (async () => {
      const p = await request<GetProperties>('GET', '/get_properties');
      if (p.ok) setProps(p.data);
      const n = await request<DeviceNames>('GET', '/device/names');
      if (n.ok) setNames(n.data);
    })();
  }, []);

  const showTexts = async () => {
    const r = await request<string>('GET', LICENCE_TEXTS, { as: 'text' });
    if (r.ok) {
      setTexts(r.data);
      setError('');
    } else setError(errorMessage(r));
  };

  return (
    <div class={styles.page}>
      <h1 class={styles.title}>About</h1>
      <p class={styles.lead}>
        Thread Border Router, built on Espressif's esp-thread-br, ESP-IDF and OpenThread.
      </p>
      <h2 class={styles.sectionTitle}>Firmware information</h2>
      <div class={styles.grid}>
        {aboutRows(props, status.value, names).map((g) => (
          <Panel key={g.group} title={g.group}>
            {g.rows.map((r) => (
              <Row key={r.label} label={r.label} value={r.value} />
            ))}
          </Panel>
        ))}
      </div>
      <Panel title="Resources">
        <ul class={styles.links}>
          {RESOURCES.map((r) => (
            <li key={r.href}>
              <span class={styles.muted}>{r.label}</span>{' '}
              <a href={r.href} target="_blank" rel="noopener">
                {r.text}
              </a>
            </li>
          ))}
        </ul>
      </Panel>
      <Panel title="Licences">
        <p class={styles.text}>
          Free software under the GNU AGPL v3 or later. This web interface bundles:
        </p>
        {LICENCES.map((l) => (
          <Row key={l.name} label={l.name} value={l.licence} />
        ))}
        <p class={styles.text}>
          Packet capture can load this from cdn.jsdelivr.net. It is not part of the firmware:
        </p>
        {LOADED_LICENCES.map((l) => (
          <Row key={l.name} label={l.name} value={l.licence} />
        ))}
        {texts === null ? (
          <Button onClick={() => void showTexts()}>Show licence texts</Button>
        ) : (
          <pre class={styles.texts} data-testid="licence-texts">
            {texts}
          </pre>
        )}
        <MessageLine text={error} tone="error" />
      </Panel>
    </div>
  );
}
