interface LogoProps {
  iconClassName?: string;
  textClassName?: string;
  showTagline?: boolean;
  iconOnly?: boolean;
  textOnly?: boolean;
  dark?: boolean;
}

export default function Logo({
  textClassName = "text-xl sm:text-2xl",
  showTagline = true,
  textOnly = true,
  dark = true,
}: LogoProps) {
  const wordColor = dark ? "text-ink" : "text-white";
  return (
    <div className="leading-tight">
      <span className={`font-display font-extrabold tracking-tight ${wordColor} ${textClassName}`}>
        JP&apos;s Best in Town
      </span>
      {showTagline && (
        <p className="mt-0.5 font-body text-[10px] font-semibold tracking-wide text-emerald-700 sm:text-xs">
          Every Mom&apos;s Choice
        </p>
      )}
    </div>
  );
}
