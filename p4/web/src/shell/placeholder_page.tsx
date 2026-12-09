import { Panel } from '../ui/panel';
import type { NavItem } from './nav';

/** A page of NAV that is not rebuilt yet: its old page still does the job. */
export function PlaceholderPage({ item }: { item: NavItem }) {
  return (
    <Panel title={item.label}>
      <p>This page is not rebuilt yet.</p>
      {item.oldPage && (
        <p>
          <a href={`/${item.oldPage}`}>{`Open the old ${item.label} page`}</a>
        </p>
      )}
    </Panel>
  );
}
