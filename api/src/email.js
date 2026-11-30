// ── Email codes (confirm the address, reset the password) ──
//
// Sending goes through Resend (https://resend.com) once these are set:
//   RESEND_API_KEY – secret: `npx wrangler secret put RESEND_API_KEY`
//   EMAIL_FROM     – [vars] in wrangler.toml, e.g. "NightLife <no-reply@yourdomain.ge>"
// Both need a domain of your own, verified in Resend.
//
// TEST MODE (EMAIL_TEST_MODE = "1" in wrangler.toml): the code is also sent
// back in the API answer and the app shows it, so any test email works
// without a domain. Turn it off at launch.

import { HttpError } from "./shared";

const CODE_MINUTES = 15; // a code works this long
const MAX_ATTEMPTS = 5; // wrong tries before a new code is needed
const RESEND_AFTER_S = 60; // a new code at most once a minute

const TEXTS = {
  en: {
    verify: {
      subject: "Your NightLife code",
      body: (code) =>
        `Your code to confirm your email is ${code}.\n\nIt works for ${CODE_MINUTES} minutes. If you didn't sign up for NightLife, you can ignore this email.`,
    },
    reset: {
      subject: "Reset your NightLife password",
      body: (code) =>
        `Your code to reset your password is ${code}.\n\nIt works for ${CODE_MINUTES} minutes. If you didn't ask for this, you can ignore this email; your password stays the same.`,
    },
  },
  ka: {
    verify: {
      subject: "თქვენი NightLife კოდი",
      body: (code) =>
        `ელფოსტის დასადასტურებელი კოდია ${code}.\n\nკოდი მოქმედებს ${CODE_MINUTES} წუთი. თუ NightLife-ზე არ დარეგისტრირებულხართ, ეს წერილი უგულებელყავით.`,
    },
    reset: {
      subject: "NightLife პაროლის აღდგენა",
      body: (code) =>
        `პაროლის აღსადგენი კოდია ${code}.\n\nკოდი მოქმედებს ${CODE_MINUTES} წუთი. თუ ეს თქვენ არ მოგითხოვიათ, წერილი უგულებელყავით; პაროლი არ შეიცვლება.`,
    },
  },
  ru: {
    verify: {
      subject: "Ваш код NightLife",
      body: (code) =>
        `Ваш код для подтверждения почты: ${code}.

Он действует ${CODE_MINUTES} минут. Если вы не регистрировались в NightLife, просто проигнорируйте это письмо.`,
    },
    reset: {
      subject: "Сброс пароля NightLife",
      body: (code) =>
        `Ваш код для сброса пароля: ${code}.

Он действует ${CODE_MINUTES} минут. Если вы этого не запрашивали, просто проигнорируйте письмо; пароль останется прежним.`,
    },
  },
};

export const emailTestMode = (env) => env.EMAIL_TEST_MODE === "1";

async function hashCode(userId, purpose, code) {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${purpose}:${userId}:${code}`));
  return [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Sends one plain-text email through Resend. Returns true when it was accepted. */
async function sendEmail(env, { to, subject, text }) {
  if (!env.RESEND_API_KEY || !env.EMAIL_FROM) return false;
  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({ from: env.EMAIL_FROM, to: [to], subject, text }),
    });
    if (!res.ok) console.error("Email not sent:", res.status, await res.text());
    return res.ok;
  } catch (err) {
    console.error("Email not sent:", err.message);
    return false;
  }
}

/**
 * Makes a new 6-digit code for the account and emails it.
 *   purpose: "verify" | "reset";  language: "en" | "ka" | "ru"
 * Returns { sent, test_code? } (test_code only in test mode).
 * Throws 429 "code_recently_sent" if one was made less than a minute ago.
 */
export async function sendCode(env, { userId, email, purpose, language }) {
  const db = env.DB;
  const recent = await db
    .prepare("SELECT created_at FROM email_codes WHERE user_id = ? AND purpose = ?")
    .bind(userId, purpose)
    .first();
  if (recent && Date.now() - new Date(recent.created_at).getTime() < RESEND_AFTER_S * 1000) {
    throw new HttpError(429, "Wait a minute before asking for a new code", "code_recently_sent");
  }

  const digits = crypto.getRandomValues(new Uint32Array(1))[0] % 1000000;
  const code = String(digits).padStart(6, "0");
  const now = new Date();
  await db
    .prepare(
      `INSERT INTO email_codes (user_id, purpose, code_hash, expires_at, attempts, created_at)
       VALUES (?, ?, ?, ?, 0, ?)
       ON CONFLICT (user_id, purpose) DO UPDATE SET code_hash = excluded.code_hash,
         expires_at = excluded.expires_at, attempts = 0, created_at = excluded.created_at`,
    )
    .bind(userId, purpose, await hashCode(userId, purpose, code), new Date(now.getTime() + CODE_MINUTES * 60000).toISOString(), now.toISOString())
    .run();

  const texts = (TEXTS[language] ?? TEXTS.en)[purpose];
  const sent = await sendEmail(env, { to: email, subject: texts.subject, text: texts.body(code) });
  return emailTestMode(env) ? { sent, test_code: code } : { sent };
}

/**
 * Checks a code. Right: the code is used up and true is returned.
 * Wrong / expired: 400 "invalid_code"; too many wrong tries: 429 "too_many_attempts".
 */
export async function redeemCode(env, { userId, purpose, code }) {
  const db = env.DB;
  const row = await db
    .prepare("SELECT code_hash, expires_at, attempts FROM email_codes WHERE user_id = ? AND purpose = ?")
    .bind(userId, purpose)
    .first();
  if (!row || row.expires_at < new Date().toISOString()) {
    throw new HttpError(400, "The code is wrong or has expired", "invalid_code");
  }
  if (row.attempts >= MAX_ATTEMPTS) {
    throw new HttpError(429, "Too many wrong codes. Ask for a new one.", "too_many_attempts");
  }
  const clean = String(code ?? "").replace(/\D/g, "");
  if ((await hashCode(userId, purpose, clean)) !== row.code_hash) {
    await db.prepare("UPDATE email_codes SET attempts = attempts + 1 WHERE user_id = ? AND purpose = ?").bind(userId, purpose).run();
    throw new HttpError(400, "The code is wrong or has expired", "invalid_code");
  }
  await db.prepare("DELETE FROM email_codes WHERE user_id = ? AND purpose = ?").bind(userId, purpose).run();
  return true;
}
