import { getAppBaseUrl } from "@/lib/email";
import { buildSalesQuoteClassicPdfBuffer } from "./pdf-classic";
import { buildSalesQuotePdfBuffer } from "./pdf";
import { normalizeSalesQuotePdfTemplate } from "./types";
import type { SalesQuoteRecord } from "./types";

function acceptUrlForToken(token: string): string {
  return `${getAppBaseUrl()}/quotes/accept/${token}`;
}

export async function renderSalesQuotePdfBuffer(
  quote: SalesQuoteRecord
): Promise<Buffer> {
  const acceptUrl = acceptUrlForToken(quote.token);
  const template = normalizeSalesQuotePdfTemplate(quote.pdfTemplate);
  if (template === "classic") {
    return buildSalesQuoteClassicPdfBuffer({ quote, acceptUrl });
  }
  return buildSalesQuotePdfBuffer({ quote, acceptUrl });
}
