import { put, post } from "/next/api.js?v=16";
import { user } from "/next/auth.js?v=7";
import { html, esc, toast } from "/next/ui.js?v=1";

// The server saves every post in English and Hindi; the other languages are made when a signed-in reader asks.
export const LANGS = [
  ["en", "English"], ["hi", "हिन्दी"], ["bn", "বাংলা"], ["te", "తెలుగు"], ["mr", "मराठी"], ["ta", "தமிழ்"], ["ur", "اردو"],
  ["gu", "ગુજરાતી"], ["kn", "ಕನ್ನಡ"], ["ml", "മലയാളം"], ["or", "ଓଡ଼ିଆ"], ["pa", "ਪੰਜਾਬੀ"], ["as", "অসমীয়া"],
];
const SCRIPTS = {
  hi: /[\u0900-\u097f]/g, mr: /[\u0900-\u097f]/g, bn: /[\u0980-\u09ff]/g, as: /[\u0980-\u09ff]/g, te: /[\u0c00-\u0c7f]/g,
  ta: /[\u0b80-\u0bff]/g, gu: /[\u0a80-\u0aff]/g, kn: /[\u0c80-\u0cff]/g, ml: /[\u0d00-\u0d7f]/g, pa: /[\u0a00-\u0a7f]/g,
  or: /[\u0b00-\u0b7f]/g, ur: /[\u0600-\u06ff]/g,
};

export function readerLang() {
  const saved = localStorage.getItem("nx-lang");
  if (saved && LANGS.some(([c]) => c === saved)) return saved;
  const browser = (navigator.language || "en").slice(0, 2);
  return LANGS.some(([c]) => c === browser) ? browser : "en";
}

/** True when the text is mostly written in the reader's own script already. */
export function inReaderScript(text, code = readerLang()) {
  const own = SCRIPTS[code];
  if (!own) return !/[^\u0000-\u024f\s\p{P}\p{S}\d]/u.test(text);
  const mine = (String(text).match(own) || []).length;
  const latin = (String(text).match(/[A-Za-z]/g) || []).length;
  return mine > latin;
}

/** Posts are shown translated automatically when the reader does not read English. */
export function autoTranslate(text) {
  return readerLang() !== "en" && !!String(text || "").trim() && !inReaderScript(text);
}

export function langPicker(cls = "") {
  const now = readerLang();
  return html`<label class="nx-lang ${esc(cls)}" translate="no"
    ><span aria-hidden="true">🌐</span
    ><select data-lang-picker aria-label="Reading language">
      ${LANGS.map(([c, n]) => html`<option value="${c}" ${c === now ? "selected" : ""}>${esc(n)}</option>`).join("")}
    </select></label
  >`;
}

/* ---------- Interface text ---------- */

const ATTRS = ["placeholder", "aria-label", "title"];
const SKIP = "script,style,noscript,code,pre,textarea,svg,[translate=no],[contenteditable]";
const MAX = 300;
let lang = "en";
let cache = {};
let observer;
const done = new WeakMap(); // text node or element -> { [attr or "#text"]: { orig, value } }
const touched = new Set();

/** The interface in this language: one fixed file, made by scripts/next/build_ui_text.py. */
async function load(code) {
  cache = {};
  if (code === "en") return;
  try {
    const response = await fetch("/next/ui-" + code + ".json?v=3");
    if (response.ok && code === lang) cache = await response.json();
  } catch {
    // Without the file the interface stays in English.
  }
}

/** Interface strings worth looking up: real words, not numbers, emoji, links or #tags. */
function worth(text) {
  if (text.length < 2 || text.length > MAX) return false;
  if (!/\p{L}{2,}/u.test(text)) return false;
  if (/^(https?:|www\.|#|@)|\S+@\S+\.\S+/.test(text)) return false;
  if (/^[\d\s.,:+\-–·%₹]*\d+\s*(y|mo|d|h|m|s|km|k|L|Cr)$/.test(text)) return false;
  return !inReaderScript(text, lang);
}

function current(target) {
  return target.attr ? target.node.getAttribute(target.attr) : target.node.data;
}

function record(target) {
  let entry = done.get(target.node);
  if (!entry) done.set(target.node, (entry = {}));
  return entry;
}

function consider(node, attr = null) {
  const raw = attr ? node.getAttribute(attr) : node.data;
  if (raw == null) return;
  const entry = done.get(node)?.[attr || "#text"];
  if (entry && entry.value === raw) return;
  const text = raw.trim().replace(/\s+/g, " ");
  if (!worth(text)) return;
  const target = { node, attr, raw };
  const fixed = glossary(text, lang) ?? cache[text];
  if (fixed != null) apply(target, text, fixed);
}

function apply(target, text, translated) {
  if (!translated || !target.node.isConnected || current(target) !== target.raw) return;
  const lead = target.raw.match(/^\s*/)[0];
  const trail = target.raw.match(/\s*$/)[0];
  const value = lead + translated + trail;
  record(target)[target.attr || "#text"] = { orig: target.raw, value };
  touched.add(target);
  if (target.attr) target.node.setAttribute(target.attr, value);
  else target.node.data = value;
}

// Short labels machine translation gets wrong (e.g. "Following" as "the following").
const GLOSSARY = {
  hi: { Following: "फ़ॉलो किए गए", Explore: "एक्सप्लोर", Follow: "फ़ॉलो करें", Trending: "ट्रेंडिंग", "For you": "आपके लिए", "My feed": "मेरी फ़ीड" },
};
function glossary(text, code) {
  const words = { ...cache, ...GLOSSARY[code] };
  const [, lead, core] = text.match(/^([^\p{L}]*)([\s\S]*)$/u) || [, "", text];
  return words[core] != null ? lead + words[core] : null;
}

function skipped(element) {
  return !element || !!element.closest(SKIP);
}

/** Queues every interface string inside a node; user content sits in translate="no" containers. */
export function scan(root = document.body) {
  if (lang === "en" || !root) return;
  if (root.nodeType === Node.TEXT_NODE) {
    if (!skipped(root.parentElement)) consider(root);
    return;
  }
  if (root.nodeType !== Node.ELEMENT_NODE || skipped(root)) return;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
    acceptNode: (node) =>
      node.nodeType === Node.ELEMENT_NODE && node.matches(SKIP) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT,
  });
  const visit = (node) => {
    if (node.nodeType === Node.TEXT_NODE) consider(node);
    else for (const attr of ATTRS) if (node.hasAttribute(attr)) consider(node, attr);
  };
  visit(root);
  while (walker.nextNode()) visit(walker.currentNode);
}

