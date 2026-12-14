import {
  PDFDocument,
  StandardFonts,
  rgb,
  type PDFFont,
  type PDFImage,
  type PDFPage,
} from "pdf-lib";
import {
  freightCarrierDisclaimerLines,
  quoteZipOnlyFreight,
} from "./freight-disclaimer";
import { QUOTE_LOGO_DATA_URI } from "./logo-data";
import {
  embedCarrierLogoImage,
  moneyUsd,
  quoteHasCarrierSheet,
  resolveCarrierQuoteFields,
} from "./pdf-carrier-shared";
import { quoteMerchandiseTotal } from "./totals";
import type { SalesQuoteRecord } from "./types";

const PAGE_WIDTH = 612;
const PAGE_HEIGHT = 792;
const MARGIN_X = 40;
const CONTENT_WIDTH = PAGE_WIDTH - MARGIN_X * 2;

const SLATE = rgb(0.06, 0.09, 0.16);
const MUTED = rgb(0.39, 0.45, 0.55);
const SKY = rgb(0.01, 0.41, 0.63);
const BORDER = rgb(0.8, 0.84, 0.88);
const ROW_BORDER = rgb(0.89, 0.91, 0.94);
const HEADER_BG = rgb(0.95, 0.96, 0.98);
const NOTICE_BG = rgb(0.97, 0.98, 0.99);

