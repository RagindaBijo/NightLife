// ── Public web pages ─────────────────────────────
//
// /privacy, /terms and /support: the links the App Store and Google Play ask
// for. The text is the same as in the app (lib/locales: legal.*, settings.*,
// web.*), so changing it there changes it here too. English, Georgian and
// Russian: ?lang=en|ka|ru, otherwise the browser's language.
// No scripts: plain HTML and CSS, light or dark like the phone.

import { APP_FACTS } from "../../lib/appFacts";
import en from "../../lib/locales/en";
import ka from "../../lib/locales/ka";
import ru from "../../lib/locales/ru";
// Bundled as binary data (see [[rules]] in wrangler.toml)
import logoPng from "../../assets/images/logo-glow@2x.png";
import faviconPng from "../../assets/images/favicon.png";

const DICTIONARIES = { en, ka, ru };
const LANGUAGES = [
  { key: "en", short: "EN", label: "English" },
  { key: "ka", short: "KA", label: "ქართული" },
  { key: "ru", short: "RU", label: "Русский" },
];
const PAGES = ["privacy", "terms", "support"];

const PARAMS = {
  name: APP_FACTS.name,
  age: APP_FACTS.minimumAge,
  email: APP_FACTS.supportEmail,
  law: APP_FACTS.governingLaw,
};

/** The response for a page or one of its images, or null for other paths. */
export function webPage(request, pathname) {
  if (pathname === "/logo.png") return image(logoPng);
  if (pathname === "/favicon.png" || pathname === "/favicon.ico") return image(faviconPng);

  const page = pathname.replace(/^\/|\/$/g, "");
  if (!PAGES.includes(page)) return null;

  const url = new URL(request.url);
  const language = pickLanguage(url.searchParams.get("lang"), request.headers.get("Accept-Language"));
  const html = render(page, language, url.origin);
  return new Response(html, {
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Content-Language": language,
      "Cache-Control": "public, max-age=300",
      Vary: "Accept-Language",
      "X-Content-Type-Options": "nosniff",
      // Plain pages: no scripts, no forms, can't be framed
      "Content-Security-Policy":
        "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
    },
  });
}

function image(data) {
  return new Response(data, {
    headers: {
      "Content-Type": "image/png",
      "Cache-Control": "public, max-age=86400",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

/** ?lang= first, then the browser's preferred languages, then English. */
function pickLanguage(param, acceptLanguage) {
  if (DICTIONARIES[param]) return param;
  for (const part of (acceptLanguage ?? "").split(",")) {
    const code = part.trim().slice(0, 2).toLowerCase();
    if (DICTIONARIES[code]) return code;
  }
  return "en";
}

// ── Text helpers (the same lookup and {placeholder} filling as lib/i18n.js) ──

function lookup(dict, key) {
  return key.split(".").reduce((value, part) => value?.[part], dict);
}

function fill(value, params) {
  if (typeof value === "string") {
    return value.replace(/\{(\w+)\}/g, (match, name) => (params[name] !== undefined ? String(params[name]) : match));
  }
  if (Array.isArray(value)) return value.map((item) => fill(item, params));
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, fill(v, params)]));
  }
  return value;
}

