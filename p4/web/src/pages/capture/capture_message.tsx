import { MessageLine } from '../../ui/message_line';
import { captureSession } from './capture_session';

/** What became of the last press on Start or Stop, right below that button. */
export function CaptureMessage() {
  const line = captureSession.line.value;
  return (
    <div data-testid="capture-message">
      <MessageLine text={line?.text ?? ''} tone={line?.error ? 'error' : 'plain'} />
    </div>
  );
}
