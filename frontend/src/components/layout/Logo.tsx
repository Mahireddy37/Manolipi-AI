export function Logo({ size = 26 }: { size?: number }) {
  // Shown at 22–30 px: the 64 px icon (5 kB, also the favicon, so usually cached) is sharp at 2x; logo.png (256 px, 34 kB) is not needed here.
  return <img src="/favicon.png" width={size} height={size} alt="" aria-hidden="true" draggable={false} decoding="async" className="shrink-0 select-none object-contain" />
}
