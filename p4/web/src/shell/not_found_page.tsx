import { Panel } from '../ui/panel';

/** A path under /ui/ that is no page. */
export function NotFoundPage() {
  return (
    <Panel title="No such page">
      <p>There is no page at this address.</p>
      <p>
        <a href="/ui/">Go to the Overview</a>
      </p>
    </Panel>
  );
}
