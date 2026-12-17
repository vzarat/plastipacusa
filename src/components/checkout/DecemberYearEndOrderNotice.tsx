"use client";

import {
  decemberYearEndOrderNoticeCopy,
  shouldShowDecemberYearEndOrderNotice,
} from "@/lib/order-schedule-notice";

/** Visible only in late December — year-end orders roll into January. */
export function DecemberYearEndOrderNotice({
  className = "",
}: {
  className?: string;
}) {
  if (!shouldShowDecemberYearEndOrderNotice()) return null;
  const { title, body } = decemberYearEndOrderNoticeCopy();

  return (
    <div
      role="status"
      className={`rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-950 ${className}`}
    >
      <p className="font-black uppercase tracking-wider text-[11px] text-amber-800">
        {title}
      </p>
      <p className="mt-1.5 leading-relaxed font-medium">{body}</p>
    </div>
  );
}
