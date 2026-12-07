export function Logo({ size = 26 }: { size?: number }) {
  return <img src="/logo.png" width={size} height={size} alt="" aria-hidden="true" draggable={false} className="shrink-0 select-none object-contain" />
}
