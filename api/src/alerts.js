// ── Error alerts to Discord ──────────────────────
//
// EXPERIMENTAL, REMOVE AT LAUNCH: delete this file, its calls in index.js,
// the DISCORD_ERRORS_WEBHOOK secret and the webhook in Discord.
//
// Unexpected server errors (the ones that answer "Server error") and failed
// hourly jobs are posted to a Discord channel through a webhook.
// The webhook link is a secret: `npx wrangler secret put DISCORD_ERRORS_WEBHOOK`.
// Without it nothing is sent (local development and tests).
//
// Privacy: only where it happened, the error and the account number are sent:
// never request bodies, tokens, emails or messages.

// The same error is posted at most once a minute (per server instance), so a
// crash loop can't flood the channel or hit Discord's rate limit
const REPEAT_MS = 60 * 1000;
const lastSent = new Map();

/**
 * Posts an error to the errors channel (in the background).
 *   where: e.g. "POST /api/posts" or "cron: upload clean-up"
 *   userId: the logged-in account, if any
 */
export function reportError(env, ctx, { where, err, userId }) {
  const url = env.DISCORD_ERRORS_WEBHOOK;
  if (!url) return;

  const message = String(err?.message ?? err).slice(0, 300);
  const key = `${where} ${message}`;
  const now = Date.now();
  if (now - (lastSent.get(key) ?? 0) < REPEAT_MS) return;
  lastSent.set(key, now);
  if (lastSent.size > 200) lastSent.clear(); // keep memory small

  // The first lines of the stack say which function failed
  const stack = String(err?.stack ?? "")
    .split("\n")
    .slice(1, 5)
    .map((line) => line.trim())
    .join("\n")
    .slice(0, 800);

  // Shown as a Discord "embed": a card with a red stripe, the route and
  // account as small fields, the error in a code box and the time at the bottom
  const embed = {
    title: "🔴 Server error",
    color: 0xe53935,
    fields: [
      { name: "Where", value: `\`${where}\``, inline: true },
      ...(userId ? [{ name: "Account", value: String(userId), inline: true }] : []),
    ],
    description: ["```", message, stack, "```"].filter(Boolean).join("\n").slice(0, 4000),
    footer: { text: "NightLife API" },
    timestamp: new Date(now).toISOString(),
  };

  const send = fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    // allowed_mentions: an error text containing "@everyone" must not ping anyone
    body: JSON.stringify({ embeds: [embed], allowed_mentions: { parse: [] } }),
  }).catch(() => {}); // an alert that fails must never break the request
  ctx?.waitUntil?.(send);
}
