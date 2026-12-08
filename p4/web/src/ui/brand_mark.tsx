// The project icon, drawn inline for the top bar: a file of its own would be one more request on the first screen.
// The shapes and colours are those of docs/images/icon.svg (the source of the favicons, see tools/icons.py), which
// are the icon's own and not theme tokens; tests/ui/brand_mark.test.tsx holds the two drawings together.

const CLIP_ID = 'brand-mark-tile';

/** A decorative mark: the link around it carries the name. */
export function BrandMark({ size = 20 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" aria-hidden="true" focusable="false">
      <clipPath id={CLIP_ID}>
        <rect width="64" height="64" rx="14" />
      </clipPath>
      <g clip-path={`url(#${CLIP_ID})`}>
        <rect width="36" height="36" fill="#1f78c8" />
        <rect y="32" width="36" height="32" fill="#d63c46" />
        <rect x="32" width="32" height="64" fill="#0e3b43" />
        <path
          d="M32 8 A24 24 0 0 0 32 56"
          fill="none"
          stroke="#ffffff"
          stroke-width="7"
          opacity="0.7"
        />
        <path d="M32 32 H64" stroke="#d39a52" stroke-width="8" />
        <circle cx="32" cy="32" r="11" fill="#e9e4d4" />
      </g>
    </svg>
  );
}
