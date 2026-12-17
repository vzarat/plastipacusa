"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ChevronDown, Loader2 } from "lucide-react";
import { CheckoutTrustFooter } from "@/components/checkout/CheckoutTrustFooter";
import { DecemberYearEndOrderNotice } from "@/components/checkout/DecemberYearEndOrderNotice";
import { toast } from "sonner";
import { presentPackageLabel } from "@/lib/products";
import { formatBoxPriceEquation, handCartQuote } from "@/lib/pricing";
import { CheckoutCartStep } from "@/components/checkout/CheckoutCartStep";
import { CheckoutPaymentStep } from "@/components/checkout/CheckoutPaymentStep";
import type { CommercialCreditAccount } from "@/components/checkout/CommercialCreditCheckout";
import { ShipmentOriginSummary } from "@/components/checkout/ShipmentOriginSummary";
import { CheckoutAddressStep } from "@/components/checkout/CheckoutAddressStep";
import { CheckoutShippingMethodStep } from "@/components/checkout/CheckoutShippingMethodStep";
import { CheckoutSessionExpiredModal } from "@/components/checkout/CheckoutSessionExpiredModal";
import {
  CheckoutStateProvider,
  useCheckoutState,
} from "@/components/checkout/CheckoutStateContext";
import {
  CheckoutStepper,
  type CheckoutStepId,
} from "@/components/checkout/CheckoutStepper";
import { Button } from "@/components/ui/button";
import { TaxExemptionInformationButton } from "@/components/checkout/TaxExemptionModal";
import { useCartStore } from "@/lib/store/useCartStore";
import { calculateOrderTotal } from "@/lib/sales-tax";
import { formatCurrency } from "@/lib/utils";
import { formatPackageWeightLbs } from "@/lib/package-weight";
import { createClient } from "@/lib/supabase/client";
import { useCheckoutInactivity } from "@/hooks/useCheckoutInactivity";
import { savedAddressToCheckout } from "@/lib/saved-shipping-address";
import {
  EMPTY_CHECKOUT_SHIPPING,
  clearCheckoutShipping,
  persistCheckoutShipping,
  validateCheckoutShipping,
  type CheckoutShippingAddress,
} from "@/lib/shipping-address";
import { blocksCardStep } from "@/lib/shipping/quote-window";
import { pixelItemFromCart, trackInitiateCheckout } from "@/lib/meta-pixel";
import { trackCartFunnelEvent } from "@/lib/cart-sessions/funnel-client";
import { writeStoredCartContact } from "@/lib/cart-sessions/client";
import { countCartPallets } from "@/lib/shipping-method";
import { applyMetaCheckoutQuery } from "@/lib/apply-meta-checkout";
import { parseMetaProducts } from "@/lib/meta-checkout";
import { checkoutLoginPath, readMetaCheckoutQuery, rememberMetaCheckoutQuery } from "@/lib/meta-checkout-storage";

const EXPIRED_QUOTE = "This shipping quote expired. Review the updated price before paying.";

export function CheckoutPageClient({
  taxExempt = false,
  creditAccount = null,
}: {
  taxExempt?: boolean;
  creditAccount?: CommercialCreditAccount | null;
}) {
  return (
    <CheckoutStateProvider>
      <CheckoutPageInner taxExempt={taxExempt} creditAccount={creditAccount} />
    </CheckoutStateProvider>
  );
}

