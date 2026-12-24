import { useId } from 'react';

/**
 * Working FrameForge mark: two F letterforms built from timeline clip bars that share one top
 * "clip", set inside a film frame. Final brand assets are produced in Phase 8 (brand/).
 */
export function LogoMark({ size = 24, title = 'FrameForge' }: { size?: number; title?: string }) {
  const id = useId();
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" role="img" aria-label={title}>
      <defs>
        <linearGradient id={`${id}-heat`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#FFD27A" />
          <stop offset="0.5" stopColor="#F4B740" />
          <stop offset="1" stopColor="#E0861F" />
        </linearGradient>
      </defs>
      <rect x="2" y="2" width="60" height="60" rx="14" fill="#1E2028" />
      <rect x="2.75" y="2.75" width="58.5" height="58.5" rx="13.25" fill="none" stroke="#383C4A" strokeWidth="1.5" />
      {/* film perforations */}
      {[13, 23, 33, 43].map((x) => (
        <g key={x} fill="#383C4A">
          <rect x={x + 1} y="7" width="6" height="3" rx="1" />
          <rect x={x + 1} y="54" width="6" height="3" rx="1" />
        </g>
      ))}
      <g fill={`url(#${id}-heat)`}>
        <rect x="14" y="16" width="36" height="8" rx="2" />
        <rect x="14" y="16" width="8" height="32" rx="2" />
        <rect x="32" y="16" width="8" height="32" rx="2" />
        <rect x="14" y="30" width="14" height="7" rx="2" />
        <rect x="32" y="30" width="14" height="7" rx="2" />
      </g>
    </svg>
  );
}
