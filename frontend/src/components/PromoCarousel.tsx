import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { ChevronLeft, ChevronRight, Pause, Play } from "lucide-react";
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
const SLIDE_MS = 700; // slide transition length

const PROMO_CSS = `
.promo-img{transform:scale(1.06);transition:transform 6s ease-out}
.promo-slide.is-active .promo-img{transform:scale(1)}
.promo-copy{opacity:0;transform:translateY(14px);transition:opacity .6s ease .2s,transform .6s ease .2s}
.promo-copy.is-active{opacity:1;transform:none}
.promo-progress{position:absolute;inset:0;background:#0C831F;transform-origin:left;transform:scaleX(0);animation-name:promoFill;animation-timing-function:linear;animation-fill-mode:forwards}
@keyframes promoFill{from{transform:scaleX(0)}to{transform:scaleX(1)}}
@media (prefers-reduced-motion: reduce){
  .promo-img,.promo-copy{transition:none!important;transform:none!important;opacity:1!important}
  .promo-progress{display:none}
}`;

const SHELL = "px-4 pt-3 md:px-6";
const FRAME = "relative aspect-[2/1] overflow-hidden rounded-2xl bg-brand-ink/10 md:aspect-[3/1]";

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

  const count = items.length;
  const current = count ? index % count : 0;
  const running = count > 1 && !hoverPaused && !userPaused && !reduceMotion;

  // Restart the progress bar whenever the slide changes or auto-play resumes,
  // so the bar and the slide change stay in step.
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

  return (
    <section
      aria-roledescription="carousel"
      aria-label="Offers"
      className={SHELL}
      onMouseEnter={() => setHoverPaused(true)}
      onMouseLeave={() => setHoverPaused(false)}
      onFocus={() => setHoverPaused(true)}
      onBlur={() => setHoverPaused(false)}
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

      <div className={FRAME}>
        <div
          className="flex h-full"
          style={{
            transform: `translateX(-${current * 100}%)`,
            transition: reduceMotion ? "none" : `transform ${SLIDE_MS}ms ease-in-out`,
            touchAction: "pan-y",
          }}
        >
          {items.map((p, i) => {
            const active = i === current;
            return (
              <div
                key={p.id}
                role="group"
                aria-roledescription="slide"
                aria-label={`${i + 1} of ${count}`}
                className={`promo-slide relative h-full w-full shrink-0 overflow-hidden ${active ? "is-active" : ""}`}
              >
                {p.image_url && (
                  <img
                    src={p.image_url}
                    alt=""
                    loading={i === 0 ? "eager" : "lazy"}
                    fetchPriority={i === 0 ? "high" : "auto"}
                    decoding="async"
                    className="promo-img h-full w-full object-cover"
                  />
                )}
                <div
                  className="absolute inset-0"
                  style={{
                    background:
                      "linear-gradient(to right, rgba(0,0,0,0.65), rgba(0,0,0,0.25) 60%, rgba(0,0,0,0))",
                  }}
                />
                <div
                  className={`promo-copy absolute inset-y-0 left-0 flex max-w-[78%] flex-col justify-center gap-2 p-5 md:max-w-[55%] md:p-10 ${
                    active ? "is-active" : ""
                  }`}
                >
                  <h2 className="line-clamp-2 font-body text-xl font-extrabold leading-tight text-white sm:text-2xl md:text-4xl">
                    {p.title}
                  </h2>
                  {p.subtitle && (
                    <p className="line-clamp-2 font-body text-sm text-white/90 md:text-base">{p.subtitle}</p>
                  )}
                  {p.link_to && (
                    <Link
                      to={p.link_to}
                      tabIndex={active ? 0 : -1}
                      className="mt-1 inline-flex min-h-11 w-fit items-center rounded-full bg-brand-green px-5 py-2 font-body text-sm font-bold text-white shadow hover:opacity-95"
                    >
                      {p.button_text}
                    </Link>
                  )}
                </div>
              </div>
            );
          })}
        </div>

        {count > 1 && (
          <>
            <button
              type="button"
              onClick={() => go(current - 1)}
              aria-label="Previous offer"
              className="absolute left-2 top-1/2 hidden h-10 w-10 -translate-y-1/2 items-center justify-center rounded-full bg-white/85 text-brand-ink shadow md:flex"
            >
              <ChevronLeft className="h-5 w-5" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={() => go(current + 1)}
              aria-label="Next offer"
              className="absolute right-2 top-1/2 hidden h-10 w-10 -translate-y-1/2 items-center justify-center rounded-full bg-white/85 text-brand-ink shadow md:flex"
            >
              <ChevronRight className="h-5 w-5" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={() => setUserPaused((p) => !p)}
              aria-label={userPaused ? "Play offers" : "Pause offers"}
              className="absolute bottom-2 right-2 flex h-10 w-10 items-center justify-center rounded-full bg-white/85 text-brand-ink shadow"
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
                <span className={`relative block h-2.5 overflow-hidden rounded-full bg-brand-line transition-all ${active ? "w-8" : "w-2.5"}`}>
                  {active && (
                    <span
                      key={`${current}-${cycle}`}
                      className="promo-progress"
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