function money(amount: number): string {
  return `$${Number(amount || 0).toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function termsLabel(terms: string): string {
  return terms === "net_30"
    ? "Net 30 (approved credit)"
    : "Prepayment required";
}

function formatIssuedAt(iso?: string | null): string {
  const date = iso ? new Date(iso) : new Date();
  return date.toLocaleString("en-US", {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
    timeZoneName: "short",
  });
}

function formatValidUntil(iso: string): string {
  const date = new Date(iso);
  if (!Number.isFinite(date.getTime())) return iso || "—";
  return date.toLocaleDateString("en-US", {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

function logoBytes(): Uint8Array | null {
  const match = QUOTE_LOGO_DATA_URI.match(/^data:image\/png;base64,(.+)$/);
  if (!match?.[1]) return null;
  try {
    return Uint8Array.from(Buffer.from(match[1], "base64"));
  } catch {
    return null;
  }
}

function drawText(
  page: PDFPage,
  text: string,
  x: number,
  y: number,
  font: PDFFont,
  size: number,
  color = SLATE,
  options?: { maxWidth?: number; align?: "left" | "right" }
) {
  let value = text || "";
  if (options?.maxWidth) {
    while (
      value.length > 3 &&
      font.widthOfTextAtSize(value, size) > options.maxWidth
    ) {
      value = `${value.slice(0, -4)}…`;
    }
  }
  const width = font.widthOfTextAtSize(value, size);
  const drawX = options?.align === "right" ? x - width : x;
  page.drawText(value, { x: drawX, y, size, font, color });
  return width;
}

function wrapText(
  text: string,
  font: PDFFont,
  size: number,
  maxWidth: number
): string[] {
  const words = (text || "").split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const lines: string[] = [];
  let current = words[0];
  for (let i = 1; i < words.length; i += 1) {
    const next = `${current} ${words[i]}`;
    if (font.widthOfTextAtSize(next, size) <= maxWidth) current = next;
    else {
      lines.push(current);
      current = words[i];
    }
  }
  lines.push(current);
  return lines;
}

function lineDetail(line: SalesQuoteRecord["items"][number]): string {
  if (line.application === "machine") {
    return `${line.tierLabel} · ${line.rollsPerPackage} rolls`;
  }
  if (line.boxesPerPackage > 1) {
    return `${line.tierLabel} · ${line.boxesPerPackage} boxes`;
  }
  return `${line.tierLabel} · 1 box`;
}

/** Original blue sales-quote layout (pre–Centeno letter). */
export async function buildSalesQuoteClassicPdfBuffer(input: {
  quote: SalesQuoteRecord;
  acceptUrl: string;
  issuedAt?: string | null;
}): Promise<Buffer> {
  const { quote, acceptUrl } = input;
  const merchandiseTotal = quoteMerchandiseTotal(quote);
  const issuedSource =
    input.issuedAt || quote.sentAt || quote.updatedAt || quote.createdAt;
  const issuedLabel = formatIssuedAt(issuedSource);
  const validUntil = formatValidUntil(quote.validUntil);
  const issuedDateShort = (() => {
    const date = issuedSource ? new Date(issuedSource) : new Date();
    const dd = String(date.getDate()).padStart(2, "0");
    const mm = String(date.getMonth() + 1).padStart(2, "0");
    return `${dd}/${mm}/${date.getFullYear()}`;
  })();

  const pdf = await PDFDocument.create();
  pdf.setTitle(`${quote.quoteNumber} — Plastipac USA`);
  pdf.setAuthor("Plastipac USA");
  pdf.setSubject(
    `Sales quote for ${
      quote.companyName || quote.contactName || quote.phone || "prospect"
    }`
  );

  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);

  let logo = null as Awaited<ReturnType<typeof pdf.embedPng>> | null;
  const bytes = logoBytes();
  if (bytes) {
    try {
      logo = await pdf.embedPng(bytes);
    } catch {
      logo = null;
    }
  }

  const page = pdf.addPage([PAGE_WIDTH, PAGE_HEIGHT]);
  let y = PAGE_HEIGHT - 32;

  // Header
  if (logo) {
    const logoW = 168;
    const logoH = (logo.height / logo.width) * logoW;
    page.drawImage(logo, {
      x: MARGIN_X,
      y: y - logoH,
      width: logoW,
      height: logoH,
    });
    y -= logoH + 4;
  } else {
    drawText(page, "Plastipac USA", MARGIN_X, y - 16, bold, 18, SKY);
    y -= 22;
  }
  drawText(
    page,
    "Industrial stretch film · Manual & Automatic",
    MARGIN_X,
    y,
    font,
    8,
    MUTED
  );
  y -= 11;
  drawText(
    page,
    "contact@plastipacusa.com · plastipacusa.com",
    MARGIN_X,
    y,
    font,
    8,
    MUTED
  );

  const metaX = PAGE_WIDTH - MARGIN_X;
  let metaY = PAGE_HEIGHT - 40;
  drawText(page, "SALES QUOTE", metaX, metaY, bold, 13, SLATE, {
    align: "right",
  });
  metaY -= 14;
  drawText(page, quote.quoteNumber, metaX, metaY, font, 8, MUTED, {
    align: "right",
  });
  metaY -= 12;
  drawText(page, `Issued: ${issuedLabel}`, metaX, metaY, font, 8, MUTED, {
    align: "right",
    maxWidth: 210,
  });
  metaY -= 12;
  drawText(page, `Valid through ${validUntil}`, metaX, metaY, font, 8, MUTED, {
    align: "right",
  });
  metaY -= 12;
  drawText(
    page,
    termsLabel(quote.paymentTerms),
    metaX,
    metaY,
    font,
    8,
    MUTED,
    { align: "right" }
  );

  y = Math.min(y, metaY) - 14;
  page.drawLine({
    start: { x: MARGIN_X, y },
    end: { x: PAGE_WIDTH - MARGIN_X, y },
    thickness: 2,
    color: SKY,
  });
  y -= 18;

  // Prepared For / Quote Scope
  const colW = CONTENT_WIDTH / 2 - 8;
  drawText(page, "PREPARED FOR", MARGIN_X, y, bold, 9, SKY);
  drawText(page, "QUOTE SCOPE", MARGIN_X + colW + 16, y, bold, 9, SKY);
  y -= 14;

  const leftLines = [
    { text: quote.companyName || "—", bold: true, color: SLATE },
    { text: quote.contactName || "", bold: false, color: MUTED },
    { text: quote.email || "", bold: false, color: MUTED },
    { text: quote.phone || "", bold: false, color: MUTED },
    {
      text: [
        quote.shippingZip ? `Ship ZIP ${quote.shippingZip}` : null,
        quote.shippingCity || null,
        quote.shippingState || null,
      ]
        .filter(Boolean)
        .join(" · "),
      bold: false,
      color: MUTED,
    },
  ].filter((row) => row.text);

  const freightMode = quote.freightSummary?.mode || "none";
  const hasFreight =
    freightMode === "warp_ltl" ||
    freightMode === "free_local" ||
    freightMode === "manual" ||
    Number(quote.shippingAmount || 0) > 0;

  const rightLines = [
    {
      text: hasFreight
        ? "Merchandise + freight quote (see page 2 when attached)."
        : "Merchandise only — shipping and sales tax are calculated at checkout.",
      bold: false,
      color: MUTED,
    },
    {
      text: `Est. pallets: ${Number(quote.palletCount || 0).toFixed(2)}`,
      bold: false,
      color: MUTED,
    },
    Number(quote.weightLbs || 0) > 0
      ? {
          text: `Est. product weight: ${Number(quote.weightLbs || 0).toLocaleString("en-US")} lbs`,
          bold: false,
          color: MUTED,
        }
      : null,
  ].filter(Boolean) as Array<{ text: string; bold: boolean; color: typeof SLATE }>;

  let leftY = y;
  for (const row of leftLines) {
    drawText(
      page,
      row.text,
      MARGIN_X,
      leftY,
      row.bold ? bold : font,
      9,
      row.color,
      { maxWidth: colW }
    );
    leftY -= 12;
  }
  let rightY = y;
  for (const row of rightLines) {
    const wrapped = wrapText(row.text, font, 8, colW);
    for (const line of wrapped) {
      drawText(page, line, MARGIN_X + colW + 16, rightY, font, 8, row.color, {
        maxWidth: colW,
      });
      rightY -= 11;
    }
  }
  y = Math.min(leftY, rightY) - 10;

  // Line items
  drawText(page, "LINE ITEMS", MARGIN_X, y, bold, 9, SKY);
  y -= 8;

  const cols = {
    desc: { x: MARGIN_X, w: CONTENT_WIDTH * 0.42 },
    sku: { x: MARGIN_X + CONTENT_WIDTH * 0.42, w: CONTENT_WIDTH * 0.18 },
    qty: { x: MARGIN_X + CONTENT_WIDTH * 0.6, w: CONTENT_WIDTH * 0.1 },
    unit: { x: MARGIN_X + CONTENT_WIDTH * 0.7, w: CONTENT_WIDTH * 0.15 },
    total: { x: MARGIN_X + CONTENT_WIDTH * 0.85, w: CONTENT_WIDTH * 0.15 },
  };
  const headerH = 20;
  page.drawRectangle({
    x: MARGIN_X,
    y: y - headerH,
    width: CONTENT_WIDTH,
    height: headerH,
    color: HEADER_BG,
    borderColor: BORDER,
    borderWidth: 1,
  });
  drawText(page, "Description", cols.desc.x + 4, y - 13, bold, 8, SLATE);
  drawText(page, "SKU", cols.sku.x + 4, y - 13, bold, 8, SLATE);
  drawText(page, "Qty", cols.qty.x + cols.qty.w - 4, y - 13, bold, 8, SLATE, {
    align: "right",
  });
  drawText(page, "Unit", cols.unit.x + cols.unit.w - 4, y - 13, bold, 8, SLATE, {
    align: "right",
  });
  drawText(
    page,
    "Total",
    cols.total.x + cols.total.w - 4,
    y - 13,
    bold,
    8,
    SLATE,
    { align: "right" }
  );
  y -= headerH;

  for (const line of quote.items) {
    const title = line.productName || line.sku;
    const detail = lineDetail(line);
    const rowH = 28;
    if (y - rowH < 90) break;
    page.drawLine({
      start: { x: MARGIN_X, y },
      end: { x: PAGE_WIDTH - MARGIN_X, y },
      thickness: 0.75,
      color: ROW_BORDER,
    });
    drawText(page, title, cols.desc.x + 4, y - 12, font, 8, SLATE, {
      maxWidth: cols.desc.w - 8,
    });
    drawText(page, detail, cols.desc.x + 4, y - 22, font, 7.5, MUTED, {
      maxWidth: cols.desc.w - 8,
    });
    drawText(page, line.sku, cols.sku.x + 4, y - 12, font, 8, SLATE, {
      maxWidth: cols.sku.w - 8,
    });
    drawText(
      page,
      String(line.quantity),
      cols.qty.x + cols.qty.w - 4,
      y - 12,
      font,
      8,
      SLATE,
      { align: "right" }
    );
    drawText(
      page,
      money(line.unitPrice),
      cols.unit.x + cols.unit.w - 4,
      y - 12,
      font,
      8,
      SLATE,
      { align: "right" }
    );
    drawText(
      page,
      money(line.lineTotal),
      cols.total.x + cols.total.w - 4,
      y - 12,
      font,
      8,
      SLATE,
      { align: "right" }
    );
    y -= rowH;
  }
  page.drawLine({
    start: { x: MARGIN_X, y },
    end: { x: PAGE_WIDTH - MARGIN_X, y },
    thickness: 0.75,
    color: ROW_BORDER,
  });
  y -= 16;

  // Totals box
  const boxW = 210;
  const boxX = PAGE_WIDTH - MARGIN_X - boxW;
  const totalsRows: Array<{ label: string; value: string; strong?: boolean }> = [
    { label: "Subtotal", value: money(quote.subtotal) },
  ];
  if (quote.discountAmount > 0) {
    totalsRows.push({
      label: "Discount",
      value: `-${money(quote.discountAmount)}`,
    });
  }
  totalsRows.push({
    label: "Quote total (USD)",
    value: money(merchandiseTotal),
    strong: true,
  });
  const boxH = 12 + totalsRows.length * 14 + (quote.discountAmount > 0 ? 6 : 0);
  page.drawRectangle({
    x: boxX,
    y: y - boxH,
    width: boxW,
    height: boxH,
    borderColor: BORDER,
    borderWidth: 1,
  });
  let tY = y - 14;
  for (const row of totalsRows) {
    if (row.strong) {
      page.drawLine({
        start: { x: boxX + 8, y: tY + 8 },
        end: { x: boxX + boxW - 8, y: tY + 8 },
        thickness: 0.75,
        color: rgb(0.58, 0.64, 0.72),
      });
      tY -= 4;
    }
    drawText(
      page,
      row.label,
      boxX + 10,
      tY,
      row.strong ? bold : font,
      9,
      SLATE
    );
    drawText(
      page,
      row.value,
      boxX + boxW - 10,
      tY,
      row.strong ? bold : font,
      9,
      SLATE,
      { align: "right" }
    );
    tY -= 14;
  }
  y -= boxH + 14;

  // Notice — same freight language as letter template when carrier is attached
  const noticeLines = hasFreight
    ? [
        "Freight / carrier quote continues on page 2 in this same Clásica style.",
        ...freightCarrierDisclaimerLines(quote).slice(1),
      ]
    : [
        "Product pricing only. Sales tax and shipping are calculated at checkout.",
        "Freight is quoted through multiple carriers on our site, so rates depend on",
        "destination and the service you select.",
      ];
  const noticeWrapped: string[] = [];
  for (const line of noticeLines) {
    noticeWrapped.push(...wrapText(line, font, 7.5, CONTENT_WIDTH - 18));
  }
  const noticeH = 28 + noticeWrapped.length * 10;
  page.drawRectangle({
    x: MARGIN_X,
    y: y - noticeH,
    width: CONTENT_WIDTH,
    height: noticeH,
    color: NOTICE_BG,
    borderColor: ROW_BORDER,
    borderWidth: 1,
  });
  drawText(page, "Shipping & tax / carrier", MARGIN_X + 9, y - 14, bold, 8, SKY);
  let nY = y - 26;
  for (const line of noticeWrapped) {
    drawText(page, line, MARGIN_X + 9, nY, font, 7.5, MUTED, {
      maxWidth: CONTENT_WIDTH - 18,
    });
    nY -= 10;
  }
  y -= noticeH + 12;

  if (quote.notes?.trim()) {
    drawText(page, "NOTES", MARGIN_X, y, bold, 9, SKY);
    y -= 12;
    for (const line of wrapText(quote.notes.trim(), font, 8, CONTENT_WIDTH)) {
      if (y < 70) break;
      drawText(page, line, MARGIN_X, y, font, 8, SLATE);
      y -= 11;
    }
  }

  // Footer
  page.drawLine({
    start: { x: MARGIN_X, y: 42 },
    end: { x: PAGE_WIDTH - MARGIN_X, y: 42 },
    thickness: 0.75,
    color: ROW_BORDER,
  });
  drawText(page, `Accept online: ${acceptUrl}`, MARGIN_X, 30, font, 7.5, MUTED, {
    maxWidth: CONTENT_WIDTH,
  });
  drawText(
    page,
    "Prices in USD. This document is a sales quotation, not an invoice.",
    MARGIN_X,
    18,
    font,
    7.5,
    MUTED,
    { maxWidth: CONTENT_WIDTH }
  );

  if (quoteHasCarrierSheet(quote)) {
    await appendClassicCarrierPage({
      pdf,
      quote,
      font,
      bold,
      logo,
      issuedDate: issuedDateShort,
      merchandiseTotal,
    });
  }

  const pdfBytes = await pdf.save();
  return Buffer.from(pdfBytes);
}

/** Classic-template freight page — blue header / slate table to match page 1. */
async function appendClassicCarrierPage(input: {
  pdf: PDFDocument;
  quote: SalesQuoteRecord;
  font: PDFFont;
  bold: PDFFont;
  logo: PDFImage | null;
  issuedDate: string;
  merchandiseTotal: number;
}) {
  const { pdf, quote, font, bold, logo, issuedDate, merchandiseTotal } = input;
  const page = pdf.addPage([PAGE_WIDTH, PAGE_HEIGHT]);
  let y = PAGE_HEIGHT - 32;

  if (logo) {
    const logoW = 168;
    const logoH = (logo.height / logo.width) * logoW;
    page.drawImage(logo, {
      x: MARGIN_X,
      y: y - logoH,
      width: logoW,
      height: logoH,
    });
    y -= logoH + 4;
  } else {
    drawText(page, "Plastipac USA", MARGIN_X, y - 16, bold, 18, SKY);
    y -= 22;
  }
  drawText(
    page,
    "Industrial stretch film · Manual & Automatic",
    MARGIN_X,
    y,
    font,
    8,
    MUTED
  );
  y -= 11;
  drawText(
    page,
    "contact@plastipacusa.com · plastipacusa.com",
    MARGIN_X,
    y,
    font,
    8,
    MUTED
  );

  const metaX = PAGE_WIDTH - MARGIN_X;
  let metaY = PAGE_HEIGHT - 40;
  drawText(page, "FREIGHT / CARRIER", metaX, metaY, bold, 13, SLATE, {
    align: "right",
  });
  metaY -= 14;
  drawText(page, quote.quoteNumber, metaX, metaY, font, 8, MUTED, {
    align: "right",
  });
  metaY -= 12;
  drawText(page, `Issued: ${issuedDate}`, metaX, metaY, font, 8, MUTED, {
    align: "right",
  });
  metaY -= 12;
  drawText(page, "Clásica template · page 2", metaX, metaY, font, 8, MUTED, {
    align: "right",
  });

  y = Math.min(y, metaY) - 14;
  page.drawLine({
    start: { x: MARGIN_X, y },
    end: { x: PAGE_WIDTH - MARGIN_X, y },
    thickness: 2,
    color: SKY,
  });
  y -= 18;

  const {
    freight,
    carrierName,
    serviceLabel,
    freightAmount,
    transit,
    destination,
  } = resolveCarrierQuoteFields(quote);
  const carrierLogo = await embedCarrierLogoImage(pdf, carrierName);

  drawText(page, "DESTINATION", MARGIN_X, y, bold, 9, SKY);
  drawText(page, "MODE", MARGIN_X + CONTENT_WIDTH / 2 + 8, y, bold, 9, SKY);
  y -= 13;
  drawText(page, destination, MARGIN_X, y, bold, 9, SLATE, {
    maxWidth: CONTENT_WIDTH / 2 - 12,
  });
  drawText(
    page,
    String(freight.mode || "freight").replace(/_/g, " ").toUpperCase(),
    MARGIN_X + CONTENT_WIDTH / 2 + 8,
    y,
    font,
    9,
    MUTED,
    { maxWidth: CONTENT_WIDTH / 2 - 12 }
  );
  y -= 18;

  // Carrier logo strip (classic border, not black Centeno panels)
  const logoStripH = 52;
  page.drawRectangle({
    x: MARGIN_X,
    y: y - logoStripH,
    width: CONTENT_WIDTH,
    height: logoStripH,
    color: HEADER_BG,
    borderColor: BORDER,
    borderWidth: 1,
  });
  if (carrierLogo) {
    const maxH = 36;
    const maxW = 120;
    const scale = Math.min(maxW / carrierLogo.width, maxH / carrierLogo.height);
    const drawW = carrierLogo.width * scale;
    const drawH = carrierLogo.height * scale;
    page.drawImage(carrierLogo, {
      x: MARGIN_X + 12,
      y: y - logoStripH / 2 - drawH / 2,
      width: drawW,
      height: drawH,
    });
    drawText(
      page,
      carrierName,
      MARGIN_X + 12 + drawW + 14,
      y - logoStripH / 2 - 4,
      bold,
      11,
      SLATE,
      { maxWidth: CONTENT_WIDTH - drawW - 40 }
    );
  } else {
    drawText(page, carrierName, MARGIN_X + 14, y - 22, bold, 12, SLATE, {
      maxWidth: CONTENT_WIDTH - 28,
    });
    drawText(
      page,
      "External carrier (logo unavailable)",
      MARGIN_X + 14,
      y - 38,
      font,
      8,
      MUTED
    );
  }
  y -= logoStripH + 14;

  drawText(page, "CARRIER QUOTE", MARGIN_X, y, bold, 9, SKY);
  y -= 8;

  const cols = {
    carrier: { x: MARGIN_X, w: CONTENT_WIDTH * 0.34 },
    service: { x: MARGIN_X + CONTENT_WIDTH * 0.34, w: CONTENT_WIDTH * 0.28 },
    transit: { x: MARGIN_X + CONTENT_WIDTH * 0.62, w: CONTENT_WIDTH * 0.16 },
    freightCol: { x: MARGIN_X + CONTENT_WIDTH * 0.78, w: CONTENT_WIDTH * 0.22 },
  };
  const headerH = 20;
  page.drawRectangle({
    x: MARGIN_X,
    y: y - headerH,
    width: CONTENT_WIDTH,
    height: headerH,
    color: HEADER_BG,
    borderColor: BORDER,
    borderWidth: 1,
  });
  drawText(page, "Carrier", cols.carrier.x + 4, y - 13, bold, 8, SLATE);
  drawText(page, "Service", cols.service.x + 4, y - 13, bold, 8, SLATE);
  drawText(
    page,
    "Transit",
    cols.transit.x + cols.transit.w - 4,
    y - 13,
    bold,
    8,
    SLATE,
    { align: "right" }
  );
  drawText(
    page,
    "Freight",
    cols.freightCol.x + cols.freightCol.w - 4,
    y - 13,
    bold,
    8,
    SLATE,
    { align: "right" }
  );
  y -= headerH;

  const rowH = 28;
  page.drawLine({
    start: { x: MARGIN_X, y },
    end: { x: PAGE_WIDTH - MARGIN_X, y },
    thickness: 0.75,
    color: ROW_BORDER,
  });
  drawText(page, carrierName, cols.carrier.x + 4, y - 12, bold, 8, SLATE, {
    maxWidth: cols.carrier.w - 8,
  });
  drawText(page, serviceLabel, cols.service.x + 4, y - 12, font, 8, SLATE, {
    maxWidth: cols.service.w - 8,
  });
  drawText(
    page,
    transit,
    cols.transit.x + cols.transit.w - 4,
    y - 12,
    font,
    8,
    SLATE,
    { align: "right" }
  );
  drawText(
    page,
    moneyUsd(freightAmount),
    cols.freightCol.x + cols.freightCol.w - 4,
    y - 12,
    bold,
    8,
    SLATE,
    { align: "right" }
  );
  y -= rowH;
  page.drawLine({
    start: { x: MARGIN_X, y },
    end: { x: PAGE_WIDTH - MARGIN_X, y },
    thickness: 0.75,
    color: ROW_BORDER,
  });
  y -= 16;

  drawText(page, "SHIPMENT SUMMARY", MARGIN_X, y, bold, 9, SKY);
  y -= 14;
  const summaryRows: Array<[string, string]> = [
    ["Merchandise total (page 1)", moneyUsd(merchandiseTotal)],
    ["Freight / carrier", moneyUsd(freightAmount)],
    ["Quote total with freight", moneyUsd(merchandiseTotal + freightAmount)],
    ["Est. pallets", Number(quote.palletCount || 0).toFixed(2)],
    [
      "Est. weight",
      `${Number(quote.weightLbs || 0).toLocaleString("en-US")} lbs`,
    ],
  ];
  if (freight.quoteId) {
    summaryRows.push(["Carrier quote ID", String(freight.quoteId)]);
  }
  for (const [label, value] of summaryRows) {
    drawText(page, label, MARGIN_X + 2, y, font, 9, MUTED);
    drawText(page, value, PAGE_WIDTH - MARGIN_X, y, bold, 9, SLATE, {
      align: "right",
      maxWidth: CONTENT_WIDTH * 0.5,
    });
    y -= 13;
  }

  const pieces = freight.pieces || [];
  if (pieces.length > 0 && y > 200) {
    y -= 8;
    drawText(page, "FREIGHT PIECES", MARGIN_X, y, bold, 9, SKY);
    y -= 14;
    for (const piece of pieces.slice(0, 8)) {
      const line = [
        `${piece.quantity}× ${piece.packaging}`,
        piece.dimensionLabel || null,
        `${Number(piece.weightLbs || 0).toLocaleString("en-US")} lbs`,
      ]
        .filter(Boolean)
        .join(" · ");
      drawText(page, line, MARGIN_X + 2, y, font, 8, SLATE, {
        maxWidth: CONTENT_WIDTH - 4,
      });
      y -= 11;
      if (y < 160) break;
    }
  }

  const zipOnly = quoteZipOnlyFreight(quote);
  const disclaimer = freightCarrierDisclaimerLines(quote);
  const wrapped: string[] = [];
  for (const line of disclaimer) {
    wrapped.push(...wrapText(line, font, 7.5, CONTENT_WIDTH - 18));
  }
  y -= 12;
  const boxH = 28 + wrapped.length * 10;
  page.drawRectangle({
    x: MARGIN_X,
    y: Math.max(48, y - boxH),
    width: CONTENT_WIDTH,
    height: boxH,
    color: NOTICE_BG,
    borderColor: ROW_BORDER,
    borderWidth: 1,
  });
  let dY = Math.max(48, y - boxH) + boxH - 14;
  drawText(page, wrapped[0] || "CARRIER NOTICE", MARGIN_X + 9, dY, bold, 8, SKY);
  dY -= 12;
  for (let i = 1; i < wrapped.length; i += 1) {
    drawText(page, wrapped[i], MARGIN_X + 9, dY, font, 7.5, MUTED, {
      maxWidth: CONTENT_WIDTH - 18,
    });
    dY -= 10;
  }

  page.drawLine({
    start: { x: MARGIN_X, y: 42 },
    end: { x: PAGE_WIDTH - MARGIN_X, y: 42 },
    thickness: 0.75,
    color: ROW_BORDER,
  });
  drawText(
    page,
    zipOnly
      ? "ZIP/incomplete address — carrier & rate may vary. External Warp recommendation."
      : "External carrier via Warp ecommerce recommendation — not operated by Plastipac.",
    MARGIN_X,
    28,
    font,
    7.5,
    MUTED,
    { maxWidth: CONTENT_WIDTH }
  );
  drawText(
    page,
    "Clásica style · page 2 of 2",
    MARGIN_X,
    16,
    font,
    7.5,
    MUTED
  );
}
