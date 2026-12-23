import { ROLES } from '../../lib/network_roles';
import { ROLE_WORDS } from '../../lib/words';
import { matrixLabel, networkTitle } from './logic';
import { eth, setBackbone, toggleRole } from './network_state';
import styles from './role_matrix.module.css';

/**
 * What each network carries: the roles are rows, the networks columns. The Thread backbone is a radio (one network
 * only), the other roles checkboxes. Shown with two networks; one network carries everything.
 */
export function RoleMatrix({ disabled }: { disabled: boolean }) {
  const d = eth.draft.value;
  const cur = eth.cur.value;
  if (!d || d.vlans.length < 2) return null;
  const titles = d.vlans.map((n) => networkTitle(n, cur));
  return (
    <section class={styles.matrix} aria-labelledby="role-matrix-title">
      <h3 id="role-matrix-title" class={styles.title}>
        What each network carries
      </h3>
      <div class={styles.scroll}>
        <table class={styles.table}>
          <thead>
            <tr>
              <td />
              {d.vlans.map((n, i) => (
                <th key={n.key} scope="col">
                  {titles[i]}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {ROLES.map((role) => (
              <tr key={role}>
                <th scope="row">
                  {ROLE_WORDS[role].name}
                  <span class={styles.sub}>{ROLE_WORDS[role].hint}</span>
                </th>
                {d.vlans.map((n, i) => {
                  const backbone = role === 'thread-backbone';
                  return (
                    <td key={n.key}>
                      <input
                        type={backbone ? 'radio' : 'checkbox'}
                        name={backbone ? 'thread-backbone' : undefined}
                        aria-label={matrixLabel(role, titles[i] ?? '')}
                        checked={n.roles.includes(role)}
                        disabled={disabled}
                        onChange={() => (backbone ? setBackbone(n.key) : toggleRole(n.key, role))}
                      />
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
