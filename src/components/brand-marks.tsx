import Image from "next/image";

// Distinct slots so the final HNU and SYComP assets can be replaced independently.
const marks = ["/brand/hnu-placeholder.svg", "/brand/sycomp-placeholder.svg"];

export function BrandMarks({ compact = false }: { compact?: boolean } = {}) {
  const size = compact ? 36 : 40;
  return (
    <div aria-hidden="true" className="flex shrink-0 items-center gap-2">
      {marks.map(src => <Image key={src} src={src} alt="" width={size} height={size} className={`${compact ? "size-9" : "size-10"} rounded-lg border border-dash-control bg-dash-surface object-contain p-1`} />)}
    </div>
  );
}
