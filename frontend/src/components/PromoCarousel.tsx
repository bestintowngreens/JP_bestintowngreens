import { CSSProperties, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { ArrowRight, ChevronLeft, ChevronRight, Pause, Play } from "lucide-react";
import { api } from "../lib/api";

interface Promo {
  id: string;
  title: string;
  subtitle: string | null;
  button_text: string;
  image_url: string | null;
  product_slug: string | null;
  combo_id: string | null;
  link_to: string | null;
}

const HOLD_MS = 5000; // time each banner stays on screen
const REVEAL_MS = 1000; // circle-reveal length

const PROMO_CSS = `
.pz-slide{position:absolute;inset:0;opacity:0;clip-path:circle(0% at 82% 50%);z-index:0;transition:clip-path ${REVEAL_MS}ms cubic-bezier(.7,0,.2,1),opacity .6s ease}
.pz-slide.is-active{opacity:1;clip-path:circle(150% at 82% 50%);z-index:1}
.pz-img{transform:scale(1.18) translate3d(var(--px,0px),var(--py,0px),0);transition:transform 9s ease-out}
.pz-slide.is-active .pz-img{transform:scale(1.02) translate3d(var(--px,0px),var(--py,0px),0)}
.pz-word{display:inline-block;margin-right:.25em;opacity:0;transform:translateY(60%) rotate(4deg);filter:blur(8px)}
.pz-slide.is-active .pz-word{animation:pzWord .8s cubic-bezier(.2,.8,.2,1) both;animation-delay:calc(var(--i) * 85ms + 380ms)}
@keyframes pzWord{to{opacity:1;transform:none;filter:none}}
.pz-fade{opacity:0;transform:translateX(-28px)}
.pz-slide.is-active .pz-fade{animation:pzFade .7s ease both;animation-delay:950ms}
@keyframes pzFade{to{opacity:1;transform:none}}
.pz-cta{opacity:0;transform:scale(.7)}
.pz-slide.is-active .pz-cta{animation:pzPop .6s cubic-bezier(.34,1.56,.64,1) both;animation-delay:1150ms}
@keyframes pzPop{to{opacity:1;transform:none}}
.pz-cta:hover .pz-arrow{transform:translateX(4px)}
.pz-arrow{display:inline-block;transition:transform .3s ease}
.pz-blob{position:absolute;border-radius:9999px;pointer-events:none;animation:pzFloat 9s ease-in-out infinite alternate}
@keyframes pzFloat{from{transform:translate(0,0) scale(1)}to{transform:translate(-20px,16px) scale(1.12)}}
.pz-progress{position:absolute;inset:0;background:#0C831F;transform-origin:left;transform:scaleX(0);animation-name:pzFill;animation-timing-function:linear;animation-fill-mode:forwards}
@keyframes pzFill{from{transform:scaleX(0)}to{transform:scaleX(1)}}
/* Scroll-linked motion: --sp runs from 0 (banner just entering) to 1 (leaving). */
.pz-par{position:absolute;left:0;right:0;top:-6%;bottom:-6%;will-change:transform;transform:translate3d(0,calc((var(--sp,0.5) - 0.5) * -36px),0)}
.pz-copy{transform:translate3d(0,calc((var(--sp,0.5) - 0.5) * 18px),0);will-change:transform}
.pz-frame{transform:scale(calc(0.97 + var(--sp,0.5) * 0.03));will-change:transform}
@media (prefers-reduced-motion: reduce){
  .pz-par,.pz-copy,.pz-frame{transform:none!important;will-change:auto}
  .pz-slide{clip-path:none;transition:opacity .2s}
  .pz-slide.is-active{clip-path:none}
  .pz-img,.pz-word,.pz-fade,.pz-cta,.pz-blob{transition:none!important;animation:none!important;transform:none!important;opacity:1!important;filter:none!important}
  .pz-progress{display:none}
}`;

const SHELL = "px-4 pt-3 md:px-6";
const FRAME = "relative aspect-[4/3] overflow-hidden rounded-2xl bg-brand-ink/10 sm:aspect-[16/9] lg:aspect-[21/8]";

// Soft shapes that drift behind the copy. Positions are fixed per slide index.
const BLOBS: { size: number; top: string; left: string; color: string; delay: string }[] = [
  { size: 180, top: "-40px", left: "38%", color: "rgba(248,203,70,0.35)", delay: "0s" },
  { size: 90, top: "62%", left: "70%", color: "rgba(12,131,31,0.35)", delay: "-3s" },
  { size: 60, top: "12%", left: "58%", color: "rgba(255,255,255,0.25)", delay: "-6s" },
];

export default function PromoCarousel() {
  const [items, setItems] = useState<Promo[]>([]);
  const [loading, setLoading] = useState(true);
  const [index, setIndex] = useState(0);
  const [hoverPaused, setHoverPaused] = useState(false); // temporary: hover, focus, touch
  const [userPaused, setUserPaused] = useState(false); // set by the pause button or any manual move
  const [reduceMotion, setReduceMotion] = useState(false);
  const [cycle, setCycle] = useState(0); // restarts the progress bar
  const touchX = useRef<number | null>(null);
  const touchY = useRef<number | null>(null);
  const frameRef = useRef<HTMLDivElement>(null);
  const sectionRef = useRef<HTMLElement>(null);

  useEffect(() => {
    let alive = true;
    api
      .get<{ items: Promo[] }>("/promotions")
      .then((res) => {
        if (alive) setItems(res.data?.items ?? []);
      })
      .catch(() => {
        if (alive) setItems([]);
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return;
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    const update = () => setReduceMotion(mq.matches);
    update();
    mq.addEventListener?.("change", update);
    return () => mq.removeEventListener?.("change", update);
  }, []);

  // Tracks how far the banner has travelled through the viewport and stores it
  // as --sp, which the CSS uses for the parallax and scale. Updates once per frame.
  useEffect(() => {
    if (reduceMotion || loading) return;
    let frame = 0;
    const update = () => {
      frame = 0;
      const el = sectionRef.current;
      if (!el) return;
      const r = el.getBoundingClientRect();
      const vh = window.innerHeight || 1;
      const p = Math.min(1, Math.max(0, (vh - r.top) / (vh + r.height)));
      el.style.setProperty("--sp", p.toFixed(3));
    };
    const onScroll = () => {
      if (!frame) frame = requestAnimationFrame(update);
    };
    update();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll);
    return () => {
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
      if (frame) cancelAnimationFrame(frame);
    };
  }, [reduceMotion, loading]);

  const count = items.length;
  const current = count ? index % count : 0;
  const running = count > 1 && !hoverPaused && !userPaused && !reduceMotion;

  // Restart the progress bar whenever the slide changes or auto-play resumes.
  useEffect(() => {
    if (running) setCycle((c) => c + 1);
  }, [running, current]);

  // Advance after each hold. Restarts when the slide changes, so every banner
  // gets the full hold time.
  useEffect(() => {
    if (!running) return;
    const t = window.setTimeout(() => setIndex((i) => (i + 1) % count), HOLD_MS);
    return () => window.clearTimeout(t);
  }, [running, count, current]);

  if (loading) {
    return (
      <section className={SHELL} aria-hidden="true">
        <div className="aspect-[2/1] w-full animate-pulse rounded-2xl bg-brand-line md:aspect-[3/1]" />
      </section>
    );
  }
  if (count === 0) return null;

  // Manual moves stop auto-play for this visit; the pause button can start it again.
  const go = (next: number) => {
    setUserPaused(true);
    setIndex(((next % count) + count) % count);
  };

  // The image and the shapes shift a little with the mouse, for depth.
  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType !== "mouse" || !frameRef.current) return;
    const r = frameRef.current.getBoundingClientRect();
    const x = (e.clientX - r.left) / r.width - 0.5;
    const y = (e.clientY - r.top) / r.height - 0.5;
    frameRef.current.style.setProperty("--px", `${(-x * 18).toFixed(1)}px`);
    frameRef.current.style.setProperty("--py", `${(-y * 12).toFixed(1)}px`);
  };

  return (
    <section
      ref={sectionRef}
      aria-roledescription="carousel"
      aria-label="Offers"
      className={SHELL}
      onMouseEnter={() => setHoverPaused(true)}
      onMouseLeave={() => setHoverPaused(false)}
      onFocus={() => setHoverPaused(true)}
      onBlur={() => setHoverPaused(false)}
      onKeyDown={(e) => {
        if (e.key === "ArrowRight") go(current + 1);
        if (e.key === "ArrowLeft") go(current - 1);
      }}
      onTouchStart={(e) => {
        touchX.current = e.touches[0].clientX;
        touchY.current = e.touches[0].clientY;
        setHoverPaused(true);
      }}
      onTouchEnd={(e) => {
        const startX = touchX.current;
        const startY = touchY.current;
        touchX.current = null;
        touchY.current = null;
        setHoverPaused(false);
        if (startX === null || startY === null) return;
        const dx = e.changedTouches[0].clientX - startX;
        const dy = e.changedTouches[0].clientY - startY;
        if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy) * 1.5) {
          go(dx < 0 ? current + 1 : current - 1);
        }
      }}
    >
      <style>{PROMO_CSS}</style>

      <div ref={frameRef} className={`${FRAME} pz-frame`} onPointerMove={onPointerMove}>
        {items.map((p, i) => {
          const active = i === current;
          return (
            <div
              key={p.id}
              role="group"
              aria-roledescription="slide"
              aria-label={`${i + 1} of ${count}`}
              aria-hidden={!active}
              className={`pz-slide ${active ? "is-active" : ""}`}
            >
              <div className="pz-par">
              {p.image_url && (
                <img
                  src={p.image_url}
                  alt=""
                  loading={i === 0 ? "eager" : "lazy"}
                  fetchPriority={i === 0 ? "high" : "auto"}
                  decoding="async"
                  className="pz-img h-full w-full object-cover"
                />
              )}
              </div>
              <div
                className="absolute inset-0"
                style={{
                  background: "linear-gradient(to right, rgba(0,0,0,0.7), rgba(0,0,0,0.3) 60%, rgba(0,0,0,0.05))",
                }}
              />
              {BLOBS.map((b, bi) => (
                <span
                  key={bi}
                  className="pz-blob"
                  style={{
                    width: b.size,
                    height: b.size,
                    top: b.top,
                    left: b.left,
                    background: b.color,
                    animationDelay: b.delay,
                  }}
                />
              ))}

              <div className="pz-copy absolute inset-y-0 left-0 flex max-w-[80%] flex-col justify-center gap-2 p-5 md:max-w-[58%] md:p-10">
                <h2 className="line-clamp-2 font-body text-xl font-extrabold leading-tight text-white sm:text-2xl md:text-4xl">
                  {p.title.split(" ").map((w, wi) => (
                    <span key={wi} className="pz-word" style={{ "--i": wi } as CSSProperties}>
                      {w}
                    </span>
                  ))}
                </h2>
                {p.subtitle && (
                  <p className="pz-fade line-clamp-2 font-body text-sm text-white/90 md:text-base">{p.subtitle}</p>
                )}
                {p.link_to && (
                  <span className="pz-cta mt-1 inline-flex items-center gap-2 font-body text-sm font-bold text-white md:text-base">
                    {p.button_text}
                    <ArrowRight className="pz-arrow h-4 w-4" aria-hidden="true" />
                  </span>
                )}
                {p.link_to && (
                  <Link
                    to={p.link_to}
                    aria-label={p.title}
                    tabIndex={active ? 0 : -1}
                    className="absolute inset-0 z-10 cursor-pointer focus-visible:ring-4 focus-visible:ring-inset focus-visible:ring-white/70"
                  >
                    <span className="sr-only">{p.button_text}</span>
                  </Link>
                )}
              </div>
            </div>
          );
        })}

        {count > 1 && (
          <>
            <button
              type="button"
              onClick={() => go(current - 1)}
              aria-label="Previous offer"
              className="absolute left-2 top-1/2 z-10 hidden h-10 w-10 -translate-y-1/2 items-center justify-center rounded-full bg-white/85 text-brand-ink shadow md:flex"
            >
              <ChevronLeft className="h-5 w-5" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={() => go(current + 1)}
              aria-label="Next offer"
              className="absolute right-2 top-1/2 z-10 hidden h-10 w-10 -translate-y-1/2 items-center justify-center rounded-full bg-white/85 text-brand-ink shadow md:flex"
            >
              <ChevronRight className="h-5 w-5" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={() => setUserPaused((p) => !p)}
              aria-label={userPaused ? "Play offers" : "Pause offers"}
              className="absolute bottom-2 right-2 z-10 flex h-10 w-10 items-center justify-center rounded-full bg-white/85 text-brand-ink shadow"
            >
              {userPaused ? <Play className="h-4 w-4" aria-hidden="true" /> : <Pause className="h-4 w-4" aria-hidden="true" />}
            </button>
          </>
        )}
      </div>

      {count > 1 && (
        <div className="mt-2 flex items-center justify-center gap-1">
          {items.map((p, i) => {
            const active = i === current;
            return (
              <button
                key={p.id}
                type="button"
                onClick={() => go(i)}
                aria-label={`Show offer ${i + 1}`}
                aria-current={active}
                className="flex h-6 items-center px-1"
              >
                <span className={`relative block h-2.5 overflow-hidden rounded-full bg-brand-line transition-all duration-500 ${active ? "w-8" : "w-2.5"}`}>
                  {active && (
                    <span
                      key={`${current}-${cycle}`}
                      className="pz-progress"
                      style={{
                        animationDuration: `${HOLD_MS}ms`,
                        animationPlayState: running ? "running" : "paused",
                      }}
                    />
                  )}
                </span>
              </button>
            );
          })}
        </div>
      )}
    </section>
  );
}
