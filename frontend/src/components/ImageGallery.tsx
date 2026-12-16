import { useState, useRef, useCallback } from "react";

interface ImageGalleryProps {
  images: { url: string }[];
  productName: string;
}

// Minimum horizontal drag distance (px) before a touch gesture counts as a
// swipe rather than a tap. Below this, small finger jitter during a tap
// would otherwise get misread as an intended swipe.
const SWIPE_THRESHOLD = 40;

export default function ImageGallery({ images, productName }: ImageGalleryProps) {
  const [activeIndex, setActiveIndex] = useState(0);
  const [showZoom, setShowZoom] = useState(false);
  const [zoomPosition, setZoomPosition] = useState({ x: 50, y: 50 });
  const [isExpanded, setIsExpanded] = useState(false);
  const imageRef = useRef<HTMLDivElement>(null);

  // Shared swipe-tracking refs, used for both the inline main image and
  // the full-screen view — same gesture, two places it can happen.
  const touchStartX = useRef<number | null>(null);
  const touchStartY = useRef<number | null>(null);
  const didSwipe = useRef(false);

  const handleMouseMove = useCallback((e: React.MouseEvent<HTMLDivElement>) => {
    if (!imageRef.current) return;
    const rect = imageRef.current.getBoundingClientRect();
    const x = ((e.clientX - rect.left) / rect.width) * 100;
    const y = ((e.clientY - rect.top) / rect.height) * 100;
    setZoomPosition({ x: Math.max(0, Math.min(100, x)), y: Math.max(0, Math.min(100, y)) });
  }, []);

  const goTo = (i: number) => {
    if (images.length === 0) return;
    setActiveIndex(((i % images.length) + images.length) % images.length);
  };

  const handleTouchStart = (e: React.TouchEvent) => {
    touchStartX.current = e.touches[0].clientX;
    touchStartY.current = e.touches[0].clientY;
    didSwipe.current = false;
  };

  const handleTouchMove = (e: React.TouchEvent) => {
    if (touchStartX.current === null || touchStartY.current === null) return;
    const dx = e.touches[0].clientX - touchStartX.current;
    const dy = e.touches[0].clientY - touchStartY.current;
    // Only treat this as an image swipe once horizontal movement clearly
    // dominates — otherwise a mostly-vertical finger drag (someone just
    // scrolling the page over the image) would hijack the scroll.
    if (Math.abs(dx) > SWIPE_THRESHOLD && Math.abs(dx) > Math.abs(dy)) {
      didSwipe.current = true;
    }
  };

  const handleTouchEnd = (e: React.TouchEvent) => {
    if (touchStartX.current === null) return;
    const dx = e.changedTouches[0].clientX - touchStartX.current;
    if (didSwipe.current) {
      goTo(activeIndex + (dx < 0 ? 1 : -1));
    }
    touchStartX.current = null;
    touchStartY.current = null;
  };

  const activeImage = images[activeIndex]?.url || images[0]?.url;

  return (
    <div className="space-y-3">
      {/* Main image with zoom */}
      <div
        ref={imageRef}
        className="relative touch-pan-y overflow-hidden rounded-lg border border-gray-100 bg-white cursor-crosshair"
        onMouseEnter={() => setShowZoom(true)}
        onMouseLeave={() => setShowZoom(false)}
        onMouseMove={handleMouseMove}
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
        onTouchEnd={handleTouchEnd}
        onClick={() => {
          // A swipe fires a click too on most mobile browsers once the
          // finger lifts — without this guard, every swipe would also pop
          // open the full-screen view right after moving to the next photo.
          if (didSwipe.current) {
            didSwipe.current = false;
            return;
          }
          setIsExpanded(true);
        }}
      >
        <img
          src={activeImage}
          alt={productName}
          className="aspect-[3/4] w-full object-contain bg-white"
        />

        {/* Zoom overlay - desktop only */}
        {showZoom && (
          <div
            className="absolute inset-0 hidden sm:block bg-no-repeat"
            style={{
              backgroundImage: `url(${activeImage})`,
              backgroundSize: '250%',
              backgroundPosition: `${zoomPosition.x}% ${zoomPosition.y}%`,
            }}
          />
        )}

        {/* Expand hint */}
        <div className="absolute bottom-3 right-3 rounded-full bg-white/90 px-2.5 py-1 text-[10px] font-semibold text-gray-600 shadow-sm backdrop-blur-sm sm:hidden">
          Tap to expand
        </div>

        {/* Swipe position dots — mobile only; thumbnails already serve
            this purpose on desktop, and duplicating them here would just
            be visual noise on a wider screen. */}
        {images.length > 1 && (
          <div className="absolute bottom-3 left-1/2 flex -translate-x-1/2 gap-1.5 sm:hidden">
            {images.map((_, i) => (
              <span
                key={i}
                className={`h-1.5 rounded-full transition-all ${
                  i === activeIndex ? "w-4 bg-white" : "w-1.5 bg-white/50"
                }`}
              />
            ))}
          </div>
        )}
      </div>

      {/* Thumbnails */}
      {images.length > 1 && (
        <div className="flex gap-2 overflow-x-auto pb-1">
          {images.map((img, i) => (
            <button
              key={i}
              onClick={() => setActiveIndex(i)}
              className={`relative h-16 w-16 shrink-0 overflow-hidden rounded-md border-2 transition-all ${
                i === activeIndex
                  ? "border-pink ring-1 ring-pink/20"
                  : "border-transparent hover:border-gray-300"
              }`}
            >
              <img src={img.url} alt="" className="h-full w-full object-contain" />
            </button>
          ))}
        </div>
      )}

      {/* Full-screen expanded view */}
      {isExpanded && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/90 p-4"
          onClick={() => setIsExpanded(false)}
        >
          <button
            onClick={() => setIsExpanded(false)}
            className="absolute right-4 top-4 rounded-full bg-white/10 p-2 text-white hover:bg-white/20"
          >
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M18 6L6 18M6 6l12 12" />
            </svg>
          </button>

          <img
            src={activeImage}
            alt={productName}
            className="max-h-[90vh] max-w-full touch-pan-y rounded-lg object-contain"
            onClick={(e) => e.stopPropagation()}
            onTouchStart={handleTouchStart}
            onTouchMove={handleTouchMove}
            onTouchEnd={(e) => {
              // Same swipe handling as the inline image, but this element
              // ALSO needs stopPropagation on every touch event — the
              // backdrop's onClick closes the modal, and without this a
              // swipe-driven synthetic click would bubble up and close it
              // right after navigating to the next photo.
              e.stopPropagation();
              handleTouchEnd(e);
            }}
          />

          {images.length > 1 && (
            <div className="absolute bottom-6 left-1/2 flex -translate-x-1/2 gap-2">
              {images.map((img, i) => (
                <button
                  key={i}
                  onClick={(e) => {
                    e.stopPropagation();
                    setActiveIndex(i);
                  }}
                  className={`h-12 w-12 overflow-hidden rounded-md border-2 ${
                    i === activeIndex ? "border-white" : "border-white/30"
                  }`}
                >
                  <img src={img.url} alt="" className="h-full w-full object-contain" />
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
