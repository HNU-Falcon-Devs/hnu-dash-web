import Image from "next/image";

export function BrandMarks({ compact = false }: { compact?: boolean } = {}) {
  const size = compact ? 36 : 40;
  return (
    <>
      <Image src="/brand/dash-logo-light.png" alt="" width={size} height={size} className="shrink-0 rounded-lg dark:hidden" />
      <Image src="/brand/dash-logo-dark.png" alt="" width={size} height={size} className="hidden shrink-0 rounded-lg dark:block" />
    </>
  );
}
