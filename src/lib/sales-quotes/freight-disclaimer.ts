import type { SalesQuoteRecord } from "./types";

/** Shared freight language for PDF page 1, page 2, classic, and admin UI. */
export function quoteZipOnlyFreight(quote: SalesQuoteRecord): boolean {
  return (
    Boolean(quote.freightSummary?.zipOnlyEstimate) ||
    !String(quote.shippingCity || "").trim() ||
    !String(quote.shippingState || "").trim()
  );
}

/** Short lines for the letter template NOTE block (white on black). */
export function freightNoteLinesForLetter(quote: SalesQuoteRecord): string[] {
  const zipOnly = quoteZipOnlyFreight(quote);
  return [
    "Freight / carrier quote continues on page 2 in this same Carta style.",
    "The carrier is an independent third party (not Plastipac). We can work with another carrier;",
    "we only recommend the option returned by our ecommerce system via Warp.",
    ...(zipOnly
      ? [
          "Delivery address is not exact (ZIP-only / incomplete). Carrier and rate may change;",
          "any difference is the customer's responsibility — not Plastipac's.",
        ]
      : [
          "Final carrier/rate may still change at booking. Differences are not Plastipac's responsibility.",
        ]),
  ];
}

/** English body lines for the shared PDF carrier page disclaimer box. */
export function freightCarrierDisclaimerLines(quote: SalesQuoteRecord): string[] {
  const zipOnly = quoteZipOnlyFreight(quote);
  const lines = [
    "EXTERNAL CARRIER / WARP RECOMMENDATION",
    "The carrier shown is independent of Plastipac USA LLC — we do not operate that truck line.",
    "We can work with another carrier if you prefer. This option is only a recommendation from",
    "our ecommerce freight system (Warp LTL market rates).",
  ];
  if (zipOnly) {
    lines.push(
      "A specific street address was not provided. Without an exact delivery address the carrier",
      "and freight amount may vary once the full address is confirmed. Any difference is covered",
      "by the customer and does not run through Plastipac."
    );
  } else {
    lines.push(
      "Rates and available carriers may still change until booking. Differences are the customer's responsibility."
    );
  }
  return lines;
}
