import { PACK_SLOT, PACK_CUTOFF_NOTE, packDeliveryDate } from "../lib/packs";
import { friendlyError } from "../lib/errorMessage";
import { useEffect, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { useCart } from "../hooks/useCart";
import { useCoupon } from "../hooks/useCoupon";
import { api } from "../lib/api";
import { supabase } from "../lib/supabaseClient";
import { DELIVERY_FEE, FREE_DELIVERY_MIN, MIN_ORDER_VALUE, PACKING_FEE, shippingFor, slotOpenToday, subtotalOf } from "../lib/pricing";
import { BuyNowItem, CartItem } from "../lib/types";
import { AlertCircle, Loader2, ShieldCheck } from "lucide-react";
import LocationFields from "../components/LocationFields";
import MapPinPicker from "../components/MapPinPicker";
import { useLocation as useSharedLocation } from "../context/LocationContext";
import PhoneInput, { isPhoneIncomplete } from "../components/PhoneInput";

declare global {
  interface Window {
    Razorpay: any;
  }
}

interface AddressForm {
  full_name: string;
  phone: string;
  line1: string;
  line2: string;
  city: string;
  state: string;
  pincode: string;
  country: string;
  district: string;
}

interface SavedAddress extends AddressForm {
  id: string;
  lat?: number | null;
  lng?: number | null;
}

export default function Checkout() {
  const { items: bagItems, loading: bagLoading, loadError: bagError, refresh: refreshCart } = useCart();
  const location = useLocation() as { state?: { buyNow?: BuyNowItem } };
  const navigate = useNavigate();

  // "Buy Now" hands the single product over in router state and leaves the
  // bag alone; otherwise checkout is the cart. (A page reload drops router
  // state, which falls back to the cart — the safe direction.)
  const buyNow = location.state?.buyNow ?? null;
  const items: CartItem[] = buyNow ? [{ id: "buy-now", ...buyNow }] : bagItems;

  const [savedAddresses, setSavedAddresses] = useState<SavedAddress[]>([]);
  const [addressesLoading, setAddressesLoading] = useState(true);
  const [addressLoadFailed, setAddressLoadFailed] = useState(false);
  const [selectedAddressId, setSelectedAddressId] = useState<string | null>(null);
  const [addingNew, setAddingNew] = useState(false);
  // A new address needs a map pin: the server only delivers to a pinned spot inside the service area.
  const [pin, setPin] = useState<{ lat: number; lng: number } | null>(null);
  const [showMap, setShowMap] = useState(false);
  // The location the customer already shared counts as the pin. A pin they set here overrides it.
  const { location: sharedLocation } = useSharedLocation();
  const effectivePin =
    pin ?? (sharedLocation && sharedLocation.lat != null && sharedLocation.lng != null
      ? { lat: sharedLocation.lat, lng: sharedLocation.lng }
      : null);

  const [address, setAddress] = useState<AddressForm>({
    full_name: "",
    phone: "",
    line1: "",
    line2: "",
    city: "",
    state: "",
    pincode: "",
    country: "India",
    district: "",
  });
  const [placing, setPlacing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const localNow = new Date();
  const localToday = new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  const tomorrow = new Date(Date.now() - new Date().getTimezoneOffset() * 60000 + 86400000).toISOString().slice(0, 10);
  const allDeliverySlots = ["09:00-12:00", "12:00-15:00", "15:00-18:00", "18:00-21:00"];
  const availableTodaySlots = allDeliverySlots.filter((slot) => slotOpenToday(slot));
  const [deliveryMode, setDeliveryMode] = useState<"express" | "same_day" | "scheduled">("scheduled");
  const [deliveryDate, setDeliveryDate] = useState(tomorrow);
  const [deliverySlot, setDeliverySlot] = useState("09:00-12:00");
  // Admin switches per PIN code (serviceable_pincodes). Express and same-day stay
  // off unless admin turns them on for the customer's PIN; scheduled can be paused.
  type PinSwitches = { express: boolean; same_day: boolean; scheduled: boolean };
  const [pinSwitches, setPinSwitches] = useState<Record<string, PinSwitches>>({});
  useEffect(() => {
    supabase
      .from("serviceable_pincodes")
      .select("pincode,express_enabled,same_day_enabled,scheduled_enabled")
      .eq("is_active", true)
      .then(({ data }) => {
        const map: Record<string, PinSwitches> = {};
        (data ?? []).forEach((r: any) => {
          map[String(r.pincode).trim()] = {
            express: r.express_enabled === true,
            same_day: r.same_day_enabled === true,
            scheduled: r.scheduled_enabled === true,
          };
        });
        setPinSwitches(map);
      });
  }, []);
  const selectedPincode = String(
    (addingNew ? address.pincode : savedAddresses.find((a) => a.id === selectedAddressId)?.pincode) || address.pincode || ""
  ).trim();
  const switches: PinSwitches = pinSwitches[selectedPincode] ?? { express: false, same_day: false, scheduled: false };
  const expressOn = switches.express;
  const sameDayOn = switches.same_day && availableTodaySlots.length > 0;
  const scheduledOn = switches.scheduled;
  // If the customer had picked express or same-day and the PIN is switched off
  // (or they changed address), fall back to the next-day scheduled option.
  useEffect(() => {
    if ((deliveryMode === "express" && !expressOn) || (deliveryMode === "same_day" && !sameDayOn)) {
      setDeliveryMode("scheduled");
      setDeliveryDate(tomorrow);
      setDeliverySlot("09:00-12:00");
    }
  }, [expressOn, sameDayOn, deliveryMode]);
  // A pack in the bag makes the whole order a 'tomorrow morning' delivery; the server enforces it too.
  const hasPacks = items.some((i) => !!i.combo_id);
  const packDate = packDeliveryDate();
  useEffect(() => {
    if (hasPacks) {
      setDeliveryMode("scheduled");
      setDeliveryDate(packDate);
      setDeliverySlot(PACK_SLOT);
    }
  }, [hasPacks, packDate]);

  const loadAddresses = () => {
    setAddressesLoading(true);
    setAddressLoadFailed(false);
    supabase
      .from("addresses")
      .select("*")
      .is("deleted_at", null)
      .order("is_default", { ascending: false })
      .then(({ data, error: loadErr }) => {
        if (loadErr) {
          // Without this the address card rendered completely empty (no
          // saved addresses AND no form), and Pay then complained about
          // fields the shopper couldn't see. Fall back to the entry form
          // and say why.
          setAddressLoadFailed(true);
          setAddingNew(true);
        } else if (data && data.length > 0) {
          setSavedAddresses(data as SavedAddress[]);
          const defaultAddr = data.find((a: any) => a.is_default);
          setSelectedAddressId(defaultAddr?.id || data[0].id);
          setAddingNew(false);
        } else {
          setAddingNew(true);
        }
      })
      .then(
        () => setAddressesLoading(false),
        () => {
          setAddressLoadFailed(true);
          setAddingNew(true);
          setAddressesLoading(false);
        }
      );
  };

  useEffect(loadAddresses, []);

  const subtotal = subtotalOf(items);
  // Bag coupons don't apply to a single Buy Now product.
  const coupon = useCoupon(subtotal, !buyNow);
  const discount = coupon.discount;
  const couponCode = coupon.code;
  const shippingFee = shippingFor(items);

  const packingFee = items.length > 0 ? PACKING_FEE : 0;
  const total = Math.max(0, subtotal - discount + shippingFee + packingFee);

  const loadRazorpayScript = () =>
    new Promise<boolean>((resolve) => {
      if (window.Razorpay) return resolve(true);
      const script = document.createElement("script");
      script.src = "https://checkout.razorpay.com/v1/checkout.js";
      script.onload = () => resolve(true);
      script.onerror = () => resolve(false);
      document.body.appendChild(script);
    });

  const handlePlaceOrder = async () => {
    setError(null);

    let addressId = selectedAddressId;
    let prefillName = "";
    let prefillPhone = "";

    if (addingNew || !addressId) {
      if (!address.full_name || isPhoneIncomplete(address.phone) || !address.line1 || !address.city || !address.state || !address.pincode || !address.district) {
        setError("Please fill in all required address fields");
        return;
      }
    }

    // A saved address with no map coordinates (saved before pins were required) gets the shared
    // location or a map pin now, and the coordinates are stored on it.
    if (!addingNew && addressId) {
      const chosen = savedAddresses.find((a) => a.id === addressId);
      if (chosen && (chosen.lat == null || chosen.lng == null)) {
        if (!effectivePin) {
          setError("Please pin your exact delivery location on the map.");
          setShowMap(true);
          return;
        }
        const { error: pinErr } = await supabase
          .from("addresses")
          .update({ lat: effectivePin.lat, lng: effectivePin.lng })
          .eq("id", addressId);
        if (pinErr) {
          setError("Couldn't save your pin. Please try again.");
          return;
        }
        setSavedAddresses((prev) => prev.map((a) => (a.id === addressId ? { ...a, lat: effectivePin.lat, lng: effectivePin.lng } : a)));
      }
    }

    if ((addingNew || !addressId) && !effectivePin) {
      setError("Please pin your exact delivery location on the map.");
      return;
    }

    setPlacing(true);
    try {
      if (addingNew || !addressId) {
        const { data: userData } = await supabase.auth.getUser();
        const { data: addressRow, error: addressErr } = await supabase
          .from("addresses")
          .insert({ ...address, lat: effectivePin?.lat ?? null, lng: effectivePin?.lng ?? null, user_id: userData.user?.id, is_default: savedAddresses.length === 0 })
          .select()
          .single();
        if (addressErr) throw addressErr;
        addressId = addressRow.id;
        prefillName = address.full_name;
        prefillPhone = address.phone;
        // From here on this IS a saved address. Switching to it now means a
        // retry (payment window closed, order call failed, …) reuses it
        // instead of inserting the same address again on every attempt.
        setSavedAddresses((prev) => [...prev, addressRow as SavedAddress]);
        setSelectedAddressId(addressRow.id);
        setAddingNew(false);
      } else {
        const chosen = savedAddresses.find((a) => a.id === addressId);
        prefillName = chosen?.full_name || "";
        prefillPhone = chosen?.phone || "";
      }

      const orderRes = await api.post("/orders", {
        address_id: addressId,
        // Only ids and quantities are sent. Titles, prices, the discount and
        // shipping are all recomputed by the backend from real data (it
        // ignores any figure sent from here), so this no longer sends them.
        items: items
          .filter((i) => !i.combo_id && i.product_id)
          .map((i) => ({
            product_id: i.product_id,
            quantity: i.quantity,
          })),
        packs: items
          .filter((i) => !!i.combo_id)
          .map((i) => ({ combo_id: i.combo_id, quantity: i.quantity })),
        coupon_code: couponCode,
        delivery_mode: hasPacks ? "scheduled" : deliveryMode,
        delivery_date: hasPacks ? packDate : deliveryDate,
        delivery_slot: hasPacks ? PACK_SLOT : deliverySlot,
        is_preorder: hasPacks || (deliveryMode === "scheduled" && deliveryDate > localToday),
      });

      const { order_id, razorpay_order_id, amount, currency, razorpay_key_id } = orderRes.data;

      const loaded = await loadRazorpayScript();
      if (!loaded) {
        setError("Could not load payment gateway. Check your connection and try again.");
        setPlacing(false);
        return;
      }

      let paymentStarted = false;
      const rzp = new window.Razorpay({
        key: razorpay_key_id,
        amount,
        currency,
        name: "DailyGrabs",
        description: "Order payment",
        order_id: razorpay_order_id,
        prefill: {
          name: prefillName,
          contact: prefillPhone,
        },
        theme: { color: "#15803D" },
        handler: async (response: any) => {
          paymentStarted = true;
          try {
            await api.post("/orders/verify-payment", {
              order_id,
              razorpay_order_id: response.razorpay_order_id,
              razorpay_payment_id: response.razorpay_payment_id,
              razorpay_signature: response.razorpay_signature,
            });
            await refreshCart();
            // The coupon was used up by this order; don't carry it into the
            // next basket.
            if (!buyNow) coupon.remove();
            navigate("/orders", { state: { justPlaced: true } });
          } catch (err: any) {
            setError(friendlyError(err, "We couldn't confirm your payment yet. If money was deducted, your order will appear in My Orders shortly — please check there before paying again."));
            setPlacing(false);
          }
        },
        modal: {
          ondismiss: () => {
            setPlacing(false);
            // Closing the window without paying left this order holding stock
            // for 15 minutes and counting toward the "3 unpaid orders" cap, so
            // three quick closes locked the shopper out. Give it back now. If a
            // payment is actually in flight the server handles it (late-payment
            // recovery), so this is safe either way.
            if (!paymentStarted) {
              api.post(`/orders/${order_id}/cancel`).catch(() => {});
            }
          },
        },
      });
      rzp.open();
    } catch (err: any) {
      const msg = err?.response?.data?.detail || err?.message || "Something went wrong placing your order";
      setError(msg);
      setPlacing(false);
    }
  };

  if (!buyNow && bagLoading && bagItems.length === 0) {
    return (
      <div className="flex h-[50vh] flex-col items-center justify-center gap-3" role="status">
        <Loader2 size={28} className="animate-spin text-pink" />
        <p className="font-body text-sm text-muted">Loading your cart…</p>
      </div>
    );
  }

  if (!buyNow && bagError && bagItems.length === 0) {
    return (
      <div className="mx-auto max-w-lg px-4 py-16 text-center" role="alert">
        <h1 className="mb-2 font-display text-xl font-bold text-ink">Couldn't load your cart</h1>
        <p className="mb-6 font-body text-sm text-muted">{bagError}</p>
        <button
          onClick={() => refreshCart()}
          className="rounded-full bg-pink px-6 py-2.5 font-body text-sm font-bold text-white"
        >
          Try again
        </button>
      </div>
    );
  }

  if (items.length === 0) {
    return (
      <div className="mx-auto max-w-lg px-4 py-16 text-center">
        <h1 className="mb-2 font-display text-xl font-bold text-ink">Your cart is empty</h1>
        <p className="mb-6 font-body text-sm text-muted">Add some items before checking out.</p>
        <button
          onClick={() => navigate("/")}
          className="rounded-full bg-pink px-6 py-2.5 font-body text-sm font-bold text-white"
        >
          Continue Shopping
        </button>
      </div>
    );
  }

  const orderSummary = (
    <div className="overflow-hidden rounded-card border border-border bg-white">
      <div className="border-b border-border px-4 py-3">
        <h2 className="font-display text-sm font-bold text-ink">Order Summary</h2>
      </div>

      <div className="max-h-72 space-y-3 overflow-y-auto px-4 py-4">
        {items.map((item) => {
          const img =
            item.products.product_images?.find((i) => i.is_primary)?.url ||
            item.products.product_images?.[0]?.url;
          return (
            <div key={item.id} className="flex gap-3">
              <div className="relative shrink-0">
                <img
                  src={img || "https://placehold.co/60x80/F7F6F3/15171C?text=Groceries"}
                  alt=""
                  className="h-16 w-12 rounded-md border border-border object-cover"
                />
                <span className="absolute -right-1.5 -top-1.5 flex h-4 w-4 items-center justify-center rounded-full bg-ink font-body text-[9px] font-bold text-white">
                  {item.quantity}
                </span>
              </div>
              <div className="min-w-0 flex-1">
                <p className="truncate font-body text-xs font-semibold text-ink">{item.products.title}</p>
                {item.products.pack_size && (
                  <p className="font-body text-[11px] text-muted">{item.products.pack_size}</p>
                )}
              </div>
              <p className="shrink-0 font-body text-xs font-semibold text-ink">
                ₹{(item.products.sale_price * item.quantity).toFixed(0)}
              </p>
            </div>
          );
        })}
      </div>

      <div className="space-y-2 border-t border-border px-4 py-4">
        <div className="flex justify-between font-body text-sm text-muted">
          <span>Subtotal</span>
          <span>₹{subtotal.toFixed(0)}</span>
        </div>
        {discount > 0 && (
          <div className="flex justify-between font-body text-sm text-pink">
            <span>Discount</span>
            <span>−₹{discount}</span>
          </div>
        )}
        <div className="flex justify-between font-body text-sm text-muted">
          <span>Shipping</span>
          {shippingFee > 0 ? (
            <span className="font-semibold text-ink">₹{shippingFee.toFixed(0)}</span>
          ) : (
            <span className="font-semibold text-teal">Free</span>
          )}
        </div>
        <div className="flex justify-between font-body text-sm text-muted">
          <span>Packing &amp; handling</span>
          <span className="font-semibold text-ink">₹{packingFee}</span>
        </div>
        <div className="flex justify-between border-t border-border pt-2 font-display text-base font-bold text-ink">
          <span>Total</span>
          <span>₹{total.toFixed(0)}</span>
        </div>
      </div>
    </div>
  );

  return (
    <div className="mx-auto max-w-[1800px] px-4 py-6">
      <h1 className="mb-5 font-display text-2xl font-bold text-ink">Checkout</h1>

      {buyNow && (
        <p className="mb-4 rounded-xl bg-panel p-3 font-body text-xs text-muted">
          You're buying this item on its own — your cart isn't affected.{" "}
          <button
            onClick={() => navigate("/cart")}
            className="font-semibold text-pink underline"
          >
            Go to cart instead
          </button>
        </p>
      )}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[1fr_360px]">
        <div className="space-y-5">
          {/* Delivery preference */}
          <div className="overflow-hidden rounded-2xl border border-border bg-white">
            <div className="flex items-center gap-2 border-b border-border px-4 py-3">
              <span className="flex h-5 w-5 items-center justify-center rounded-full bg-ink text-[11px] font-bold text-white">1</span>
              <h2 className="text-sm font-bold text-ink">When would you like it delivered?</h2>
            </div>
            {hasPacks ? (
              <div className="space-y-2 p-4">
                <p className="text-sm font-bold text-ink">
                  {new Date(packDate + "T00:00:00").toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long" })}, 9 AM to 12 PM
                </p>
                <p className="text-xs text-muted">{PACK_CUTOFF_NOTE}</p>
              </div>
            ) : (
            <div className="space-y-3 p-4">
              <div className="grid gap-2 sm:grid-cols-3">
                <button type="button" disabled={!expressOn} onClick={() => { setDeliveryMode("express"); setDeliveryDate(localToday); setDeliverySlot("within-4-hours"); }}
                  className={`rounded-xl border p-3 text-left disabled:cursor-not-allowed disabled:opacity-50 ${deliveryMode === "express" ? "border-emerald-700 bg-green-50" : "border-border"}`}>
                  <span className="block text-sm font-extrabold text-ink">Express</span>
                  <span className="mt-1 block text-[11px] text-muted">{expressOn ? "Target within 4 hours*" : "Not available right now"}</span>
                </button>
                <button type="button" onClick={() => { setDeliveryMode("same_day"); setDeliveryDate(localToday); setDeliverySlot(availableTodaySlots[0] || "09:00-12:00"); }}
                  disabled={!sameDayOn}
                  className={`rounded-xl border p-3 text-left disabled:cursor-not-allowed disabled:opacity-50 ${deliveryMode === "same_day" ? "border-emerald-700 bg-green-50" : "border-border"}`}>
                  <span className="block text-sm font-extrabold text-ink">Same day</span>
                  <span className="mt-1 block text-[11px] text-muted">{!switches.same_day ? "Not available right now" : availableTodaySlots.length ? "Choose an available slot" : "No slots left today"}</span>
                </button>
                <button type="button" disabled={!scheduledOn} onClick={() => { setDeliveryMode("scheduled"); setDeliveryDate(tomorrow); setDeliverySlot("09:00-12:00"); }}
                  className={`rounded-xl border p-3 text-left disabled:cursor-not-allowed disabled:opacity-50 ${deliveryMode === "scheduled" ? "border-emerald-700 bg-green-50" : "border-border"}`}>
                  <span className="block text-sm font-extrabold text-ink">Schedule / preorder</span>
                  <span className="mt-1 block text-[11px] text-muted">{scheduledOn ? "From tomorrow" : "Paused right now"}</span>
                </button>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="block text-xs font-semibold text-muted">
                  Delivery date
                  <input type="date" min={deliveryMode === "scheduled" ? tomorrow : localToday} value={deliveryDate}
                    disabled={deliveryMode !== "scheduled"}
                    onChange={(e) => setDeliveryDate(e.target.value)}
                    className="mt-1.5 w-full rounded-xl border border-border bg-white px-3 py-2.5 text-sm text-ink disabled:bg-panel" />
                </label>
                <label className="block text-xs font-semibold text-muted">
                  Delivery slot
                  <select value={deliverySlot} onChange={(e) => setDeliverySlot(e.target.value)}
                    disabled={deliveryMode === "express"}
                    className="mt-1.5 w-full rounded-xl border border-border bg-white px-3 py-2.5 text-sm text-ink disabled:bg-panel">
                    {(deliveryMode === "same_day" ? availableTodaySlots : allDeliverySlots).map((slot) =>
                      <option key={slot} value={slot}>{slot.replace("-", " – ")}</option>)}
                  </select>
                </label>
              </div>
              <p className="text-[11px] leading-relaxed text-muted">
                Pay now and your order is delivered fresh tomorrow at the earliest. Express and same-day delivery are offered only where DailyGrabs has switched them on for your area. *Express is a delivery request, subject to stock and local delivery capacity.
              </p>
            </div>
            )}
          </div>

          <MapPinPicker
            isOpen={showMap}
            start={effectivePin}
            accuracy={null}
            onClose={() => setShowMap(false)}
            onConfirm={async (point) => {
              setPin(point);
              setShowMap(false);
            }}
          />

          {/* Delivery address */}
          <div className="overflow-hidden rounded-card border border-border bg-white">
            <div className="flex items-center gap-2 border-b border-border px-4 py-3">
              <span className="flex h-5 w-5 items-center justify-center rounded-full bg-ink font-body text-[11px] font-bold text-white">
                2
              </span>
              <h2 className="font-display text-sm font-bold text-ink">Delivery Address</h2>
            </div>

            <div className="p-4">
              {addressesLoading && (
                <p className="flex items-center gap-2 font-body text-sm text-muted" role="status">
                  <Loader2 size={14} className="animate-spin" /> Loading your saved addresses…
                </p>
              )}

              {addressLoadFailed && !addressesLoading && (
                <p className="mb-3 bg-red-50 p-3 font-body text-xs text-red-700" role="alert">
                  We couldn't load your saved addresses, so enter one below.{" "}
                  <button onClick={loadAddresses} className="font-semibold underline">
                    Try again
                  </button>
                </p>
              )}

              {!addressesLoading && savedAddresses.length > 0 && !addingNew && (
                <div className="space-y-2">
                  {savedAddresses.map((a) => (
                    <label
                      key={a.id}
                      className={`block cursor-pointer rounded-xl border p-3 transition-colors ${
                        selectedAddressId === a.id ? "border-pink bg-pink/5" : "border-border bg-white"
                      }`}
                    >
                      <div className="flex items-start gap-3">
                        <input
                          type="radio"
                          checked={selectedAddressId === a.id}
                          onChange={() => setSelectedAddressId(a.id)}
                          className="mt-1 accent-pink"
                        />
                        <div className="min-w-0 flex-1 font-body text-sm">
                          <p className="font-semibold text-ink">{a.full_name} · {a.phone}</p>
                          <p className="text-muted">
                            {a.line1}{a.line2 ? `, ${a.line2}` : ""}, {a.city}, {a.state} {a.pincode}
                          </p>
                        </div>
                      </div>
                    </label>
                  ))}
                  <button
                    type="button"
                    onClick={() => setAddingNew(true)}
                    className="font-body text-xs font-semibold text-pink underline"
                  >
                    + Use a different address
                  </button>
                </div>
              )}

              {!addressesLoading && addingNew && (
                <div className="space-y-3">
                  {savedAddresses.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setAddingNew(false)}
                      className="font-body text-xs font-semibold text-pink underline"
                    >
                      ← Use a saved address instead
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setShowMap(true)}
                    className={`w-full rounded-xl border px-3 py-2.5 font-body text-sm font-semibold ${effectivePin ? "border-emerald-700 bg-green-50 text-green-800" : "border-pink text-pink"}`}
                  >
                    {effectivePin ? "Location pinned · change pin" : "Pin exact delivery location on map *"}
                  </button>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <input
                      placeholder="Full name *"
                      aria-label="Full name"
                      value={address.full_name}
                      onChange={(e) => setAddress({ ...address, full_name: e.target.value })}
                      className="w-full rounded-xl border border-border px-3 py-2.5 font-body text-base outline-none focus:border-ink md:text-sm"
                    />
                    <PhoneInput
                      required
                      variant="square"
                      value={address.phone}
                      onChange={(phone) => setAddress({ ...address, phone })}
                    />
                  </div>
                  <input
                    placeholder="Address line 1 *"
                      aria-label="Address line 1"
                    value={address.line1}
                    onChange={(e) => setAddress({ ...address, line1: e.target.value })}
                    className="w-full rounded-xl border border-border px-3 py-2.5 font-body text-base outline-none focus:border-ink md:text-sm"
                  />
                  <input
                    placeholder="Address line 2 (optional)"
                      aria-label="Address line 2 (optional)"
                    value={address.line2}
                    onChange={(e) => setAddress({ ...address, line2: e.target.value })}
                    className="w-full rounded-xl border border-border px-3 py-2.5 font-body text-base outline-none focus:border-ink md:text-sm"
                  />
                  <input
                    placeholder="City *"
                      aria-label="City"
                    value={address.city}
                    onChange={(e) => setAddress({ ...address, city: e.target.value })}
                    className="w-full rounded-xl border border-border px-3 py-2.5 font-body text-base outline-none focus:border-ink md:text-sm"
                  />
                  <LocationFields
                    variant="square"
                    values={{
                      country: address.country,
                      state: address.state,
                      district: address.district,
                      pincode: address.pincode,
                    }}
                    onChange={(patch) => setAddress((a) => ({ ...a, ...patch }))}
                    onCityAutoFill={(city) => setAddress((a) => (a.city.trim() ? a : { ...a, city }))}
                  />
                </div>
              )}
            </div>
          </div>

          {/* Payment */}
          <div className="overflow-hidden rounded-card border border-border bg-white">
            <div className="flex items-center gap-2 border-b border-border px-4 py-3">
              <span className="flex h-5 w-5 items-center justify-center rounded-full bg-ink font-body text-[11px] font-bold text-white">
                3
              </span>
              <h2 className="font-display text-sm font-bold text-ink">Payment</h2>
            </div>
            <div className="flex items-start gap-3 p-4">
              <ShieldCheck size={18} className="mt-0.5 shrink-0 text-teal" />
              <div>
                <p className="font-body text-sm font-semibold text-ink">
                  UPI, Cards, Netbanking &amp; Paytm — via Razorpay
                </p>
                <p className="mt-0.5 font-body text-xs text-muted">
                  You'll choose your exact payment method in the next step, on Razorpay's secure
                  checkout window. We never see or store your card or UPI details.
                </p>
              </div>
            </div>
          </div>

          {/* Order review — mobile only, desktop shows it in the sticky side column */}
          <div className="lg:hidden">{orderSummary}</div>

          {!buyNow && !couponCode && coupon.message && (
            <p className="rounded-xl bg-panel p-3 font-body text-xs text-muted" role="status">
              Your coupon was removed: {coupon.message}
            </p>
          )}

          {error && (
            <div className="flex items-start gap-2 bg-red-50 p-3" role="alert">
              <AlertCircle size={16} className="mt-0.5 shrink-0 text-red-700" />
              <p className="font-body text-sm text-red-700">{error}</p>
            </div>
          )}

          {hasPacks && <p className="rounded-lg bg-green-50 p-3 text-xs font-semibold text-green-800">{PACK_CUTOFF_NOTE}</p>}
          {subtotal < MIN_ORDER_VALUE && items.length > 0 && (
            <p role="status" className="rounded-lg bg-amber-50 px-3 py-2 font-body text-sm text-amber-900">
              Minimum order is ₹{MIN_ORDER_VALUE}. Add ₹{(MIN_ORDER_VALUE - subtotal).toFixed(0)} more to continue.
            </p>
          )}
          {subtotal >= MIN_ORDER_VALUE && subtotal < FREE_DELIVERY_MIN && items.length > 0 && (
            <p className="font-body text-xs text-muted">
              Add ₹{(FREE_DELIVERY_MIN - subtotal).toFixed(0)} more for free delivery (otherwise ₹{DELIVERY_FEE}).
            </p>
          )}
          <button
            onClick={handlePlaceOrder}
            disabled={placing || items.length === 0 || subtotal < MIN_ORDER_VALUE}
            className="flex w-full items-center justify-center gap-2 rounded-full bg-brand-yellow py-3.5 font-body text-sm font-bold text-brand-ink hover:bg-brand-yellow-hover disabled:opacity-50"
          >
            {placing ? (
              <>
                <Loader2 size={16} className="animate-spin" />
                Processing...
              </>
            ) : (
              `Pay ₹${total.toFixed(0)}`
            )}
          </button>
        </div>

        {/* Sticky order review — desktop only */}
        <div className="hidden lg:block">
          <div className="sticky top-24">{orderSummary}</div>
        </div>
      </div>
    </div>
  );
}
