import Image from "next/image";

// Distinct slots so the final HNU and SYComP assets can be replaced independently.
const marks = ["/brand/hnu-placeholder.svg", "/brand/sycomp-placeholder.svg"];

export function BrandMarks() {
  return (
    <div aria-hidden="true" className="flex items-center gap-2">
      {marks.map(src => <Image key={src} src={src} alt="" width={40} height={40} className="size-10 rounded-lg border border-dash-control bg-dash-surface object-contain p-1" />)}
    </div>
  );
}
