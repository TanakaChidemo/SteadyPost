// The platforms SteadyPost publishes to, in the order the app lists them.
export const PLATFORM_ORDER = ["facebook", "instagram", "twitter", "linkedin", "gbp"];

const ALIASES = { google_business: "gbp" };

/**
 * The distinct platforms in a list of platform names or social accounts, in
 * PLATFORM_ORDER. Two Facebook Pages are one platform; unknown names are dropped.
 */
export function connectedPlatformKeys(items = []) {
  const found = new Set(
    (items || []).map((item) => {
      const name = typeof item === "string" ? item : item?.platform;
      return ALIASES[name] || name;
    })
  );
  return PLATFORM_ORDER.filter((key) => found.has(key));
}

/**
 * Connected pages grouped by platform, in PLATFORM_ORDER:
 * [{ key: "facebook", names: ["Rosie's Bakery"] }]. Accepts social accounts
 * or the { platform, displayName } pairs the business list returns.
 */
export function groupAccountsByPlatform(accounts = []) {
  const groups = new Map();
  for (const account of accounts || []) {
    const key = ALIASES[account?.platform] || account?.platform;
    if (!PLATFORM_ORDER.includes(key)) continue;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(account.displayName || account.name || "Unnamed page");
  }
  return PLATFORM_ORDER.filter((key) => groups.has(key)).map((key) => ({ key, names: groups.get(key) }));
}

/**
 * The networks the AI helper starts with: the ones the post is going to, else
 * every connected one. With nothing connected it suggests Facebook, so there
 * is always something to write for.
 */
export function aiStartPlatforms(connected = [], selected = []) {
  const ok = connectedPlatformKeys(connected);
  const chosen = connectedPlatformKeys(selected).filter((key) => ok.includes(key));
  if (chosen.length > 0) return chosen;
  if (ok.length > 0) return ok;
  return ["facebook"];
}
