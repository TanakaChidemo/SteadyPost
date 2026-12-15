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
