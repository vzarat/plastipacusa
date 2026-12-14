import { PDFDocument, type PDFImage } from "pdf-lib";
import { carrierLogoSources } from "@/lib/shipping/carrier-logo";
import type { SalesQuoteRecord } from "./types";

export function quoteHasCarrierSheet(quote: SalesQuoteRecord): boolean {
  const freightMode = quote.freightSummary?.mode || "none";
  return (
    freightMode === "warp_ltl" ||
    freightMode === "free_local" ||
    freightMode === "manual" ||
    Number(quote.shippingAmount || 0) > 0
  );
}

export function moneyUsd(amount: number): string {
  return `$ ${Number(amount || 0).toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function resolveCarrierQuoteFields(quote: SalesQuoteRecord) {
  const freight = quote.freightSummary || { mode: "none" as const, label: "" };
  const carrierName =
    freight.carrierName ||
    quote.shippingMethod ||
    freight.label ||
    "Carrier TBD";
  const serviceLabel =
    freight.mode === "free_local"
      ? "FREE LOCAL"
      : freight.mode === "manual"
        ? "MANUAL"
        : freight.label && freight.carrierName
          ? freight.label.replace(`${freight.carrierName} · `, "")
          : freight.label || "LTL";
  const freightAmount = Number(quote.shippingAmount || 0);
  const transit =
    freight.transitDays != null && Number.isFinite(freight.transitDays)
      ? `${freight.transitDays} day${freight.transitDays === 1 ? "" : "s"}`
      : "—";
  const destination =
    [
      quote.shippingZip ? `ZIP ${quote.shippingZip}` : null,
      quote.shippingCity || null,
      quote.shippingState || null,
    ]
      .filter(Boolean)
      .join(" · ") || "Destination TBD";

  return {
    freight,
    carrierName: String(carrierName),
    serviceLabel: String(serviceLabel),
    freightAmount,
    transit,
    destination,
  };
}

async function toPdfPngBytes(raw: Uint8Array): Promise<Uint8Array | null> {
  try {
    const sharp = (await import("sharp")).default;
    const png = await sharp(Buffer.from(raw))
      .resize({ width: 360, height: 120, fit: "inside", withoutEnlargement: true })
      .png()
      .toBuffer();
    return new Uint8Array(png);
  } catch {
    return null;
  }
}

export async function embedCarrierLogoImage(
  pdf: PDFDocument,
  carrierName: string
): Promise<PDFImage | null> {
  const sources = carrierLogoSources(undefined, carrierName);
  for (const url of sources) {
    try {
      const response = await fetch(url, {
        signal: AbortSignal.timeout(8_000),
      });
      if (!response.ok) continue;
      const contentType = String(
        response.headers.get("content-type") || ""
      ).toLowerCase();
      const bytes = new Uint8Array(await response.arrayBuffer());
      if (!bytes.length) continue;

      const lowerUrl = url.toLowerCase();
      const looksPng = contentType.includes("png") || lowerUrl.includes(".png");
      const looksJpg =
        contentType.includes("jpeg") ||
        contentType.includes("jpg") ||
        lowerUrl.includes(".jpg") ||
        lowerUrl.includes(".jpeg");

      if (looksPng) {
        try {
          return await pdf.embedPng(bytes);
        } catch {
          /* convert below */
        }
      }
      if (looksJpg) {
        try {
          return await pdf.embedJpg(bytes);
        } catch {
          /* convert below */
        }
      }

      const converted = await toPdfPngBytes(bytes);
      if (converted) {
        try {
          return await pdf.embedPng(converted);
        } catch {
          /* next source */
        }
      }
    } catch {
      /* next source */
    }
  }
  return null;
}
