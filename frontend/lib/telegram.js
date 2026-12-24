/**
 * What the Telegram alerts card shows (F11, #24.1), from the backend's
 * /telegram/status and, while connecting, the link it handed out.
 *
 * Returns one of:
 *   { kind: "loading" }
 *   { kind: "error" }                     the status couldn't be fetched; offer a retry
 *   { kind: "unavailable" }               the server has no bot set up
 *   { kind: "linked", username, since }   username may be null
 *   { kind: "waiting", url, expiresAt }   a link is out and still works
 *   { kind: "unlinked", expired }         expired: a link was out but ran out
 */
export function telegramView(status, pendingLink, now = Date.now()) {
  if (!status) return { kind: "loading" };
  if (status.failed) return { kind: "error" };
  if (status.linked) return { kind: "linked", username: status.username || null, since: status.linkedAt || null };
  if (!status.configured) return { kind: "unavailable" };
  if (pendingLink) {
    if (new Date(pendingLink.expiresAt).getTime() > now) {
      return { kind: "waiting", url: pendingLink.url, expiresAt: pendingLink.expiresAt };
    }
    return { kind: "unlinked", expired: true };
  }
  return { kind: "unlinked", expired: false };
}

/** "@name", or a plain description when Telegram gave no username. */
export function telegramHandle(username) {
  return username ? `@${username}` : "your Telegram account";
}
