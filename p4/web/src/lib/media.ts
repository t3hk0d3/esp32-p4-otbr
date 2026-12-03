import { useEffect, useState } from 'preact/hooks';

/** Phone below 700 px (the tablet and wide layouts switch in CSS at 700 and 1100 px). */
export const PHONE_QUERY = '(max-width: 699.98px)';
export const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)';

/** Whether a media query matches, following its changes; false where matchMedia is missing or throws. */
export function useMedia(query: string): boolean {
  const [list] = useState(() => {
    try {
      return typeof window.matchMedia === 'function' ? window.matchMedia(query) : null;
    } catch {
      return null;
    }
  });
  const [matches, setMatches] = useState(() => list?.matches ?? false);
  useEffect(() => {
    if (!list) return;
    const onChange = () => setMatches(list.matches);
    list.addEventListener('change', onChange);
    return () => list.removeEventListener('change', onChange);
  }, [list]);
  return matches;
}
