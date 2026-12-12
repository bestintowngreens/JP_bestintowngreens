interface BrandedLoaderProps {
  label?: string;
}

export default function BrandedLoader({ label = "Loading..." }: BrandedLoaderProps) {
  return (
    <div className="flex flex-col items-center justify-center gap-3 px-4 py-20">
      <img
        src="/brand-mark.svg"
        alt=""
        aria-hidden="true"
        className="h-10 w-auto animate-pulse"
      />
      <p className="font-body text-xs font-semibold uppercase tracking-wide text-muted">
        {label}
      </p>
    </div>
  );
}