function restore() {
  for (const target of touched) {
    const entry = done.get(target.node)?.[target.attr || "#text"];
    if (!entry || !target.node.isConnected || current(target) !== entry.value) continue;
    if (target.attr) target.node.setAttribute(target.attr, entry.orig);
    else target.node.data = entry.orig;
  }
  touched.clear();
}

function watch() {
  observer?.disconnect();
  if (lang === "en") return;
  observer = new MutationObserver((mutations) => {
    for (const m of mutations) {
      if (m.type === "childList") m.addedNodes.forEach((node) => scan(node));
      else if (m.type === "characterData") scan(m.target);
      else if (m.type === "attributes" && !skipped(m.target)) consider(m.target, m.attributeName);
    }
    for (const target of touched) if (!target.node.isConnected) touched.delete(target);
  });
  observer.observe(document.body, {
    childList: true,
    subtree: true,
    characterData: true,
    attributes: true,
    attributeFilter: ATTRS,
  });
}

export function startI18n() {
  lang = readerLang();
  document.documentElement.lang = lang;
  load(lang).then(() => {
    watch();
    scan(document.body);
  });
  document.addEventListener("change", (event) => {
    if (event.target.matches?.("select[data-lang-picker]")) setLang(event.target.value);
  });
}

export function setLang(code) {
  if (!LANGS.some(([c]) => c === code) || code === lang) return;
  localStorage.setItem("nx-lang", code);
  if (user()) put("/v2/me", { lang: code }, { auth: true }).catch(() => {});
  restore();
  lang = code;
  document.documentElement.lang = code;
  for (const select of document.querySelectorAll("select[data-lang-picker]")) select.value = code;
  observer?.disconnect();
  load(code).then(() => {
    if (code !== lang) return;
    watch();
    scan(document.body);
  });
  window.dispatchEvent(new CustomEvent("nx-lang", { detail: code }));
}

/* ---------- Posts ---------- */

/** The post's title and text in the reader's language, as saved by the server; undefined when there is none. */
export const translation = (item) => item.tr?.[readerLang()];

const HINGLISH = /\b(hai|hain|nahi|nahin|mein|aur|kya|koi|bhi|yeh|sadak|pani|paani|ka|ki|ke|ko|se)\b/gi;

/** True when a Translate button is useful for this text. */
export function canTranslate(text) {
  if (!/\p{L}{2,}/u.test(text || "")) return false;
  return !inReaderScript(text) || (readerLang() === "en" && (text.match(HINGLISH) || []).length > 1);
}

/** The button's words: guests are told that a new translation needs an account. */
export const translateLabel = (item, comment) => ((!comment && translation(item)) || user() ? "🌐 Translate" : "🌐 Log in to translate");

const COPIES = "nx-tr";
const WEEK = 7 * 86400e3;
function copies() {
  try {
    const all = JSON.parse(localStorage.getItem(COPIES)) || {};
    return Object.fromEntries(Object.entries(all).filter(([, c]) => Date.now() - c.at >= 0 && Date.now() - c.at < WEEK));
  } catch {
    return {};
  }
}

/** A post, or one of its comments, in the reader's language: saved with the post, kept in this browser, or asked for once. */
export async function translated(item, comment) {
  const to = readerLang();
  if (!comment && item.tr?.[to]) return item.tr[to];
  const words = comment ? comment.text : (item.title || "") + "\n" + (item.text || "");
  const key = [item.id, comment?.id || "", to].join(":");
  const all = copies()[key];
  if (all?.words === words) return all.out;
  const out = await post("/v2/translate", { id: item.id, comment: comment?.id, to }, { auth: true });
  if (out.from === to) {
    toast("This is already in your language.");
    return null;
  }
  const kept = Object.entries({ ...copies(), [key]: { at: Date.now(), words, out } }).slice(-100);
  try {
    localStorage.setItem(COPIES, JSON.stringify(Object.fromEntries(kept)));
  } catch {
    // A full or blocked store only means asking again.
  }
  return out;
}
