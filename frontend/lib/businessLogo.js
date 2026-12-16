// The business logo slot (logoUrl on the business). Only https images are
// shown, so a bad or unsafe value falls back to the placeholder icon.

/** The logo address to show, or null to show the placeholder. */
export function businessLogoSrc(url) {
  if (typeof url !== "string" || !url.trim()) return null;
  try {
    const parsed = new URL(url.trim());
    return parsed.protocol === "https:" ? parsed.href : null;
  } catch {
    return null;
  }
}
