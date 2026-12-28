import { Button } from '../../ui/button';
import { Modal } from '../../ui/modal';
import { captureDecode } from './capture_decode';
import { captureSession, savePcap } from './capture_session';
import { useLeaveGuard } from './leave_guard';
import { frames } from './texts';

/** Holds the page while a capture runs or has frames that are not saved, and asks before they are lost. */
export function LeaveDialog() {
  const { held } = captureDecode.counts.value;
  const phase = captureSession.phase.value;
  const runs = phase === 'starting' || phase === 'capturing';
  const unsaved = phase === 'ended' && captureSession.unsaved.value && held > 0;
  const guard = useLeaveGuard(runs || unsaved);
  const lost = held > 0 ? ` and discards its ${frames(held)}` : '';
  return (
    <Modal
      open={guard.asking}
      title={runs ? 'Stop the capture?' : 'Leave without saving?'}
      onClose={guard.stay}
      footer={
        <>
          <Button onClick={guard.stay}>Stay</Button>
          {held > 0 && (
            <Button
              onClick={() => {
                savePcap();
                guard.stay();
              }}
            >
              Save .pcap
            </Button>
          )}
          <Button variant="primary" onClick={guard.leaveAndDiscard}>
            Leave and discard
          </Button>
        </>
      }
    >
      <p>
        {runs
          ? `Leaving this page stops the capture${lost}.`
          : `The ${frames(held)} on this page ${held === 1 ? 'is' : 'are'} not saved.`}
      </p>
    </Modal>
  );
}
