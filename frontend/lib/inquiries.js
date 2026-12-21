export const SMART_LINK_MODES = [
  {
    id: "form",
    label: "Inquiry & order form",
    hint: "Visitors submit an inquiry or order request right on your post page.",
  },
  {
    id: "telegram",
    label: "Click-to-Telegram",
    hint: "Highlights a one-tap Message on Telegram button with pre-filled post context.",
  },
  {
    id: "call",
    label: "Click-to-call",
    hint: "Highlights a one-tap Call Now button for fast phone inquiries.",
  },
  {
    id: "redirect",
    label: "Website redirect",
    hint: "Tracks the click and sends visitors straight to a destination URL.",
  },
];

export const INQUIRY_STATUSES = [
  { id: "new", label: "New", tone: "warning" },
  { id: "contacted", label: "Contacted", tone: "accent" },
  { id: "converted", label: "Converted", tone: "success" },
];

export const INQUIRY_TYPES = [
  { id: "inquiry", label: "Inquiry" },
  { id: "order", label: "Order" },
];

export const CONTACT_METHOD_LABELS = {
  email: "Email",
  phone: "Phone",
  telegram: "Telegram",
  call: "Phone Call",
  form: "Web Form",
  direct_message: "Direct Message",
};

export function normalizeTelegramUsername(raw) {
  const trimmed = String(raw || "").trim();
  if (!trimmed) return "";
  return trimmed
    .replace(/^https?:\/\/(t\.me|telegram\.me)\//i, "")
    .replace(/^@+/, "")
    .split(/[/?#]/)[0]
    .trim();
}

export function buildContactHref(contactMethod, contactValue) {
  const value = String(contactValue || "").trim();
  if (!value) return null;
  if (contactMethod === "email") {
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value) ? `mailto:${value}` : null;
  }
  if (contactMethod === "phone" || contactMethod === "call") {
    const cleaned = value.replace(/[^\d+]/g, "");
    const digits = cleaned.replace(/\D/g, "");
    return digits.length >= 6 ? `tel:${cleaned}` : null;
  }
  if (contactMethod === "telegram") {
    const username = normalizeTelegramUsername(value);
    return /^[a-zA-Z0-9_]{5,32}$/.test(username) ? `https://t.me/${username}` : null;
  }
  return null;
}

export function formatCurrencyValue(value) {
  if (value === null || value === undefined || value === "") return "—";
  const num = Number(value);
  if (!Number.isFinite(num)) return "—";
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: num % 1 === 0 ? 0 : 2,
  }).format(num);
}

export function formatConversionRate(conversions, clicks) {
  const conv = Number(conversions) || 0;
  const clk = Number(clicks) || 0;
  if (clk <= 0) return "0%";
  const pct = Math.round((conv / clk) * 1000) / 10;
  return `${pct}%`;
}

export function insertLinkIntoCaption(body, url) {
  const cleanUrl = String(url || "").trim();
  if (!cleanUrl) return String(body || "");
  const current = String(body || "");
  if (current.includes(cleanUrl)) return current;
  const trimmedEnd = current.replace(/\s+$/, "");
  if (!trimmedEnd) return cleanUrl;
  return `${trimmedEnd}\n\n${cleanUrl}`;
}
