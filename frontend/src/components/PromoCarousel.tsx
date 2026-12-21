import { CSSProperties, PointerEvent as ReactPointerEvent, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { ChevronLeft, ChevronRight, Pause, Play } from "lucide-react";
import { api } from "../lib/api";

interface Promo {
  id: string;
  title: string;
  subtitle: string | null;
  button_text: string;
  image_url: string | null;
  mobile_image_url: string | null;
  product_slug: string | null;
  combo_id: string | null;
  link_to: string | null;
}

const HOLD_MS = 5000; // how long each banner stays on screen
const REVEAL_MS = 900; // circle reveal length

// The banner is the image itself. The whole banner is one link when it has a target.
const CSS = `
.pz-slide{position:absolute;inset:0;opacity:0;clip-path:circle(0% at 85% 50%);z-index:0;transition:clip-path ${REVEAL_MS}ms cubic-bezier(.7,0,.2,1),opacity .5s ease}
.pz-slide.is-active{opacity:1;clip-path:circle(150% at 85% 50%);z-index:1}
.pz-img{transform:none;transition:none}
.pz-slide.is-active .pz-img{transform:none}
@media (max-width:639px){.pz-img,.pz-slide.is-active .pz-img{transform:none}}
.pz-progress{position:absolute;inset:0;background:#0C831F;transform-origin:left;transform:scaleX(0);animation-name:pzFill;animation-timing-function:linear;animation-fill-mode:forwards}
@keyframes pzFill{from{transform:scaleX(0)}to{transform:scaleX(1)}}
.pz-frame{transform:scale(calc(0.985 + var(--sp,0.5) * 0.015));transition:transform .2s linear;will-change:transform}
@media (prefers-reduced-motion: reduce){
  .pz-frame{transform:none!important}
  .pz-slide{clip-path:none;transition:opacity .2s}
  .pz-slide.is-active{clip-path:none}
  .pz-img{transition:none!important;transform:none!important}
  .pz-progress{display:none}
}`;

// Inset from the screen edges, like a storefront banner, so it has room to breathe.
const SHELL = "px-4 pt-4 md:px-8 md:pt-6";
// The frame takes its shape from the banner image itself, so nothing is cut and no bars show.
// Fixed height so the banner size is set here: shorter on phones, a bit taller on larger screens.
// The banner fills its box edge to edge. Phones and tablets use a 5:2 and 16:5 shape, desktop a fixed 360 px height.
// The photo is cropped evenly at the sides or top and bottom, never stretched, so the centre stays sharp.
const FRAME = "relative aspect-[5/2] overflow-hidden rounded-2xl bg-brand-green shadow-sm sm:aspect-[16/5] lg:aspect-auto lg:h-[360px]";

export default function PromoCarousel() {
  const [items, setItems] = useState<Promo[]>([]);
  const [loading, setLoading] = useState(true);
  const [index, setIndex] = useState(0);
  const [hoverPaused, setHoverPaused] = useState(false);
  const [userPaused, setUserPaused] = useState(false);
  const [reduceMotion, setReduceMotion] = useState(false);
  const [cycle, setCycle] = useState(0);
  // Phones (below 768 px) get the mobile image; wider screens get the desktop image.
  const [wide, setWide] = useState(() => typeof window !== "undefined" && window.matchMedia("(min-width: 768px)").matches);
  useEffect(() => {
    const mq = window.matchMedia("(min-width: 768px)");
    const onChange = () => setWide(mq.matches);
    onChange();
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);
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

  // Scroll-linked depth: the banner grows slightly as it comes into view.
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

  useEffect(() => {
    if (running) setCycle((c) => c + 1);
  }, [running, current]);

  useEffect(() => {
    if (!running) return;
    const t = window.setTimeout(() => setIndex((i) => (i + 1) % count), HOLD_MS);
    return () => window.clearTimeout(t);
  }, [running, count, current]);

  if (loading) {
    return (
      <section className={SHELL} aria-hidden="true">
        <div className="aspect-[5/2] w-full animate-pulse rounded-2xl bg-brand-line sm:aspect-[3/1] lg:aspect-[4/1]" />
      </section>
    );
  }
  if (count === 0) return null;

  // Manual moves stop auto-play for this visit; the pause button can start it again.
  const go = (next: number) => {
    setUserPaused(true);
    setIndex(((next % count) + count) % count);
  };

  // The image shifts a little with the mouse, for depth on desktop.
  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.pointerType !== "mouse" || !frameRef.current) return;
    const r = frameRef.current.getBoundingClientRect();
    const x = (e.clientX - r.left) / r.width - 0.5;
    const y = (e.clientY - r.top) / r.height - 0.5;
    frameRef.current.style.setProperty("--px", `${(-x * 14).toFixed(1)}px`);
    frameRef.current.style.setProperty("--py", `${(-y * 10).toFixed(1)}px`);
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
      <style>{CSS}</style>

      <div
        ref={frameRef}
        className={`${FRAME} pz-frame`}
        onPointerMove={onPointerMove}
      >
        {items.map((p, i) => {
          const active = i === current;
          const inner = p.image_url ? (
            <img
              src={wide || !p.mobile_image_url ? p.image_url ?? "" : p.mobile_image_url}
              alt={p.title}
              loading={i === 0 ? "eager" : "lazy"}
              fetchPriority={i === 0 ? "high" : "auto"}
              decoding="async"
              className="pz-img h-full w-full object-cover object-center"
            />
          ) : (
            <div
              className="flex h-full w-full items-center justify-center p-6 text-center font-body text-2xl font-extrabold text-white md:text-4xl"
              style={{ background: "linear-gradient(135deg,#0C831F,#1C1C1C)" } as CSSProperties}
            >
              {p.title}
            </div>
          );
          return (
            <div
              key={p.id}
              role="group"
              aria-roledescription="slide"
              aria-label={`${i + 1} of ${count}: ${p.title}`}
              aria-hidden={!active}
              className={`pz-slide ${active ? "is-active" : ""}`}
            >
              {p.link_to ? (
                <Link
                  to={p.link_to}
                  aria-label={p.title}
                  tabIndex={active ? 0 : -1}
                  className="block h-full w-full cursor-pointer focus-visible:ring-4 focus-visible:ring-inset focus-visible:ring-white/70"
                >
                  {inner}
                </Link>
              ) : (
                inner
              )}
            </div>
          );
        })}

        {count > 1 && (
          <>
            <button
              type="button"
              onClick={() => go(current - 1)}
              aria-label="Previous offer"
              className="absolute left-3 top-1/2 z-10 hidden h-10 w-10 -translate-y-1/2 items-center justify-center rounded-full bg-white/90 text-brand-ink shadow md:flex"
            >
              <ChevronLeft className="h-5 w-5" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={() => go(current + 1)}
              aria-label="Next offer"
              className="absolute right-3 top-1/2 z-10 hidden h-10 w-10 -translate-y-1/2 items-center justify-center rounded-full bg-white/90 text-brand-ink shadow md:flex"
            >
              <ChevronRight className="h-5 w-5" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={() => setUserPaused((p) => !p)}
              aria-label={userPaused ? "Play offers" : "Pause offers"}
              className="absolute bottom-3 right-3 z-10 flex h-9 w-9 items-center justify-center rounded-full bg-white/90 text-brand-ink shadow"
            >
              {userPaused ? <Play className="h-4 w-4" aria-hidden="true" /> : <Pause className="h-4 w-4" aria-hidden="true" />}
            </button>
          </>
        )}
      </div>

      {count > 1 && (
        <div className="mt-3 flex items-center justify-center gap-1">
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
                <span className={`relative block h-2 overflow-hidden rounded-full bg-brand-line transition-all duration-500 ${active ? "w-8" : "w-2"}`}>
                  {active && (
                    <span
                      key={`${current}-${cycle}`}
                      className="pz-progress"
                      style={{ animationDuration: `${HOLD_MS}ms`, animationPlayState: running ? "running" : "paused" }}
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