function CheckoutPageInner({
  taxExempt,
  creditAccount,
}: {
  taxExempt: boolean;
  creditAccount: CommercialCreditAccount | null;
}) {
  const router = useRouter();
  const [step, setStep] = useState<CheckoutStepId>(1);
  const [furthestStep, setFurthestStep] = useState<CheckoutStepId>(1);
  const [summaryOpen, setSummaryOpen] = useState(false);
  const [quoteNow, setQuoteNow] = useState(() => Date.now());
  const [shippingSeen, setShippingSeen] = useState(false);

  const items = useCartStore((state) => state.items);
  const getSubtotal = useCartStore((state) => state.getSubtotal);
  const getDiscountAmount = useCartStore((state) => state.getDiscountAmount);
  const appliedCoupon = useCartStore((state) => state.appliedCoupon);
  const getTotalWeight = useCartStore((state) => state.getTotalWeight);
  const clearCart = useCartStore((state) => state.clearCart);

  const [agreedToPolicies, setAgreedToPolicies] = useState(false);
  const [checkoutEmail, setCheckoutEmail] = useState("");
  const [shipping, setShipping] = useState<CheckoutShippingAddress>(
    EMPTY_CHECKOUT_SHIPPING
  );
  const [authChecking, setAuthChecking] = useState(true);
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [cartReady, setCartReady] = useState(
    () => useCartStore.persist.hasHydrated()
  );
  const emptyCartRedirected = useRef(false);
  const checkoutTracked = useRef(false);
  const [metaReady, setMetaReady] = useState(false);
  const {
    selectedAddress,
    setSelectedAddress,
    setDeliveryMethod,
    setSelectedShippingOption,
    setShipmentWeightLbs,
    setShipmentDimensions,
    setShipmentWeightDetail,
    selectedShippingOption,
    shipmentWeightLbs,
    shipmentDimensions,
    shipmentWeightDetail,
    taxExemptRequested,
    setTaxExemptRequested,
  } = useCheckoutState();
  const { isSessionExpired, setIsSessionExpired } = useCheckoutInactivity();
  const [restartingCheckout, setRestartingCheckout] = useState(false);

  useEffect(() => {
    const openDestination = () => {
      setStep(2);
      setFurthestStep((current) => (current < 2 ? 2 : current));
    };
    if (sessionStorage.getItem("plastipac_mobile_tour_focus") === "destination") {
      openDestination();
    }
    sessionStorage.removeItem("plastipac_mobile_tour_focus");
    const onFocus = (event: Event) => {
      if ((event as CustomEvent<string>).detail === "destination") openDestination();
    };
    window.addEventListener("plastipac:mobile-tour-focus", onFocus);
    return () => window.removeEventListener("plastipac:mobile-tour-focus", onFocus);
  }, []);

  useEffect(() => {
    if (useCartStore.persist.hasHydrated()) {
      setCartReady(true);
    }
    return useCartStore.persist.onFinishHydration(() => {
      setCartReady(true);
    });
  }, []);

  useEffect(() => {
    if (!cartReady || checkoutTracked.current || items.length === 0) return;
    checkoutTracked.current = true;
    const cartValueUsd = getSubtotal();
    const palletCount = countCartPallets(items);
    trackInitiateCheckout({
      cartSubtotal: cartValueUsd,
      currency: "USD",
      itemsCount: items.reduce((count, item) => count + item.quantity, 0),
      items: items.map((item) => pixelItemFromCart(item)),
    });
    trackCartFunnelEvent({
      eventName: "checkout_started",
      cartValueUsd,
      palletCount,
      metadata: { itemsCount: items.length },
    });
  }, [cartReady, items, getSubtotal]);

  useEffect(() => {
    if (!selectedAddress) return;
    writeStoredCartContact({
      contactName: selectedAddress.fullName || "",
      companyName: selectedAddress.companyName || "",
      phone: selectedAddress.phone || "",
      shippingZip: selectedAddress.postalCode || "",
      shippingCity: selectedAddress.city || "",
      shippingState: selectedAddress.state || "",
    });
  }, [selectedAddress]);

  useEffect(() => {
    let cancelled = false;
    const params = new URLSearchParams(window.location.search);
    const urlProducts = params.get("products");
    if (urlProducts && !parseMetaProducts(urlProducts)) {
      useCartStore.getState().closeDrawer();
      router.replace("/catalog");
      return;
    }
    if (urlProducts) rememberMetaCheckoutQuery(urlProducts, params.get("coupon"));
    const pending = readMetaCheckoutQuery();
    if (!pending) {
      setMetaReady(true);
      return;
    }
    void applyMetaCheckoutQuery(pending.products, pending.coupon).then((ok) => {
      if (cancelled) return;
      setMetaReady(true);
      if (ok) router.replace("/checkout");
    });
    return () => {
      cancelled = true;
    };
  }, [router]);

  useEffect(() => {
    if (!cartReady || !metaReady || authChecking || !isAuthenticated) return;
    if (new URLSearchParams(window.location.search).get("products")) return;
    if (readMetaCheckoutQuery()) return;
    if (items.length > 0 || emptyCartRedirected.current) return;
    emptyCartRedirected.current = true;
    toast("Your cart is empty.");
    router.replace("/products");
  }, [authChecking, cartReady, isAuthenticated, items.length, metaReady, router]);

  useEffect(() => {
    let cancelled = false;

    const verifySession = async () => {
      const params = new URLSearchParams(window.location.search);
      const products = params.get("products");
      if (products) rememberMetaCheckoutQuery(products, params.get("coupon"));
      setAuthChecking(true);
      try {
        const supabase = createClient();
        const {
          data: { user },
        } = await supabase.auth.getUser();

        if (cancelled) return;

        if (user?.id) {
          setIsAuthenticated(true);
          if (user.email) {
            setCheckoutEmail((prev) => prev || user.email || "");
          }
        } else {
          setIsAuthenticated(false);
          router.replace(checkoutLoginPath());
        }
      } catch {
        if (!cancelled) setIsAuthenticated(false);
      } finally {
        if (!cancelled) setAuthChecking(false);
      }
    };

    void verifySession();
    return () => {
      cancelled = true;
    };
  }, [router]);

  useEffect(() => {
    if (step === 3) setShippingSeen(true);
  }, [step]);

  useEffect(() => {
    if (step !== 3) return;
    const timer = window.setInterval(() => setQuoteNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [step]);

  const itemCount = items.reduce((count, item) => count + item.quantity, 0);
  const subtotal = getSubtotal();
  const discountAmount = getDiscountAmount();
  const totalWeight = shipmentWeightLbs ?? getTotalWeight();
  const shippingEstimate = selectedShippingOption?.price ?? 0;
  const quote = calculateOrderTotal({
    subtotal,
    discount: discountAmount,
    shipping: shippingEstimate,
    taxExempt,
  });
  const [serverChargeTotal, setServerChargeTotal] = useState<number | null>(null);
  const total = step === 4 ? (serverChargeTotal ?? quote.total) : quote.total;

  const goToStep = (next: CheckoutStepId) => {
    if (next > furthestStep) return;
    if (
      next === 4 &&
      step !== 4 &&
      selectedShippingOption &&
      blocksCardStep(selectedShippingOption.expiresAt)
    ) {
      toast.error(EXPIRED_QUOTE);
      return;
    }
    if (next >= 3 && !selectedAddress) {
      toast.error("Select or add a shipping address before continuing.");
      setStep(2);
      return;
    }
    if (next >= 3 && selectedAddress) {
      const mapped = savedAddressToCheckout(selectedAddress);
      const shippingError = validateCheckoutShipping(mapped);
      if (shippingError) {
        toast.error(shippingError);
        setStep(2);
        return;
      }
      setShipping(mapped);
      persistCheckoutShipping(mapped);
    }
    setStep(next);
  };

  const proceedToShipping = () => {
    if (items.length === 0) return;
    setFurthestStep((current) => (current < 2 ? 2 : current));
    setStep(2);
  };

  const proceedToShippingMethod = () => {
    if (!selectedAddress) {
      toast.error("Select or add a shipping address before continuing.");
      return;
    }
    const mapped = savedAddressToCheckout(selectedAddress);
    const shippingError = validateCheckoutShipping(mapped);
    if (shippingError) {
      toast.error(shippingError);
      return;
    }
    setShipping(mapped);
    persistCheckoutShipping(mapped);
    setFurthestStep((current) => (current < 3 ? 3 : current));
    setStep(3);
  };

  const restartCheckout = async () => {
    if (restartingCheckout) return;
    setRestartingCheckout(true);
    clearCheckoutShipping();
    setSelectedAddress(null);
    setDeliveryMethod("ground");
    setSelectedShippingOption(null);
    setShipmentWeightLbs(null);
    setShipmentDimensions([]);
    setShipmentWeightDetail([]);
    setTaxExemptRequested(false);
    setAgreedToPolicies(false);
    setShipping(EMPTY_CHECKOUT_SHIPPING);
    setStep(1);
    setFurthestStep(1);
    setSummaryOpen(false);

    try {
      const supabase = createClient();
      const { data, error } = await supabase.auth.refreshSession();
      if (error || !data.session) {
        setIsSessionExpired(false);
        router.replace(checkoutLoginPath());
        return;
      }
      if (data.session.user.email) {
        setCheckoutEmail(data.session.user.email);
      }
      setIsSessionExpired(false);
      router.replace("/checkout?step=cart");
    } catch {
      setIsSessionExpired(false);
      router.replace(checkoutLoginPath());
    } finally {
      setRestartingCheckout(false);
    }
  };

  const proceedToPayment = () => {
    if (!selectedAddress) {
      toast.error("Select a shipping address before payment.");
      setStep(2);
      return;
    }
    if (!selectedShippingOption) {
      toast.error("Choose a delivery method before payment.");
      return;
    }
    if (blocksCardStep(selectedShippingOption.expiresAt)) {
      toast.error(EXPIRED_QUOTE);
      return;
    }
    setFurthestStep((current) => (current < 4 ? 4 : current));
    setStep(4);
  };

  if (authChecking || !isAuthenticated) {
    return (
      <>
        <main className="mx-auto flex min-h-[50vh] max-w-4xl items-center justify-center px-6 py-16">
          <div className="flex items-center gap-2 text-sm text-slate-600">
            <Loader2 className="h-4 w-4 animate-spin text-sky-600" />
            Verifying session…
          </div>
        </main>
        <CheckoutSessionExpiredModal
          open={isSessionExpired}
          onRestart={() => void restartCheckout()}
          restarting={restartingCheckout}
        />
      </>
    );
  }

  const continueCheckout = () => {
    if (step === 1) {
      proceedToShipping();
      return;
    }
    if (step === 2) {
      proceedToShippingMethod();
      return;
    }
    if (step === 3) {
      proceedToPayment();
      return;
    }
    document.getElementById("checkout-stripe-pay")?.click();
  };

  const mobileActionDisabled =
    (step === 1 && items.length === 0) ||
    ((step === 2 || step === 3) && !selectedAddress) ||
    (step === 3 &&
      (!selectedShippingOption || blocksCardStep(selectedShippingOption.expiresAt, quoteNow))) ||
    (step === 4 && !agreedToPolicies);

  if (!cartReady || !metaReady) {
    return (
      <main className="flex min-h-[50vh] items-center justify-center px-6">
        <p className="text-sm font-semibold text-slate-500">Preparing your checkout…</p>
      </main>
    );
  }

  return (
    <main className="mx-auto max-w-6xl px-4 pb-24 pt-8 sm:px-6 sm:pt-10 md:pb-10">
      <div className="mb-8 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <p className="text-sm font-bold uppercase tracking-[0.2em] text-sky-700">
            Checkout
          </p>
          <h1 className="mt-2 text-3xl font-black text-slate-900">
            Secure checkout
          </h1>
        </div>

        <Button asChild variant="outline" className="hidden sm:inline-flex">
          <Link href="/products">Back to catalog</Link>
        </Button>
      </div>

      <DecemberYearEndOrderNotice className="mb-6" />

      <div className="mb-8 rounded-3xl border border-slate-200 bg-white px-4 py-5 shadow-sm sm:px-6">
        <CheckoutStepper
          currentStep={step}
          furthestStep={furthestStep}
          onStepChange={goToStep}
        />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
        <div className="lg:col-span-7 rounded-3xl border border-slate-200 bg-white p-4 sm:p-6 shadow-sm">
          {step === 1 && (
            <CheckoutCartStep
              checkoutEmail={checkoutEmail}
              onProceed={proceedToShipping}
            />
          )}
          {step === 2 && (
            <CheckoutAddressStep
              onBack={() => setStep(1)}
              onProceed={proceedToShippingMethod}
            />
          )}
          {shippingSeen && (
            <div className={step === 3 ? undefined : "hidden"}>
              <CheckoutShippingMethodStep
                checkoutEmail={checkoutEmail}
                active={step === 3}
                onBack={() => setStep(2)}
                onProceed={proceedToPayment}
              />
            </div>
          )}
          {step === 4 && (
            <CheckoutPaymentStep
              agreedToPolicies={agreedToPolicies}
              onAgreedToPoliciesChange={setAgreedToPolicies}
              checkoutEmail={checkoutEmail}
              onCheckoutEmailChange={setCheckoutEmail}
              shipping={shipping}
              shippingAmount={shippingEstimate}
              orderTotal={total}
              creditAccount={creditAccount}
              onBack={() => setStep(3)}
              onEditAddress={() => setStep(2)}
              onEditMethod={() => setStep(3)}
              onServerTotal={setServerChargeTotal}
            />
          )}
        </div>

        <aside className="h-fit rounded-3xl border border-slate-200 bg-slate-50 p-4 shadow-sm sm:p-6 lg:sticky lg:top-6 lg:col-span-5">
          <button
            type="button"
            className="flex min-h-12 w-full items-center justify-between gap-3 text-left md:hidden"
            aria-expanded={summaryOpen}
            onClick={() => setSummaryOpen((open) => !open)}
          >
            <span className="text-sm font-bold text-slate-900">
              {`View Order Summary (${itemCount} items) - ${total == null ? "…" : formatCurrency(total)}`}
            </span>
            <ChevronDown
              className={`h-4 w-4 shrink-0 text-slate-500 transition-transform ${
                summaryOpen ? "rotate-180" : ""
              }`}
              aria-hidden
            />
          </button>

          <div className={summaryOpen ? "mt-4 md:mt-0" : "hidden md:block"}>
          <h2 className="hidden text-lg font-black text-slate-900 md:block">
            Order summary
          </h2>

          <div className="mt-6 space-y-4">
            {items.map((item) => (
              <div
                key={item.id}
                className="flex items-start justify-between gap-3 border-b border-slate-200 pb-4"
              >
                <div>
                  <p className="text-sm font-semibold text-slate-900">
                    {item.productName}
                  </p>
                  <p className="mt-1 text-xs text-slate-500">
                    {presentPackageLabel({
                      label: item.packageSize || item.pricingTier,
                      boxes: item.totalBoxes,
                      rolls: item.totalRolls || item.rollsPerBox,
                      application: item.application,
                    })}
                    {" · "}
                    {(() => {
                      const quote = handCartQuote(item);
                      return quote
                        ? formatBoxPriceEquation(quote.boxes, quote.unitBoxPrice)
                        : `${item.quantity} × ${formatCurrency(item.unitPrice)}`;
                    })()}
                  </p>
                </div>
                <p className="text-sm font-bold text-slate-900">
                  {formatCurrency(handCartQuote(item)?.total ?? item.totalPrice)}
                </p>
              </div>
            ))}
          </div>

          {(step === 3 || step === 4) && <ShipmentOriginSummary />}

          <div className="mt-6 space-y-3 border-t border-slate-200 pt-4 text-sm">
            {shipmentDimensions.length > 0 && (
              <div className="flex items-center justify-between text-slate-600">
                <span>Dimensions</span>
                <span className="text-right font-semibold text-slate-800">
                  {shipmentDimensions.join(", ")}
                </span>
              </div>
            )}
            <div className="flex items-start justify-between gap-3 text-slate-600">
              <span>Total Weight</span>
              <span className="text-right font-semibold text-slate-800">
                {shipmentWeightDetail.length > 0
                  ? shipmentWeightDetail.join("; ")
                  : totalWeight > 0
                    ? formatPackageWeightLbs(totalWeight)
                    : "0 lbs"}
              </span>
            </div>
            <div className="flex items-center justify-between text-slate-600">
              <span>Subtotal</span>
              <span className="font-semibold text-slate-800">
                {formatCurrency(subtotal)}
              </span>
            </div>
            {appliedCoupon && discountAmount > 0 && (
              <>
                <div className="flex items-center justify-between text-emerald-700 font-bold">
                  <span className="inline-flex items-center gap-1.5">
                    Discount
                    <span className="text-[10px] font-bold uppercase tracking-wide bg-emerald-100 text-emerald-800 px-1.5 py-0.5 rounded-md">
                      {appliedCoupon.code}
                    </span>
                  </span>
                  <span>- {formatCurrency(discountAmount)} USD</span>
                </div>
                <div className="rounded-xl bg-emerald-50 border border-emerald-200 px-3 py-2 text-xs font-bold text-emerald-800">
                  Total savings: {formatCurrency(discountAmount)} USD
                </div>
              </>
            )}
            {furthestStep >= 3 && (
            <div className="flex items-center justify-between text-slate-600" aria-live="polite">
              <span>Shipping</span>
              <span className="font-semibold text-slate-800">
                {selectedShippingOption
                  ? quote.shipping > 0
                    ? formatCurrency(quote.shipping)
                    : "$0.00"
                  : "—"}
              </span>
            </div>
            )}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-slate-600">
                <span>
                  {taxExempt
                    ? "Tax"
                    : furthestStep >= 3 && selectedShippingOption
                      ? `Tax (${(quote.taxRate * 100).toFixed(2)}%)`
                      : "Tax"}
                </span>
                <span className="font-semibold text-slate-800">
                  {furthestStep >= 3 && selectedShippingOption
                    ? formatCurrency(quote.tax)
                    : "—"}
                </span>
              </div>
              {furthestStep >= 3 && selectedShippingOption && !taxExempt && (
                <p className="text-[11px] text-slate-500">
                  Includes sales tax on merchandise and shipping.
                </p>
              )}
              {step === 4 && taxExemptRequested && (
                <p className="text-xs font-semibold text-emerald-700">
                  Sales tax stays on this order until the exemption is verified.
                </p>
              )}
              {step === 4 && (
                <TaxExemptionInformationButton
                  companyName={selectedAddress?.companyName}
                  registrationState={selectedAddress?.state}
                  customerEmail={checkoutEmail}
                  customerName={selectedAddress?.fullName}
                  shippingSummary={
                    selectedAddress
                      ? `${selectedAddress.city}, ${selectedAddress.state} ${selectedAddress.postalCode}`
                      : undefined
                  }
                  onSubmitted={() => setTaxExemptRequested(true)}
                />
              )}
            </div>
            <div className="flex items-center justify-between text-lg font-black text-slate-900">
              <span>Total</span>
              <span>{total == null ? "Calculating…" : formatCurrency(total)}</span>
            </div>
          </div>

          <CheckoutTrustFooter />

          <Button
            type="button"
            variant="outline"
            className="mt-4 h-12 w-full md:h-10"
            onClick={() => clearCart()}
          >
            Clear cart
          </Button>
          </div>
        </aside>
      </div>

      <div
        data-tour="tour-mobile-bar"
        className="fixed bottom-0 left-0 right-0 z-50 border-t bg-white p-4 shadow-lg md:hidden"
      >
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
              Total
            </p>
            <p className="truncate text-lg font-black text-slate-900">
              {total == null ? "…" : formatCurrency(total)}
            </p>
          </div>
          <Button
            type="button"
            variant="gradient"
            className="h-12 shrink-0 px-5"
            onClick={continueCheckout}
            disabled={mobileActionDisabled}
          >
            {step === 4
              ? "Pay with Stripe"
              : step === 3
                ? "Continue to Payment"
                : "Continue to Shipping"}
          </Button>
        </div>
      </div>
      <CheckoutSessionExpiredModal
        open={isSessionExpired}
        onRestart={() => void restartCheckout()}
        restarting={restartingCheckout}
      />
    </main>
  );
}