function escape(text) {
  return String(text)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/** "2026-10-22" → "22 October 2026" in the page's language. */
function formatDate(t, isoDate) {
  const [year, month, day] = isoDate.split("-").map(Number);
  return t("format.date", { day, month: t("months.inDate")[month - 1], year });
}

// ── Pages ───────────────────────────────────────

function render(page, language, origin) {
  const t = (key, params = PARAMS) => fill(lookup(DICTIONARIES[language], key) ?? lookup(en, key) ?? key, params);
  const link = (target) => `/${target}?lang=${language}`;

  const tabs = [
    { page: "privacy", label: t("settings.privacyPolicy") },
    { page: "terms", label: t("settings.termsOfUse") },
    { page: "support", label: t("settings.support") },
  ];

  let title;
  let description;
  let body;
  if (page === "support") {
    title = t("settings.help");
    description = t("web.supportIntro");
    body = supportBody(t);
  } else {
    const doc = page === "privacy" ? "legal.privacy" : "legal.terms";
    title = t(`${doc}.title`);
    description = t(`${doc}.intro`);
    body = legalBody(t, page, title, description);
  }

  const languageLinks = LANGUAGES.map(
    (item) =>
      `<a href="/${page}?lang=${item.key}" hreflang="${item.key}" lang="${item.key}" title="${escape(item.label)}"${
        item.key === language ? ' aria-current="true"' : ""
      }>${item.short}</a>`,
  ).join("");

  const tabLinks = tabs
    .map(
      (tab) =>
        `<a href="${link(tab.page)}"${tab.page === page ? ' aria-current="page"' : ""}>${escape(tab.label)}</a>`,
    )
    .join("");

  const footerLinks = tabs.map((tab) => `<a href="${link(tab.page)}">${escape(tab.label)}</a>`).join("");

  return `<!doctype html>
<html lang="${language}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escape(title)} · ${escape(APP_FACTS.name)}</title>
<meta name="description" content="${escape(description)}">
<meta name="color-scheme" content="dark light">
<meta name="theme-color" content="#111014" media="(prefers-color-scheme: dark)">
<meta name="theme-color" content="#ECEAE6" media="(prefers-color-scheme: light)">
<meta property="og:type" content="website">
<meta property="og:site_name" content="${escape(APP_FACTS.name)}">
<meta property="og:title" content="${escape(title)} · ${escape(APP_FACTS.name)}">
<meta property="og:description" content="${escape(description)}">
<meta property="og:image" content="${origin}/logo.png">
<meta name="twitter:card" content="summary">
<link rel="icon" type="image/png" href="/favicon.png">
<link rel="apple-touch-icon" href="/logo.png">
${LANGUAGES.map((item) => `<link rel="alternate" hreflang="${item.key}" href="${origin}/${page}?lang=${item.key}">`).join("\n")}
<style>${STYLES}</style>
</head>
<body>
<div class="page">
  <header class="top">
    <a class="brand" href="${link("support")}"><img src="/logo.png" width="30" height="30" alt=""><span>${escape(APP_FACTS.name)}</span></a>
    <nav class="langs" aria-label="${escape(t("web.languages"))}">${languageLinks}</nav>
  </header>
  <nav class="tabs" aria-label="${escape(APP_FACTS.name)}">${tabLinks}</nav>
  <main>
${body}
  </main>
  <footer class="foot">
    <span class="foot-name">${escape(APP_FACTS.name)}</span>
    <nav>${footerLinks}</nav>
    <a class="foot-mail" href="mailto:${escape(APP_FACTS.supportEmail)}">${escape(APP_FACTS.supportEmail)}</a>
  </footer>
</div>
</body>
</html>`;
}

function legalBody(t, page, title, intro) {
  const sections = t(`legal.${page === "privacy" ? "privacy" : "terms"}.sections`);
  const number = (index) => String(index + 1).padStart(2, "0");

  const contents = sections
    .map((section, index) => `<li><a href="#s${index + 1}"><span>${number(index)}</span>${escape(section.title)}</a></li>`)
    .join("");

  const clauses = sections
    .map((section, index) => {
      const paragraphs = (section.paragraphs ?? []).map((text) => `<p>${escape(text)}</p>`).join("");
      const bullets = section.bullets?.length
        ? `<ul>${section.bullets.map((text) => `<li>${escape(text)}</li>`).join("")}</ul>`
        : "";
      return `<section class="clause" id="s${index + 1}">
      <span class="num" aria-hidden="true">${number(index)}</span>
      <div class="clause-body"><h2>${escape(section.title)}</h2>${paragraphs}${bullets}</div>
    </section>`;
    })
    .join("\n    ");

  return `    <div class="intro">
      <p class="kicker">${escape(t("settings.legal"))}</p>
      <h1>${escape(title)}</h1>
      <p class="meta">${escape(t("legal.lastUpdated", { date: formatDate(t, APP_FACTS.legalUpdated) }))}</p>
      <p class="lead">${escape(intro)}</p>
    </div>
    <nav class="toc" aria-labelledby="toc-title">
      <h2 id="toc-title">${escape(t("web.contents"))}</h2>
      <ol>${contents}</ol>
    </nav>
    ${clauses}`;
}

function supportBody(t) {
  const faq = t("settings.faq")
    .map(
      (item) => `<details>
        <summary>${escape(item.question)}</summary>
        <p>${escape(item.answer)}</p>
      </details>`,
    )
    .join("\n      ");

  return `    <div class="intro">
      <h1>${escape(t("settings.help"))}</h1>
      <p class="lead">${escape(t("web.supportIntro"))}</p>
    </div>
    <section class="contact" aria-labelledby="contact-title">
      <h2 id="contact-title">${escape(t("settings.emailUs"))}</h2>
      <a class="mail" href="mailto:${escape(APP_FACTS.supportEmail)}">${escape(APP_FACTS.supportEmail)}</a>
    </section>
    <section class="faq" aria-labelledby="faq-title">
      <h2 id="faq-title">${escape(t("settings.commonQuestions"))}</h2>
      ${faq}
    </section>`;
}

// ── Styles: the app's colours (lib/theme.js), its system font, no effects ──

const STYLES = `
:root {
  --bg: #111014;
  --raised: #18171C;
  --line: #2F2D35;
  --text: #F4F3F6;
  --muted: #A3A1AB;
  --faint: #6E6C76;
  --accent: #FF3D81;
  --accent-2: #FF8A3D;
  --on-accent: #111014;
}
@media (prefers-color-scheme: light) {
  :root {
    --bg: #ECEAE6;
    --raised: #F4F2EF;
    --line: #D9D5CF;
    --text: #1C1A1F;
    --muted: #5F5B66;
    --faint: #9A96A0;
    --accent: #C2185F;
    --accent-2: #E8660F;
    --on-accent: #FFFFFF;
  }
}
* { box-sizing: border-box; }
html { -webkit-text-size-adjust: 100%; scroll-padding-top: 16px; }
body {
  margin: 0;
  background: var(--bg);
  color: var(--text);
  font: 16px/1.6 system-ui, -apple-system, "Segoe UI", Roboto, "Noto Sans", "Noto Sans Georgian", "Helvetica Neue", Arial, sans-serif;
}
::selection { background: var(--accent); color: var(--on-accent); }
a { color: inherit; }
a:focus-visible, summary:focus-visible { outline: 2px solid var(--accent); outline-offset: 3px; border-radius: 3px; }
.page { max-width: 760px; margin: 0 auto; padding: 20px 20px 40px; }

/* Top: logo and language */
.top { display: flex; align-items: center; justify-content: space-between; gap: 16px; }
.brand { display: inline-flex; align-items: center; gap: 10px; text-decoration: none; font-weight: 700; font-size: 17px; }
.brand img { display: block; }
.langs { display: flex; gap: 4px; font-size: 13px; font-weight: 600; }
.langs a { text-decoration: none; color: var(--muted); padding: 4px 7px; border-radius: 4px; }
.langs a:hover { color: var(--text); }
.langs a[aria-current] { color: var(--text); background: var(--raised); }

/* Pages: a plain row of words, the open one underlined in the accent */
.tabs { display: flex; flex-wrap: wrap; gap: 4px 22px; margin: 28px 0 0; border-bottom: 1px solid var(--line); }
.tabs a { text-decoration: none; color: var(--muted); font-size: 15px; font-weight: 600; padding: 10px 0; margin-bottom: -1px; border-bottom: 2px solid transparent; }
.tabs a:hover { color: var(--text); }
.tabs a[aria-current] { color: var(--text); border-bottom-color: var(--accent); }

/* Heading block */
.intro { padding: 40px 0 8px; }
.kicker { margin: 0 0 6px; color: var(--accent-2); font-size: 14px; font-weight: 600; }
h1 { margin: 0; font-size: 30px; line-height: 1.2; font-weight: 700; overflow-wrap: anywhere; }
:lang(ka) h1 { font-size: 26px; }
.meta { margin: 10px 0 0; color: var(--faint); font-size: 14px; font-variant-numeric: tabular-nums; }
.lead { margin: 18px 0 0; color: var(--muted); font-size: 17px; max-width: 34em; }

/* Contents: numbered, two columns when there's room */
.toc { margin: 32px 0 8px; padding: 18px 0; border-top: 1px solid var(--line); border-bottom: 1px solid var(--line); }
.toc h2 { margin: 0 0 10px; font-size: 13px; font-weight: 600; color: var(--muted); }
.toc ol { list-style: none; margin: 0; padding: 0; columns: 2 260px; column-gap: 32px; }
.toc li { break-inside: avoid; }
.toc a { display: flex; gap: 12px; padding: 4px 0; text-decoration: none; font-size: 15px; color: var(--muted); }
.toc a:hover { color: var(--text); }
.toc a span { color: var(--accent); font-variant-numeric: tabular-nums; font-size: 13px; padding-top: 2px; min-width: 1.4em; }

/* Clauses: the number hangs on the left, a hairline between clauses */
.clause { display: grid; grid-template-columns: 52px 1fr; padding: 28px 0 4px; border-bottom: 1px solid var(--line); }
.clause:last-of-type { border-bottom: 0; }
.num { color: var(--accent); font-weight: 700; font-size: 15px; font-variant-numeric: tabular-nums; padding-top: 3px; }
.clause h2 { margin: 0 0 10px; font-size: 19px; line-height: 1.35; font-weight: 700; }
.clause p { margin: 0 0 14px; color: var(--muted); }
.clause ul { margin: 0 0 18px; padding: 0; list-style: none; }
.clause li { position: relative; padding-left: 20px; margin: 0 0 10px; color: var(--muted); }
.clause li::before { content: ""; position: absolute; left: 2px; top: 0.68em; width: 7px; height: 2px; background: var(--accent); }

/* Support: the address is the main thing on the page */
.contact { margin: 32px 0 0; padding: 24px 0 28px; border-top: 1px solid var(--line); border-bottom: 1px solid var(--line); }
.contact h2 { margin: 0 0 6px; font-size: 14px; font-weight: 600; color: var(--muted); }
.mail { font-size: 24px; font-weight: 700; text-decoration: underline; text-decoration-color: var(--accent); text-decoration-thickness: 2px; text-underline-offset: 6px; overflow-wrap: anywhere; }
.mail:hover { color: var(--accent); }
.faq { margin: 36px 0 0; }
.faq h2 { margin: 0 0 6px; font-size: 19px; font-weight: 700; }
details { border-bottom: 1px solid var(--line); }
summary { list-style: none; cursor: pointer; display: flex; justify-content: space-between; gap: 16px; padding: 16px 0; font-weight: 600; }
summary::-webkit-details-marker { display: none; }
summary::after { content: "+"; color: var(--accent); font-weight: 400; font-size: 22px; line-height: 1; }
details[open] summary::after { content: "\\2212"; }
details p { margin: -4px 0 18px; color: var(--muted); max-width: 36em; }

/* Footer: real links only */
.foot { margin-top: 56px; padding-top: 20px; border-top: 1px solid var(--line); display: flex; flex-wrap: wrap; align-items: baseline; gap: 10px 22px; font-size: 14px; color: var(--muted); }
.foot-name { font-weight: 700; color: var(--text); }
.foot nav { display: flex; flex-wrap: wrap; gap: 6px 18px; }
.foot a { text-decoration: none; }
.foot a:hover { color: var(--text); text-decoration: underline; }
.foot-mail { margin-left: auto; }

@media (max-width: 560px) {
  .page { padding: 16px 16px 32px; }
  .intro { padding-top: 32px; }
  h1 { font-size: 26px; }
  :lang(ka) h1 { font-size: 23px; }
  .clause { grid-template-columns: 1fr; }
  .num { padding: 0 0 4px; }
  .mail { font-size: 20px; }
  .foot-mail { margin-left: 0; }
}
`;
