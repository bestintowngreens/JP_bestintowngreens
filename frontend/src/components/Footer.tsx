import { Link } from "react-router-dom";
import { Smartphone } from "lucide-react";
import Logo from "./Logo";

export default function Footer() {
  return (
    <footer className="mt-12 bg-brand-ink px-4 pt-12 pb-6 text-white">
      <div className="mx-auto grid max-w-[1800px] grid-cols-2 gap-8 sm:grid-cols-5">
        <div className="col-span-2 sm:col-span-1">
          <Logo textOnly dark={false} textClassName="text-2xl" showTagline />
          <p className="mt-3 font-body text-xs leading-relaxed text-white/55">
            Fresh vegetables, fruits, everyday groceries and homemade favourites for your family.
          </p>

          <p className="mt-4 max-w-xs text-xs leading-relaxed text-white/60">
            Local shopping, thoughtfully selected and delivered with care.
          </p>
        </div>

        <div>
          <h3 className="mb-3 font-display text-sm font-bold text-white">Shop</h3>
          <ul className="space-y-2 font-body text-sm text-white/65">
            <li><Link to="/shop">Shop all</Link></li>
            <li><Link to="/category/vegetables">Vegetables</Link></li>
            <li><Link to="/category/fruits">Fruits</Link></li>
            <li><Link to="/category/groceries">Groceries</Link></li>
            <li><Link to="/category/snacks">Snacks</Link></li>
            <li><Link to="/category/moms-best">Mom's Best</Link></li>
          </ul>
        </div>

        <div>
          <h3 className="mb-3 font-display text-sm font-bold text-white">Help</h3>
          <ul className="space-y-2 font-body text-sm text-white/65">
            <li><Link to="/faqs">Contact Us</Link></li>
            <li><Link to="/shipping">Shipping Information</Link></li>
            <li><Link to="/returns">Returns & Refunds</Link></li>
            <li><Link to="/orders">Track Your Order</Link></li>
            <li><Link to="/faqs">FAQ</Link></li>
          </ul>
        </div>

        <div>
          <h3 className="mb-3 font-display text-sm font-bold text-white">About</h3>
          <ul className="space-y-2 font-body text-sm text-white/65">
            <li><Link to="/about">Our Story</Link></li>
            <li><Link to="/terms">Terms & Conditions</Link></li>
            <li><Link to="/privacy">Privacy Policy</Link></li>
            <li><Link to="/seller/register" className="font-semibold text-coral">Sell With Us</Link></li>
          </ul>
        </div>
      </div>

      <div className="mx-auto mt-10 flex max-w-[1800px] flex-col gap-4 border-t border-white/15 pt-6 sm:flex-row sm:items-center sm:justify-between">
        <p className="font-body text-xs text-white/55">© 2026 DailyGrabs. All prices in INR.</p>

        <div className="flex flex-wrap items-center gap-3">
          <span className="font-body text-[11px] font-semibold uppercase tracking-wide text-white/45">
            We Accept
          </span>
          {["Razorpay", "Paytm"].map((method) => (
            <span
              key={method}
              className="rounded-sm border border-white/25 px-2.5 py-1 font-body text-[11px] font-semibold text-white/75"
            >
              {method}
            </span>
          ))}
          <span className="flex items-center gap-1.5 rounded-full border border-dashed border-white/30 px-2.5 py-1 font-body text-[11px] text-white/55">
            <Smartphone size={12} />
            Android app — coming soon
          </span>
        </div>
      </div>
    </footer>
  );
}

function XIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor">
      <path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z" />
    </svg>
  );
}

function YouTubeIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor">
      <path d="M23.5 6.2a3 3 0 0 0-2.1-2.1C19.5 3.5 12 3.5 12 3.5s-7.5 0-9.4.6A3 3 0 0 0 .5 6.2 31 31 0 0 0 0 12a31 31 0 0 0 .5 5.8 3 3 0 0 0 2.1 2.1c1.9.6 9.4.6 9.4.6s7.5 0 9.4-.6a3 3 0 0 0 2.1-2.1A31 31 0 0 0 24 12a31 31 0 0 0-.5-5.8zM9.6 15.6V8.4L15.8 12z" />
    </svg>
  );
}

function InstagramIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
      <rect x="2" y="2" width="20" height="20" rx="5" />
      <circle cx="12" cy="12" r="4" />
      <circle cx="17.5" cy="6.5" r="1" />
    </svg>
  );
}
