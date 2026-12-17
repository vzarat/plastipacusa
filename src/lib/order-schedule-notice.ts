/**
 * Late December through year-end: warn shoppers that last-week-of-December
 * orders are scheduled into January (holiday / plant calendar).
 */
export function shouldShowDecemberYearEndOrderNotice(now = new Date()): boolean {
  if (now.getMonth() !== 11) return false; // December only
  return now.getDate() >= 17; // from mid/late Dec through Dec 31
}

export function isDecemberLastWeekOrderWindow(now = new Date()): boolean {
  return now.getMonth() === 11 && now.getDate() >= 25;
}

export function decemberYearEndOrderNoticeCopy(now = new Date()): {
  title: string;
  body: string;
} {
  const nextYear = now.getFullYear() + 1;
  if (isDecemberLastWeekOrderWindow(now)) {
    return {
      title: "Orders scheduled for January",
      body: `Due to December holiday dates, orders placed this last week of December will be taken for January ${nextYear}. Thank you for your understanding.`,
    };
  }
  return {
    title: "Year-end scheduling notice",
    body: `Orders placed during the last week of December (from Dec 25) will be scheduled for January ${nextYear} because of December holiday dates.`,
  };
}
