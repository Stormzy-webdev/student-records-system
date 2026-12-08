// The "business date" the rules are evaluated against (enrollment window,
// drop deadline, end-of-term). It is today's date in South Africa, unless
// BUSINESS_DATE is set, which pins a demo or test environment to a fixed date.
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

export function businessDate() {
  const pinned = process.env.BUSINESS_DATE;
  if (pinned) {
    if (!ISO_DATE.test(pinned)) throw new Error(`BUSINESS_DATE must be YYYY-MM-DD, got "${pinned}"`);
    return pinned;
  }
  // en-CA formats as YYYY-MM-DD.
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Johannesburg' }).format(new Date());
}

export const isIsoDate = (value) => typeof value === 'string' && ISO_DATE.test(value);
