import { useEffect, useRef, useState } from 'preact/hooks';
import { captureDecode } from './capture_decode';
import { captureSession } from './capture_session';

/** What is read out about a capture, each when it becomes true. Its counts change all the time and are not. */
function news(): Record<string, string | false> {
  const { phase, end, analyzer, drops } = captureSession;
  const { counts, reopening } = captureDecode;
  const shown = phase.value === 'capturing' || phase.value === 'ended';
  const running = phase.value === 'capturing';
  const why = {
    finished: '',
    radio_fault: ' A radio fault ended it.',
    connection: ' The connection to the board broke.',
  };
  return {
    start: running && 'The capture has started.',
    end: phase.value === 'ended' && end.value !== null && `The capture has ended.${why[end.value]}`,
    stopped:
      shown &&
      analyzer.value === 'stopped' &&
      `The packet analyzer stopped.${running ? ' The capture is still running.' : ''}`,
    again: shown && analyzer.value !== 'stopped' && reopening.value && 'Decoding the frames again.',
    gone: shown && counts.value.gone > 0 && 'The oldest frames have started to leave this page.',
    dropped: shown && drops.value > 0 && 'Some frames were dropped, so the list has gaps.',
  };
}

/** The one place that reads out what happens to a capture. It is in the page before there is anything to say. */
export function Announcer() {
  const now = news();
  const before = useRef<Record<string, string | false>>({});
  const [text, setText] = useState('');
  const state = Object.keys(now)
    .filter((key) => now[key])
    .join();
  useEffect(() => {
    const fresh = Object.keys(now).filter((key) => now[key] && !before.current[key]);
    before.current = now;
    if (fresh.length > 0) setText(fresh.map((key) => now[key]).join(' '));
  }, [state]);
  return (
    <div class="visually-hidden" role="status" aria-live="polite" data-testid="capture-announcer">
      {text}
    </div>
  );
}
