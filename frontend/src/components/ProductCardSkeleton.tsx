export default function ProductCardSkeleton({ compact = true }: { compact?: boolean }) {
  const cardWidth = compact ? "w-[152px] shrink-0 sm:w-[176px]" : "w-full";
  return (
    <div className={`rounded-xl border border-brand-line bg-white p-2 ${cardWidth}`}>
      <div className="animate-pulse">
        {/* Image skeleton */}
        <div className="aspect-square w-full rounded-lg bg-brand-page" />
        {/* Text skeletons */}
        <div className="space-y-2 px-1 pt-2">
          <div className="h-2.5 w-12 rounded bg-gray-200" />
          <div className="h-3.5 w-full rounded bg-gray-200" />
          <div className="h-3.5 w-3/4 rounded bg-gray-200" />
          <div className="flex items-center gap-2">
            <div className="h-4 w-14 rounded bg-gray-200" />
            <div className="h-3 w-10 rounded bg-gray-200" />
          </div>
        </div>
      </div>
    </div>
  );
}
