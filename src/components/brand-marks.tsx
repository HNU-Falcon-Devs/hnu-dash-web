import Image from "next/image";

export function BrandMarks({ compact = false, size }: { compact?: boolean; size?: number } = {}) {
  const px = size ?? (compact ? 36 : 40);
  const radius = px >= 64 ? "rounded-2xl" : "rounded-lg";
  return (
    <>
      <Image src="/brand/dash-logo-light.png" alt="" width={px} height={px} className={`shrink-0 ${radius} dark:hidden`} />
      <Image src="/brand/dash-logo-dark.png" alt="" width={px} height={px} className={`hidden shrink-0 ${radius} dark:block`} />
    </>
  );
}
