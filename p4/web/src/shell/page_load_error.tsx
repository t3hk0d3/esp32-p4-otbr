import { Button } from '../ui/button';
import { Panel } from '../ui/panel';

/** Shown in place of a page whose code could not be fetched; the rest of the UI keeps working. */
export function PageLoadError({ reload = () => location.reload() }: { reload?: () => void }) {
  return (
    <Panel title="Page not loaded">
      <p>This page could not be loaded. The board may have new firmware, or it does not answer.</p>
      <p>
        <Button onClick={reload}>Reload</Button>
      </p>
    </Panel>
  );
}
