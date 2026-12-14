// Clients usually type "mybusiness.com" — store it as "https://mybusiness.com",
// matching how the backend's website fetcher reads a bare domain.
export function normaliseWebsiteUrl(value) {
  const url = value.trim();
  if (!url) return "";
  return /^[a-z][a-z0-9+.-]*:\/\//i.test(url) ? url : `https://${url}`;
}

// Social platforms are profiles, not the business's own website: reading one
// fills the profile with the platform's own text (Facebook's sign-up blurb, in
// whatever language it picks). Same list as the backend's fetchPage.js.
const SOCIAL_PROFILE_DOMAINS = [
  "facebook.com",
  "fb.com",
  "fb.me",
  "instagram.com",
  "x.com",
  "twitter.com",
  "linkedin.com",
  "tiktok.com",
];

export const SOCIAL_PROFILE_MESSAGE =
  "That's a social media profile, not a website. Leave this blank and connect the account under Social Accounts instead.";

/** True when the website box holds a social media profile, e.g. "facebook.com/rosies". */
export function isSocialProfileUrl(value) {
  const url = normaliseWebsiteUrl(String(value || ""));
  if (!url) return false;
  let host;
  try {
    host = new URL(url).hostname.toLowerCase().replace(/\.$/, "");
  } catch {
    return false;
  }
  return SOCIAL_PROFILE_DOMAINS.some((domain) => host === domain || host.endsWith(`.${domain}`));
}

// Props for a website box. Not type="url": the browser's url check rejects
// "mybusiness.com", which is how most people type it.
export const websiteInputProps = {
  type: "text",
  inputMode: "url",
  autoComplete: "url",
  autoCapitalize: "none",
  spellCheck: false,
};
