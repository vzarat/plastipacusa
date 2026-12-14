import {
  PDFDocument,
  StandardFonts,
  rgb,
  type PDFFont,
  type PDFImage,
  type PDFPage,
} from "pdf-lib";
import { carrierLogoSources } from "@/lib/shipping/carrier-logo";
import {
  freightCarrierDisclaimerLines,
  freightNoteLinesForLetter,
  quoteZipOnlyFreight,
} from "./freight-disclaimer";
import { QUOTE_LOGO_DATA_URI } from "./logo-data";
import { quoteMerchandiseTotal } from "./totals";
import type { SalesQuoteRecord } from "./types";

const PAGE_WIDTH = 612;
const PAGE_HEIGHT = 792;
const MARGIN_X = 36;
const MARGIN_TOP = 28;
const CONTENT_WIDTH = PAGE_WIDTH - MARGIN_X * 2;

const BLACK = rgb(0, 0, 0);
const WHITE = rgb(1, 1, 1);
const LINK_BLUE = rgb(0.05, 0.33, 0.78);
const MUTED = rgb(0.25, 0.25, 0.25);

function money(amount: number): string {
  return `$ ${Number(amount || 0).toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function formatQuoteDate(iso?: string | null): string {
  const date = iso ? new Date(iso) : new Date();
  const dd = String(date.getDate()).padStart(2, "0");
  const mm = String(date.getMonth() + 1).padStart(2, "0");
  const yyyy = date.getFullYear();
  return `${dd}/${mm}/${yyyy}`;
}

function paymentTermsNote(terms: string): string {
  return terms === "net_30" ? "NET 30 (APPROVED CREDIT)" : "CASH IN ADVANCE";
}

function lineDescription(line: SalesQuoteRecord["items"][number]): string[] {
  const title = (line.productName || line.sku || "").trim();
  const detailParts: string[] = [];
  if (line.application === "machine") {
    detailParts.push(`${line.tierLabel} · ${line.rollsPerPackage} rolls`);
  } else if (line.boxesPerPackage > 1) {
    detailParts.push(`${line.tierLabel} · ${line.boxesPerPackage} boxes`);
  } else {
    detailParts.push(`${line.tierLabel} · 1 box`);
  }
  return [title, detailParts.join(" ")].filter(Boolean);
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
  color = BLACK,
  options?: { maxWidth?: number; align?: "left" | "center" | "right" }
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
  let drawX = x;
  if (options?.align === "right") drawX = x - width;
  if (options?.align === "center") drawX = x - width / 2;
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
    if (font.widthOfTextAtSize(next, size) <= maxWidth) {
      current = next;
    } else {
      lines.push(current);
      current = words[i];
    }
  }
  lines.push(current);
  return lines;
}

function drawCenteredLines(
  page: PDFPage,
  lines: Array<{ text: string; font: PDFFont; size: number; color?: ReturnType<typeof rgb> }>,
  centerX: number,
  startY: number,
  gap: number
) {
  let y = startY;
  for (const line of lines) {
    drawText(page, line.text, centerX, y, line.font, line.size, line.color || BLACK, {
      align: "center",
    });
    y -= gap;
  }
  return y;
}

function drawLabeledBox(
  page: PDFPage,
  font: PDFFont,
  bold: PDFFont,
  x: number,
  topY: number,
  width: number,
  rows: Array<{ label: string; value: string }>
) {
  const labelH = 16;
  const valueH = 20;
  let y = topY;

  for (const row of rows) {
    // Label strip
    page.drawRectangle({
      x,
      y: y - labelH,
      width,
      height: labelH,
      color: BLACK,
    });
    drawText(page, row.label, x + 6, y - 12, bold, 9, WHITE);

    // Value strip (same black panel style as the sample quote)
    page.drawRectangle({
      x,
      y: y - labelH - valueH,
      width,
      height: valueH,
      color: BLACK,
    });
    // Thin white divider between label and value
    page.drawLine({
      start: { x, y: y - labelH },
      end: { x: x + width, y: y - labelH },
      thickness: 0.75,
      color: WHITE,
    });
    drawText(
      page,
      row.value || "—",
      x + width / 2,
      y - labelH - 14,
      bold,
      10,
      WHITE,
      { align: "center", maxWidth: width - 12 }
    );
    // Hairline under value before next label
    page.drawLine({
      start: { x, y: y - labelH - valueH },
      end: { x: x + width, y: y - labelH - valueH },
      thickness: 0.75,
      color: WHITE,
    });
    y -= labelH + valueH;
  }

  // Outer white hairline so stacked black blocks read as bordered boxes
  const totalH = rows.length * (labelH + valueH);
  page.drawRectangle({
    x,
    y: topY - totalH,
    width,
    height: totalH,
    borderColor: BLACK,
    borderWidth: 1.25,
  });

  return y;
}

export async function buildSalesQuotePdfBuffer(input: {
  quote: SalesQuoteRecord;
  acceptUrl: string;
  issuedAt?: string | null;
}): Promise<Buffer> {
  const { quote, acceptUrl } = input;
  const merchandiseTotal = quoteMerchandiseTotal(quote);
  const issuedDate = formatQuoteDate(
    input.issuedAt || quote.sentAt || quote.updatedAt || quote.createdAt
  );

  const pdf = await PDFDocument.create();
  pdf.setTitle(`${quote.quoteNumber} — Plastipac USA LLC`);
  pdf.setAuthor("Plastipac USA LLC");
  pdf.setSubject(
    `Sales quote for ${
      quote.companyName || quote.contactName || quote.phone || "prospect"
    }`
  );

  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);

  let logo: PDFImage | null = null;
  const bytes = logoBytes();
  if (bytes) {
    try {
      logo = await pdf.embedPng(bytes);
    } catch {
      logo = null;
    }
  }

  const page = pdf.addPage([PAGE_WIDTH, PAGE_HEIGHT]);
  let y = PAGE_HEIGHT - MARGIN_TOP;
  const centerX = PAGE_WIDTH / 2;

  // --- Header ---
  // Example quote logo spans ~494pt (~80% of letter width). Match that scale.
  if (logo) {
    const logoW = Math.min(500, CONTENT_WIDTH);
    const logoH = (logo.height / logo.width) * logoW;
    page.drawImage(logo, {
      x: centerX - logoW / 2,
      y: y - logoH,
      width: logoW,
      height: logoH,
    });
    y -= logoH + 4;
  } else {
    drawText(page, "Plastipac USA LLC", centerX, y - 22, bold, 22, BLACK, {
      align: "center",
    });
    y -= 34;
    drawText(
      page,
      "EXPERT MANUFACTURER OF STRETCH FILM",
      centerX,
      y,
      bold,
      11,
      BLACK,
      { align: "center" }
    );
    y -= 14;
  }

  // Contact lines under the logo (slogan is already inside logo-quote.png)
  y = drawCenteredLines(
    page,
    [
      {
        text: "Ph: (956) 400-3683 // (956) 400-6563",
        font,
        size: 9,
        color: MUTED,
      },
      {
        text: "Email: sales@plastipacusa.com // sales01@plastipacusa.com",
        font,
        size: 9,
        color: MUTED,
      },
      {
        text: "Website: www.plastipacusa.com",
        font,
        size: 9,
        color: MUTED,
      },
    ],
    centerX,
    y,
    12
  );

  y -= 8;

  // --- CLIENT / DATE boxes ---
  const gap = 28;
  const boxW = (CONTENT_WIDTH - gap) / 2;
  const leftX = MARGIN_X;
  const rightX = MARGIN_X + boxW + gap;
  const boxTop = y;

  const clientName =
    quote.companyName?.trim() ||
    quote.contactName?.trim() ||
    quote.phone?.trim() ||
    "—";
  const attName =
    quote.contactName?.trim() ||
    (quote.companyName?.trim() ? "" : quote.phone?.trim()) ||
    "—";

  const leftBottom = drawLabeledBox(page, font, bold, leftX, boxTop, boxW, [
    { label: "CLIENT:", value: clientName.toUpperCase() },
    { label: "ATT:", value: (attName || "—").toUpperCase() },
  ]);
  const rightBottom = drawLabeledBox(page, font, bold, rightX, boxTop, boxW, [
    { label: "DATE:", value: issuedDate },
    { label: "QUOTE:", value: quote.quoteNumber },
  ]);

  y = Math.min(leftBottom, rightBottom) - 16;

  // --- Line items table ---
  const cols = {
    qty: { x: MARGIN_X, w: 42 },
    part: { x: MARGIN_X + 42, w: 88 },
    desc: { x: MARGIN_X + 130, w: 230 },
    um: { x: MARGIN_X + 360, w: 36 },
    unit: { x: MARGIN_X + 396, w: 78 },
    sub: { x: MARGIN_X + 474, w: CONTENT_WIDTH - 474 },
  };
  const tableRight = MARGIN_X + CONTENT_WIDTH;
  const headerH = 18;
  const rowH = 28;
  const minBodyRows = Math.max(6, quote.items.length);
  const bodyH = minBodyRows * rowH;
  const tableTop = y;
  const tableBottom = y - headerH - bodyH;

  // Outer border + header
  page.drawRectangle({
    x: MARGIN_X,
    y: tableBottom,
    width: CONTENT_WIDTH,
    height: headerH + bodyH,
    borderColor: BLACK,
    borderWidth: 1.25,
  });
  page.drawRectangle({
    x: MARGIN_X,
    y: tableTop - headerH,
    width: CONTENT_WIDTH,
    height: headerH,
    color: BLACK,
  });

  const headers: Array<{ key: keyof typeof cols; label: string }> = [
    { key: "qty", label: "QTY" },
    { key: "part", label: "PART NUMBER" },
    { key: "desc", label: "DESCRIPTION" },
    { key: "um", label: "U/M" },
    { key: "unit", label: "UNIT PRICE" },
    { key: "sub", label: "SUBTOTAL" },
  ];
  for (const h of headers) {
    const col = cols[h.key];
    drawText(
      page,
      h.label,
      col.x + col.w / 2,
      tableTop - 13,
      bold,
      8,
      WHITE,
      { align: "center", maxWidth: col.w - 4 }
    );
  }

  // Vertical column lines
  const verticalXs = [
    cols.part.x,
    cols.desc.x,
    cols.um.x,
    cols.unit.x,
    cols.sub.x,
  ];
  for (const vx of verticalXs) {
    page.drawLine({
      start: { x: vx, y: tableTop },
      end: { x: vx, y: tableBottom },
      thickness: 1,
      color: BLACK,
    });
  }

  // Rows
  quote.items.forEach((line, index) => {
    const rowTop = tableTop - headerH - index * rowH;
    const textY = rowTop - 12;
    const descLines = lineDescription(line);

    drawText(page, String(line.quantity), cols.qty.x + cols.qty.w / 2, textY, font, 8, BLACK, {
      align: "center",
      maxWidth: cols.qty.w - 4,
    });
    drawText(
      page,
      line.sku || "—",
      cols.part.x + cols.part.w / 2,
      textY,
      font,
      7.5,
      BLACK,
      { align: "center", maxWidth: cols.part.w - 6 }
    );
    drawText(page, descLines[0] || "—", cols.desc.x + 3, textY, font, 7.5, BLACK, {
      maxWidth: cols.desc.w - 6,
    });
    if (descLines[1]) {
      drawText(page, descLines[1], cols.desc.x + 3, textY - 10, font, 7, BLACK, {
        maxWidth: cols.desc.w - 6,
      });
    }
    drawText(page, "EA", cols.um.x + cols.um.w / 2, textY, font, 8, BLACK, {
      align: "center",
    });
    drawText(page, money(line.unitPrice), cols.unit.x + cols.unit.w - 4, textY, font, 8, BLACK, {
      align: "right",
      maxWidth: cols.unit.w - 6,
    });
    drawText(page, money(line.lineTotal), cols.sub.x + cols.sub.w - 4, textY, font, 8, BLACK, {
      align: "right",
      maxWidth: cols.sub.w - 6,
    });
  });

  y = tableBottom - 4;

  // Subtotal row (label in unit column area, amount in subtotal column)
  const subtotalH = 22;
  page.drawRectangle({
    x: cols.unit.x,
    y: y - subtotalH,
    width: cols.unit.w + cols.sub.w,
    height: subtotalH,
    borderColor: BLACK,
    borderWidth: 1,
  });
  page.drawLine({
    start: { x: cols.sub.x, y: y },
    end: { x: cols.sub.x, y: y - subtotalH },
    thickness: 1,
    color: BLACK,
  });
  drawText(
    page,
    "SUBTOTAL",
    cols.unit.x + cols.unit.w / 2,
    y - 15,
    bold,
    9,
    BLACK,
    { align: "center" }
  );
  drawText(
    page,
    money(merchandiseTotal),
    cols.sub.x + cols.sub.w - 4,
    y - 15,
    bold,
    9,
    BLACK,
    { align: "right", maxWidth: cols.sub.w - 6 }
  );

  if (quote.discountAmount > 0) {
    y -= subtotalH + 2;
    page.drawRectangle({
      x: cols.unit.x,
      y: y - subtotalH,
      width: cols.unit.w + cols.sub.w,
      height: subtotalH,
      borderColor: BLACK,
      borderWidth: 1,
    });
    page.drawLine({
      start: { x: cols.sub.x, y: y },
      end: { x: cols.sub.x, y: y - subtotalH },
      thickness: 1,
      color: BLACK,
    });
    drawText(
      page,
      "DISCOUNT",
      cols.unit.x + cols.unit.w / 2,
      y - 15,
      bold,
      9,
      BLACK,
      { align: "center" }
    );
    drawText(
      page,
      `- ${money(quote.discountAmount)}`,
      cols.sub.x + cols.sub.w - 4,
      y - 15,
      bold,
      9,
      BLACK,
      { align: "right", maxWidth: cols.sub.w - 6 }
    );
  }

  y -= subtotalH + 14;

  const hasCarrierSheet = quoteHasCarrierSheet(quote);

  // --- NOTE black block ---
  const noteLines: string[] = [
    "NOTE:",
    "PRICE NET",
    paymentTermsNote(quote.paymentTerms),
    "Delivery Terms: Prices are quoted FOB McAllen, TX.",
    ...(hasCarrierSheet
      ? freightNoteLinesForLetter(quote)
      : [
          "Freight, transportation, and logistics costs are not included and shall be covered by the customer",
        ]),
    "",
    "Bank info:",
    "Wellsfargo Bank",
    "Routing Number: 121000248",
    "Account Number: 8172975693",
    "Beneficiary: Plastipac USA LLC",
  ];

  if (quote.notes?.trim()) {
    noteLines.push("");
    noteLines.push(...wrapText(quote.notes.trim(), font, 8, CONTENT_WIDTH - 24));
  }

  const notePadTop = 10;
  const noteLineGap = 11;
  const noteH = notePadTop + noteLines.length * noteLineGap + 10;
  page.drawRectangle({
    x: MARGIN_X,
    y: y - noteH,
    width: CONTENT_WIDTH,
    height: noteH,
    color: BLACK,
  });

  let noteY = y - notePadTop - 8;
  for (const line of noteLines) {
    if (line) {
      drawText(page, line, MARGIN_X + 12, noteY, bold, 8, WHITE, {
        maxWidth: CONTENT_WIDTH - 24,
      });
    }
    noteY -= noteLineGap;
  }

  y -= noteH + 22;

  // --- Signature ---
  drawText(page, "LILIANA BAUTISTA", centerX, y, bold, 10, BLACK, {
    align: "center",
  });
  y -= 14;
  drawText(page, "sales02@plastipacusa.com", centerX, y, font, 9, LINK_BLUE, {
    align: "center",
  });
  page.drawLine({
    start: {
      x: centerX - font.widthOfTextAtSize("sales02@plastipacusa.com", 9) / 2,
      y: y - 1,
    },
    end: {
      x: centerX + font.widthOfTextAtSize("sales02@plastipacusa.com", 9) / 2,
      y: y - 1,
    },
    thickness: 0.6,
    color: LINK_BLUE,
  });

  // Keep accept link functional, visually quiet under the signature.
  y -= 16;
  drawText(page, `Accept online: ${acceptUrl}`, centerX, y, font, 6.5, MUTED, {
    align: "center",
    maxWidth: CONTENT_WIDTH,
  });

  // Avoid unused var lint if tableRight needed later
  void tableRight;

  if (hasCarrierSheet) {
    await appendSalesQuoteCarrierPage({
      pdf,
      quote,
      font,
      bold,
      logo,
      issuedDate,
      merchandiseTotal,
    });
  }

  const pdfBytes = await pdf.save();
  return Buffer.from(pdfBytes);
}

export function quoteHasCarrierSheet(quote: SalesQuoteRecord): boolean {
  const freightMode = quote.freightSummary?.mode || "none";
  return (
    freightMode === "warp_ltl" ||
    freightMode === "free_local" ||
    freightMode === "manual" ||
    Number(quote.shippingAmount || 0) > 0
  );
}

async function toPdfPngBytes(raw: Uint8Array): Promise<Uint8Array | null> {
  try {
    // sharp is available via Next.js; converts SVG / WebP / GIF → PNG for pdf-lib.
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

async function embedCarrierLogoImage(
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

/** Shared freight / carrier page (letter + classic) — same layout for both templates. */
export async function appendSalesQuoteCarrierPage(input: {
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
  const centerX = PAGE_WIDTH / 2;
  let y = PAGE_HEIGHT - MARGIN_TOP;

  if (logo) {
    const logoW = Math.min(360, CONTENT_WIDTH);
    const logoH = (logo.height / logo.width) * logoW;
    page.drawImage(logo, {
      x: centerX - logoW / 2,
      y: y - logoH,
      width: logoW,
      height: logoH,
    });
    y -= logoH + 8;
  } else {
    drawText(page, "Plastipac USA LLC", centerX, y - 16, bold, 16, BLACK, {
      align: "center",
    });
    y -= 28;
  }

  drawText(page, "FREIGHT / CARRIER QUOTE", centerX, y, bold, 14, BLACK, {
    align: "center",
  });
  y -= 14;
  drawText(
    page,
    `Attached to sales quote ${quote.quoteNumber} · ${issuedDate}`,
    centerX,
    y,
    font,
    9,
    MUTED,
    { align: "center" }
  );
  y -= 12;
  drawText(
    page,
    "Same carrier sheet for Clásica and Carta templates · Warp ecommerce recommendation",
    centerX,
    y,
    font,
    7.5,
    MUTED,
    { align: "center", maxWidth: CONTENT_WIDTH }
  );
  y -= 16;

  page.drawLine({
    start: { x: MARGIN_X, y },
    end: { x: PAGE_WIDTH - MARGIN_X, y },
    thickness: 1.5,
    color: BLACK,
  });
  y -= 18;

  const destParts = [
    quote.shippingZip ? `ZIP ${quote.shippingZip}` : null,
    quote.shippingCity || null,
    quote.shippingState || null,
  ].filter(Boolean);
  const destination = destParts.length ? destParts.join(" · ") : "Destination TBD";

  const freight = quote.freightSummary || { mode: "none", label: "" };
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

  const carrierLogo = await embedCarrierLogoImage(pdf, String(carrierName));

  // Meta boxes
  const gap = 20;
  const boxW = (CONTENT_WIDTH - gap) / 2;
  drawLabeledBox(page, font, bold, MARGIN_X, y, boxW, [
    { label: "QUOTE:", value: quote.quoteNumber },
    { label: "DESTINATION:", value: destination.toUpperCase() },
  ]);
  drawLabeledBox(page, font, bold, MARGIN_X + boxW + gap, y, boxW, [
    { label: "DATE:", value: issuedDate },
    {
      label: "MODE:",
      value: String(freight.mode || "freight").replace(/_/g, " ").toUpperCase(),
    },
  ]);
  y -= 84;

  // Carrier logo + identity strip
  const logoStripH = 52;
  page.drawRectangle({
    x: MARGIN_X,
    y: y - logoStripH,
    width: CONTENT_WIDTH,
    height: logoStripH,
    borderColor: BLACK,
    borderWidth: 1.25,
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
      String(carrierName),
      MARGIN_X + 12 + drawW + 14,
      y - logoStripH / 2 - 4,
      bold,
      11,
      BLACK,
      { maxWidth: CONTENT_WIDTH - drawW - 40 }
    );
  } else {
    drawText(page, String(carrierName), MARGIN_X + 14, y - 22, bold, 12, BLACK, {
      maxWidth: CONTENT_WIDTH - 28,
    });
    drawText(
      page,
      "External carrier (logo unavailable for this file format)",
      MARGIN_X + 14,
      y - 38,
      font,
      8,
      MUTED,
      { maxWidth: CONTENT_WIDTH - 28 }
    );
  }
  y -= logoStripH + 14;

  // Carrier table
  const headers = [
    { label: "CARRIER", x: MARGIN_X, w: 180 },
    { label: "SERVICE", x: MARGIN_X + 180, w: 140 },
    { label: "TRANSIT", x: MARGIN_X + 320, w: 70 },
    { label: "FREIGHT", x: MARGIN_X + 390, w: CONTENT_WIDTH - 390 },
  ];
  const rowH = 28;
  const headerH = 18;
  const tableH = headerH + rowH;

  page.drawRectangle({
    x: MARGIN_X,
    y: y - tableH,
    width: CONTENT_WIDTH,
    height: tableH,
    borderColor: BLACK,
    borderWidth: 1.25,
  });
  page.drawRectangle({
    x: MARGIN_X,
    y: y - headerH,
    width: CONTENT_WIDTH,
    height: headerH,
    color: BLACK,
  });

  for (const h of headers) {
    drawText(page, h.label, h.x + h.w / 2, y - 13, bold, 8, WHITE, {
      align: "center",
      maxWidth: h.w - 4,
    });
    if (h.x > MARGIN_X) {
      page.drawLine({
        start: { x: h.x, y },
        end: { x: h.x, y: y - tableH },
        thickness: 1,
        color: BLACK,
      });
    }
  }

  const dataY = y - headerH - 18;
  drawText(page, String(carrierName), headers[0].x + 6, dataY, bold, 9, BLACK, {
    maxWidth: headers[0].w - 10,
  });
  drawText(page, String(serviceLabel), headers[1].x + 6, dataY, font, 8, BLACK, {
    maxWidth: headers[1].w - 10,
  });
  drawText(page, transit, headers[2].x + headers[2].w / 2, dataY, font, 8, BLACK, {
    align: "center",
  });
  drawText(
    page,
    money(freightAmount),
    headers[3].x + headers[3].w - 6,
    dataY,
    bold,
    9,
    BLACK,
    { align: "right", maxWidth: headers[3].w - 10 }
  );

  y -= tableH + 16;

  // Shipment summary
  page.drawRectangle({
    x: MARGIN_X,
    y: y - 18,
    width: CONTENT_WIDTH,
    height: 18,
    color: BLACK,
  });
  drawText(page, "SHIPMENT SUMMARY", MARGIN_X + 8, y - 13, bold, 9, WHITE);
  y -= 28;

  const summaryRows: Array<[string, string]> = [
    ["Merchandise total (page 1)", money(merchandiseTotal)],
    ["Freight / carrier", money(freightAmount)],
    ["Quote total with freight", money(merchandiseTotal + freightAmount)],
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
    drawText(page, label, MARGIN_X + 4, y, font, 9, MUTED);
    drawText(page, value, PAGE_WIDTH - MARGIN_X - 4, y, bold, 9, BLACK, {
      align: "right",
      maxWidth: CONTENT_WIDTH * 0.55,
    });
    y -= 13;
  }

  const pieces = freight.pieces || [];
  if (pieces.length > 0 && y > 200) {
    y -= 8;
    page.drawRectangle({
      x: MARGIN_X,
      y: y - 18,
      width: CONTENT_WIDTH,
      height: 18,
      color: BLACK,
    });
    drawText(page, "FREIGHT PIECES", MARGIN_X + 8, y - 13, bold, 9, WHITE);
    y -= 28;

    for (const piece of pieces.slice(0, 8)) {
      const line = [
        `${piece.quantity}× ${piece.packaging}`,
        piece.dimensionLabel || null,
        `${Number(piece.weightLbs || 0).toLocaleString("en-US")} lbs`,
      ]
        .filter(Boolean)
        .join(" · ");
      drawText(page, line, MARGIN_X + 4, y, font, 8, BLACK, {
        maxWidth: CONTENT_WIDTH - 8,
      });
      y -= 11;
      if (y < 160) break;
    }
  }

  const zipOnly = quoteZipOnlyFreight(quote);
  const disclaimer = freightCarrierDisclaimerLines(quote);
  y -= 12;
  const boxH = 10 + disclaimer.length * 11 + 8;
  if (y - boxH < 56) {
    y = Math.max(y, boxH + 56);
  }
  page.drawRectangle({
    x: MARGIN_X,
    y: y - boxH,
    width: CONTENT_WIDTH,
    height: boxH,
    borderColor: BLACK,
    borderWidth: 1.25,
  });
  let dY = y - 14;
  for (let i = 0; i < disclaimer.length; i += 1) {
    drawText(
      page,
      disclaimer[i],
      MARGIN_X + 8,
      dY,
      i === 0 ? bold : font,
      7.5,
      BLACK,
      { maxWidth: CONTENT_WIDTH - 16 }
    );
    dY -= 11;
  }

  page.drawRectangle({
    x: MARGIN_X,
    y: 36,
    width: CONTENT_WIDTH,
    height: 28,
    color: BLACK,
  });
  drawText(
    page,
    zipOnly
      ? "ZIP/incomplete address — carrier & rate may vary. External Warp recommendation only."
      : "External carrier via Warp ecommerce recommendation — not operated by Plastipac.",
    MARGIN_X + 10,
    48,
    bold,
    7.5,
    WHITE,
    { maxWidth: CONTENT_WIDTH - 20 }
  );
}
