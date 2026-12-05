import { Panel } from '../ui/panel';
import { hrefFor } from './nav';

/** A path under /ui/ that is no page. */
export function NotFoundPage() {
  return (
    <Panel title="No such page">
      <p>There is no page at this address.</p>
      <p>
        <a href={hrefFor('overview')}>Go to the Overview</a>
      </p>
    </Panel>
  );
}
