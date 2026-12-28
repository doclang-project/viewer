/* DocLang Archive Viewer — archive format: github.com/doclang-project/doclang spec.md#doclang-archive-format */

/*
 * Each feature is in one of four modes, the same words for the built-in defaults, config.js and the URL:
 *   on     — starts on, the user can switch it      always — on, the user cannot switch it
 *   off    — starts off, the user can switch it     never  — off for good: the feature is not there
 * The viewer decides each feature (FEATURE_DEFAULTS); a deployment's optional config.js (loaded before this
 * script) overrides what it mentions:
 *   window.DOCLANG_CONFIG = { features: { editing: "never" } };
 * A switchable feature (on/off) starts as the URL says (?editing=on|off), else as the mode says, until the user switches
 * it: from then on, as they last chose (saved per deployment path). The URL's always/never fix it for the visit; it
 * cannot change an `always` except to `never`, nor a `never`.
 * Only features with a switch in the UI (SWITCHABLE_FEATURES) can be on/off; for the others on means always and
 * off means never. A dotted name is a child: "editing.ocr" only counts while editing is there (and, at runtime, on).
 * Markup marked data-requires="…" is removed when its feature is not there; data-switch="…" marks a feature's
 * switch in Settings, removed when the feature cannot be switched.
 */
const FEATURE_MODES = ["on", "off", "always", "never"];
const FEATURE_DEFAULTS = {
  editing: "on",
  "editing.ocr": "always",
  tokens: "off", // the DocLang pane's Tokens view (on: it starts there); deprecated as a feature name, see API.md
  demo: "on", // the samples open when the viewer opens without a file; `never` also drops the sample cards
  // A document a host streams in shows its tokens in the DocLang pane while it is written (see tokensShown()). No
  // switch: a host or deployment turns it off (`never`, or `off`).
  "streaming.tokens": "on",
  // For development only, not part of the documented features (it may change or go): plays an opened file in as if
  // a model were writing it (see the stream demo below). No switch: `?streaming.demo=on` turns it on for a visit.
  "streaming.demo": "off",
};
const SWITCHABLE_FEATURES = new Set(["editing", "tokens", "demo"]);
// Development features without a switch, off unless the URL turns them on (on or always) for the visit.
const URL_ENABLED_FEATURES = new Set(["streaming.demo"]);
// What a feature needs besides the one before its dot, if any: `streaming.*` is a group, not a feature's children.
const FEATURE_REQUIRES = { "streaming.tokens": "tokens" };
// Saved per deployment path, so deployments under different paths of one domain keep their own choices.
const FEATURE_CHOICES_STORAGE_KEY = `doclang-viewer-feature-choices:${location.pathname.replace(/[^/]*$/, "")}`;
const resolvedFeatures = resolveFeatures();

/** @returns {Record<string, { present: boolean, fixed: boolean, on: boolean }>} */
function resolveFeatures() {
  const configured = window.DOCLANG_CONFIG?.features ?? {};
  const url = new URLSearchParams(location.search);
  const saved = loadFeatureChoices();
  const resolved = {};
  for (const [name, builtIn] of Object.entries(FEATURE_DEFAULTS)) {
    const mode = FEATURE_MODES.includes(configured[name]) ? configured[name] : builtIn;
    let fixed = mode === "always" || mode === "never" || !SWITCHABLE_FEATURES.has(name);
    let on = mode === "on" || mode === "always";
    // `tokens` is also how `?markup=` starts the DocLang pane: the Tokens view is the tokens feature, on.
    const markupView = name === "tokens" ? url.get("markup") : null;
    const fromUrl = url.get(name) ?? (markupView === "tokens" ? "on" : markupView === "visual" || markupView === "raw" ? "off" : null);
    // Without a switch, the URL's off means never, as in config.js.
    if (fromUrl === "never" || (fromUrl === "off" && !SWITCHABLE_FEATURES.has(name))) {
      fixed = true;
      on = false;
    } else if (!fixed) {
      // The URL's on/off is how it starts until the user switches it; from then on, their choice wins (an embedding
      // page sets the same URL at every load, so it would otherwise undo the choice each time).
      if (fromUrl === "on" || fromUrl === "off") on = fromUrl === "on";
      if (typeof saved[name] === "boolean") on = saved[name];
      if (fromUrl === "always") fixed = on = true;
    } else if (URL_ENABLED_FEATURES.has(name) && mode === "off" && (fromUrl === "on" || fromUrl === "always")) {
      on = true;
    }
    const parent = resolved[FEATURE_REQUIRES[name] ?? name.slice(0, Math.max(0, name.lastIndexOf(".")))] ?? null;
    const present = (!fixed || on) && (!parent || parent.present);
    resolved[name] = { present, fixed, on: present && on };
  }
  return resolved;
}

/** Whether the feature is there at all (for a child: and its parent). */
function isAvailable(name) {
  return resolvedFeatures[name]?.present === true;
}

/** Whether the feature starts on. */
function startsOn(name) {
  return resolvedFeatures[name]?.on === true;
}

/** Whether the user can switch the feature. */
function isSwitchable(name) {
  return isAvailable(name) && !resolvedFeatures[name].fixed;
}

function loadFeatureChoices() {
  try {
    return JSON.parse(localStorage.getItem(FEATURE_CHOICES_STORAGE_KEY) ?? "{}") ?? {};
  } catch {
    return {}; // invalid or inaccessible storage
  }
}

/**
 * Saves a choice the user made (what the URL says is never saved): it wins over the URL's on/off from now on. The
 * feature's URL parameter is dropped from the address, which no longer says how it is. Only the address is rewritten
 * (no request, no reload, no new history entry).
 */
function saveFeatureChoice(name, on) {
  try {
    localStorage.setItem(FEATURE_CHOICES_STORAGE_KEY, JSON.stringify({ ...loadFeatureChoices(), [name]: on }));
  } catch {
    /* ignore quota / private mode */
  }
  const url = new URL(location.href);
  if (url.searchParams.has(name)) {
    url.searchParams.delete(name);
    history.replaceState(history.state, "", url);
  }
}

function removeUnavailableMarkup() {
  for (const el of document.querySelectorAll("[data-requires]")) {
    if (!isAvailable(el.dataset.requires)) el.remove();
  }
  for (const el of document.querySelectorAll("[data-switch]")) {
    if (!isSwitchable(el.dataset.switch)) el.remove();
  }
  // The group of switches in Settings goes when none is left.
  const group = document.getElementById("toolbar-options-features");
  if (group && !group.querySelector("input")) group.remove();
}

const SUPPORTED_FILE_EXTENSIONS = [".dclx", ".dclg"];
/** Shortcuts with a modifier use ⌘ on Apple platforms and Ctrl elsewhere. */
const IS_APPLE_PLATFORM = /mac|iphone|ipad/i.test(navigator.userAgentData?.platform ?? navigator.platform ?? "");
const MOD_KEY_LABEL = IS_APPLE_PLATFORM ? "⌘" : "Ctrl+";
const OPEN_FILE_HINT = `Open a DocLang file (${SUPPORTED_FILE_EXTENSIONS.join(", ")}) · ${MOD_KEY_LABEL}O`;
const VIRTUAL_TEXT_TAG_HINT = "DocLang virtual <text>; wrapping tags not included in source";
const FORMULA_REWRITE_COPY = "Click to copy";
const FORMULA_REWRITE_COPIED = "Copied";
const FORMULA_REWRITE_HINT = "LaTeX rewritten for KaTeX:";
const FRAGMENT_LINK_LABEL_CROSS_PAGE = "cross-page content";
const FRAGMENT_LINK_LABEL_SAME_PAGE = "fragmented content";
const FRAGMENT_NAV_HINT_PREV = "Previous fragment";
const FRAGMENT_NAV_HINT_NEXT = "Next fragment";
const DOCLANG_NS = "https://www.doclang.ai/ns/v0";
const PAGE_IMAGE_RE = /^(\d+)\.(png|jpe?g|webp)$/i;
const NO_MARKUP = "(No markup to be shown.)";
const NO_IMAGE = "(No page image available.)";
const FILE_THUMB_PLACEHOLDER_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/></svg>`;
const PICTURE_UNAVAILABLE_ALT = "Picture asset not available";
// "image" icon: Lucide (ISC license, see vendor/lucide/LICENSE).
const PICTURE_UNAVAILABLE_SRC = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="#9ca3af" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><rect width="18" height="18" x="3" y="3" rx="2" ry="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21"/></svg>')}`;
/** Allow small embedded raster data URIs only; remote/blob/other schemes are rejected. */
const SAFE_DATA_IMAGE_RE = /^data:image\/(png|jpe?g|webp|gif);base64,/i;
const MAX_DATA_IMAGE_URI_LENGTH = 2 * 1024 * 1024; // 2 MiB
const ZIP_MAX_ENTRIES = 5000;
const ZIP_MAX_ENTRY_COMPRESSED_BYTES = 128 * 1024 * 1024; // 128 MiB
const ZIP_MAX_ENTRY_UNCOMPRESSED_BYTES = 128 * 1024 * 1024; // 128 MiB
const ZIP_MAX_TOTAL_UNCOMPRESSED_BYTES = 512 * 1024 * 1024; // 512 MiB
const ZIP_MAX_COMPRESSION_RATIO = 100; // uncompressed / compressed
const LONG_EMBEDDED_URI_PREVIEW_LENGTH = 30;
const HEAD_TAGS = new Set([
  "label", "thread", "xref", "href", "layer", "location", "caption", "description", "summary", "custom",
]);
const SEMANTIC_TAGS = new Set([
  "text", "heading", "footnote", "page_header", "page_footer", "field_region", "list", "table", "index",
  "formula", "code", "picture", "marker", "group", "surface", "field_heading", "field_item", "key", "value", "hint",
  "caption", "page_break", "track",
]);
const CELL_TOKENS = new Set(["fcel", "ecel", "ched", "rhed", "corn", "srow", "lcel", "ucel", "xcel", "nl"]);
const CELL_CONTENT_TAGS = new Set(["fcel", "ecel", "ched", "rhed", "corn", "srow"]);
const CELL_SPAN_TAGS = new Set(["lcel", "ucel", "xcel"]);
const OTSL_CONTAINER_TAGS = new Set(["table", "index", "tabular"]);
const TABLE_CONTENT_CONTAINER_TAGS = new Set(["table", "tabular"]);
const INDEX_CONTENT_CONTAINER_TAGS = new Set(["index"]);
const RENDER_BLOCK_TAGS = new Set([
  "text", "heading", "field_heading", "footnote", "page_header", "page_footer", "list", "code", "formula", "picture", "group",
  "surface", "field_region", "field_item",
  "table", "index", "tabular",
  "track",
]);
/** Whole-track media (PR doclang#175): archive dirs audio/ and video/, files named {N}.{ext} by track order. */
const TRACK_VIDEO_EXTS = ["mp4", "webm", "mkv", "mov", "m4v", "ogv"];
const TRACK_AUDIO_EXTS = ["mp3", "m4a", "ogg", "opus", "wav"];
/** Timestamp component elements inside a cue block, in order of magnitude. */
const TRACK_TS_TAGS = new Set(["hours", "minutes", "seconds", "msecs"]);
const RENDER_FORMAT_TAGS = new Set([
  "bold", "italic", "underline", "strikethrough", "superscript", "subscript", "handwriting", "rtl", "content",
]);
const FORMAT_HTML_TAG = {
  bold: "strong",
  italic: "em",
  underline: "u",
  strikethrough: "s",
  superscript: "sup",
  subscript: "sub",
};

function isTextLikeNode(node) {
  return node.nodeType === Node.TEXT_NODE || node.nodeType === Node.CDATA_SECTION_NODE;
}

function isWhitespaceOnlyText(node) {
  return isTextLikeNode(node) && !node.textContent.trim();
}

function markupAttributes(el) {
  return [...el.attributes]
    .filter((a) => a.name !== "xmlns" || a.value !== DOCLANG_NS)
    .map((a) => ({ name: a.name, value: a.value }));
}

function xmlSpan(className, text, { ghost = false } = {}) {
  const span = document.createElement("span");
  span.className = ghost ? `${className} markup-ghost-tag-part` : className;
  span.textContent = text;
  return span;
}

function createMarkupLineRow(depth, { foldToggle = false } = {}) {
  const line = createMarkupLine();
  line.style.setProperty("--markup-depth", String(depth));

  const row = document.createElement("span");
  row.className = "markup-line-content";

  const gutter = document.createElement("span");
  gutter.className = "markup-gutter";
  gutter.setAttribute("aria-hidden", "true");
  if (foldToggle) gutter.appendChild(createMarkupFoldToggle());
  row.appendChild(gutter);

  const body = document.createElement("span");
  body.className = "markup-line-body";
  row.appendChild(body);

  line.appendChild(row);
  return { line, content: body };
}

function isTruncatableEmbeddedImageUri(value) {
  if (!value || value.length <= LONG_EMBEDDED_URI_PREVIEW_LENGTH) return false;
  return /^(data:image\/|blob:)/i.test(value);
}

function formatCompactByteSize(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) {
    const kb = bytes / 1024;
    return kb < 10 ? `${kb.toFixed(1)} KB` : `${Math.round(kb)} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatEmbeddedUriSizeLabel(value) {
  if (/^blob:/i.test(value)) {
    return value.length >= 1024 ? `${Math.round(value.length / 1024)} KB URL` : `${value.length} char URL`;
  }
  const comma = value.indexOf(",");
  if (comma === -1) return "embedded data";
  const header = value.slice(0, comma);
  const payload = value.slice(comma + 1).replace(/\s/g, "");
  const mime = /^data:([^;,]+)/i.exec(header)?.[1] ?? "";
  const shortMime = mime.startsWith("image/") ? mime.slice(6) : (mime || "data");
  const bytes = Math.floor(payload.replace(/=+$/, "").length * 3 / 4);
  return `${shortMime} · ${formatCompactByteSize(bytes)}`;
}

function createEmbeddedUriContinuationPanel(value, depth) {
  const { line, content } = createMarkupLineRow(depth);
  line.className = "markup-line markup-embedded-uri-panel";
  const body = document.createElement("div");
  body.className = "markup-embedded-uri-panel-body";
  body.textContent = value;
  body.addEventListener("click", (e) => e.stopPropagation());
  content.appendChild(body);
  return line;
}

function createTruncatableMarkupAttrValue(value) {
  const wrapper = document.createElement("span");
  wrapper.className = "xml-attr-value xml-attr-value-truncatable";
  wrapper.dataset.fullValue = value;

  const text = document.createElement("span");
  text.className = "xml-attr-value-text";
  text.textContent = value.slice(0, LONG_EMBEDDED_URI_PREVIEW_LENGTH);

  const toggle = document.createElement("button");
  toggle.type = "button";
  toggle.className = "xml-attr-value-chip";
  const sizeLabel = formatEmbeddedUriSizeLabel(value);
  toggle.dataset.collapsedLabel = sizeLabel;
  toggle.setAttribute("aria-expanded", "false");
  toggle.setAttribute("aria-label", `Show full value (${sizeLabel})`);

  const label = document.createElement("span");
  label.className = "xml-attr-value-chip-label";
  label.textContent = sizeLabel;
  toggle.appendChild(label);

  wrapper.append(text, toggle);
  return wrapper;
}

function appendMarkupAttrValue(line, value) {
  if (isTruncatableEmbeddedImageUri(value)) {
    line.appendChild(createTruncatableMarkupAttrValue(value));
  } else {
    line.appendChild(xmlSpan("xml-attr-value", value));
  }
}

function toggleTruncatableMarkupAttrValue(toggle) {
  const wrapper = toggle.closest(".xml-attr-value-truncatable");
  if (!wrapper) return;

  const markupLine = wrapper.closest(".markup-line");
  const fullValue = wrapper.dataset.fullValue ?? "";
  const label = toggle.querySelector(".xml-attr-value-chip-label");
  const collapsedLabel = toggle.dataset.collapsedLabel ?? label?.textContent ?? "";
  const expanded = toggle.getAttribute("aria-expanded") === "true";

  if (expanded) {
    toggle.setAttribute("aria-expanded", "false");
    toggle.setAttribute("aria-label", `Show full value (${collapsedLabel})`);
    if (label) label.textContent = collapsedLabel;
    markupLine?.nextElementSibling?.classList.contains("markup-embedded-uri-panel")
      && markupLine.nextElementSibling.remove();
    return;
  }

  toggle.setAttribute("aria-expanded", "true");
  toggle.setAttribute("aria-label", "Hide full value");
  if (label) label.textContent = "hide";
  if (!markupLine || markupLine.nextElementSibling?.classList.contains("markup-embedded-uri-panel")) {
    return;
  }
  const depth = Number(markupLine.style.getPropertyValue("--markup-depth") || 0);
  markupLine.insertAdjacentElement("afterend", createEmbeddedUriContinuationPanel(fullValue, depth));
}

function appendMarkupAttributes(line, attributes) {
  for (const { name, value } of attributes) {
    line.appendChild(document.createTextNode(" "));
    line.appendChild(xmlSpan("xml-attr-name", name));
    line.appendChild(xmlSpan("xml-bracket", '="'));
    appendMarkupAttrValue(line, value);
    line.appendChild(xmlSpan("xml-bracket", '"'));
  }
}

function appendMarkupTextContent(line, text) {
  const cdataMatch = /^<!\[CDATA\[([\s\S]*)\]\]>$/.exec(text);
  if (cdataMatch) {
    line.appendChild(xmlSpan("xml-cdata-delimiter", "<![CDATA["));
    line.appendChild(xmlSpan("xml-cdata", cdataMatch[1]));
    line.appendChild(xmlSpan("xml-cdata-delimiter", "]]>"));
    return;
  }
  line.appendChild(xmlSpan("xml-text", text));
}

function createMarkupLine() {
  const line = document.createElement("div");
  line.className = "markup-line";
  return line;
}

function appendOpenTagContent(line, tag, attributes, ghost = false) {
  line.appendChild(xmlSpan("xml-bracket", "<", { ghost }));
  line.appendChild(xmlSpan("xml-tag", tag, { ghost }));
  appendMarkupAttributes(line, attributes);
  line.appendChild(xmlSpan("xml-bracket", ">", { ghost }));
}

function createMarkupFoldToggle() {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "markup-fold-toggle";
  btn.setAttribute("aria-expanded", "true");
  btn.setAttribute("aria-label", "Collapse");
  return btn;
}

function appendMarkupFoldableOpen(parent, depth, tag, attributes, tagHint) {
  const ghost = Boolean(tagHint);
  const { line, content } = createMarkupLineRow(depth, { foldToggle: true });
  line.classList.add("markup-line-open");
  appendOpenTagContent(content, tag, attributes, ghost);

  const suffix = document.createElement("span");
  suffix.className = "markup-fold-suffix";
  suffix.appendChild(xmlSpan("xml-bracket", "...", { ghost }));
  suffix.appendChild(xmlSpan("xml-bracket", "</", { ghost }));
  suffix.appendChild(xmlSpan("xml-tag", tag, { ghost }));
  suffix.appendChild(xmlSpan("xml-bracket", ">", { ghost }));
  content.appendChild(suffix);
  parent.appendChild(line);
}

function appendMarkupCloseTag(parent, depth, tag, tagHint) {
  const ghost = Boolean(tagHint);
  const { line, content } = createMarkupLineRow(depth);
  content.appendChild(xmlSpan("xml-bracket", "</", { ghost }));
  content.appendChild(xmlSpan("xml-tag", tag, { ghost }));
  content.appendChild(xmlSpan("xml-bracket", ">", { ghost }));
  parent.appendChild(line);
}

function appendMarkupSelfClosingTag(parent, depth, tag, attributes) {
  const { line, content } = createMarkupLineRow(depth);
  content.appendChild(xmlSpan("xml-bracket", "<"));
  content.appendChild(xmlSpan("xml-tag", tag));
  appendMarkupAttributes(content, attributes);
  content.appendChild(xmlSpan("xml-bracket", "/>"));
  parent.appendChild(line);
}

function appendMarkupInlineElement(parent, depth, tag, attributes, text) {
  const { line, content } = createMarkupLineRow(depth);
  appendOpenTagContent(content, tag, attributes);
  appendMarkupTextContent(content, text);
  content.appendChild(xmlSpan("xml-bracket", "</"));
  content.appendChild(xmlSpan("xml-tag", tag));
  content.appendChild(xmlSpan("xml-bracket", ">"));
  parent.appendChild(line);
}

function appendMarkupTextLine(parent, depth, text, node = null) {
  const { line, content } = createMarkupLineRow(depth);
  appendMarkupTextContent(content, text);
  // A space that starts a line of text is read from the line break before it (DocLang 0.9): it stays in the text, for
  // copying and tokens, but does not indent the line. In <content> it is the text itself, and shows.
  if (text.startsWith(" ") && localName(node?.parentElement ?? parent) !== "content") line.classList.add("markup-line-lead-space");
  parent.appendChild(line);
}

/** Text as DocLang 0.9 reads it: whitespace collapsed, with a space at an edge only where `kept` says it counts. */
function canonicalWhitespace(text, kept) {
  const core = text.replace(/^[ \t\r\n]+|[ \t\r\n]+$/g, "").replace(/[ \t\r\n]+/g, " ");
  if (!core) return kept?.only ? " " : "";
  return `${kept?.lead ? " " : ""}${core}${kept?.trail ? " " : ""}`;
}

function formatMarkupTextNode(node) {
  if (node.nodeType === Node.CDATA_SECTION_NODE) {
    return `<![CDATA[${node.textContent ?? ""}]]>`;
  }
  // <content> has xml:space="preserve" semantics: its whitespace is significant.
  if (node.parentElement && localName(node.parentElement) === "content") return node.textContent;
  return canonicalWhitespace(node.textContent, markupSpaces.get(node));
}

function serializeMarkupTextNodes(nodes) {
  return [...nodes]
    // Whitespace is layout, except in <content>, where it is the text itself.
    .filter((n) => isTextLikeNode(n) && (!isWhitespaceOnlyText(n) || localName(n.parentElement) === "content"))
    .map(formatMarkupTextNode)
    .join("");
}
const PAGE_WHEEL_COOLDOWN_MS = 200;
const PAGE_WHEEL_PIXEL_THRESHOLD = 4;
const PAGE_WHEEL_GESTURE_MS = 100;
const OVERLAY_BADGE_FONT_SIZE = 11 * 1.5 * 0.8;
const OVERLAY_BADGE_PAD_X = 3;
const OVERLAY_BADGE_PAD_Y = 2;
const OVERLAY_BADGE_RADIUS_SCREEN_PX = 3;
/** Demo page size; overlay lengths are calibrated to match pre-fix sizing on these images. */
const OVERLAY_REF_IMAGE_WIDTH = 1224;
const OVERLAY_REF_IMAGE_HEIGHT = 1584;
const PAGE_ZOOM_DEFAULT = 100;
/** The zoom goes below 100% (the fit), to see a page whole when it fits the width, or several pages at once. */
const PAGE_ZOOM_MIN = 20;
/** Dragging the zoom this close to 100% (the fit) stays at 100%. */
const PAGE_ZOOM_SNAP = 5;
const PAGE_LAYOUT_MODE_STORAGE_KEY = "doclang-viewer-page-layout-mode";
const PAGE_FIT_MODE_STORAGE_KEY = "doclang-viewer-page-fit-mode";
const PAGE_PAN_DRAG_THRESHOLD = 5;
const PAGE_VIEW_BORDER_PX = 2;
const LAYOUT_STORAGE_KEY = "doclang-viewer-pane-layout";
const OVERLAY_PREFS_STORAGE_KEY = "doclang-viewer-overlay-prefs";
const HOTKEYS_STORAGE_KEY = "doclang-viewer-hotkeys-enabled";
const THEME_STORAGE_KEY = "doclang-viewer-theme"; // also read by the inline script in index.html
const THEMES = ["system", "light", "dark"];
// Package relationships of the original source (DocLang 0.10, spec "Original source").
const PACKAGE_RELATIONSHIPS_NS = "http://schemas.openxmlformats.org/package/2006/relationships";
const SOURCE_RELATIONSHIP_TYPE = "http://doclang.ai/ns/package/2026/relationships/source";
const SOURCE_METADATA_RELATIONSHIP_TYPE = "http://doclang.ai/ns/package/2026/relationships/source-metadata";
const SOURCE_METADATA_NS = "http://doclang.ai/ns/package/2026/source-metadata";
const TOKEN_PREFS_STORAGE_KEY = "doclang-viewer-token-prefs";
const READING_LAYOUT_MODE_STORAGE_KEY = "doclang-viewer-reading-layout-mode";
const MARKUP_VIEW_MODE_STORAGE_KEY = "doclang-viewer-markup-view-mode";
const READING_OVERLAY_PREFS_STORAGE_KEY = "doclang-viewer-reading-overlay-prefs";
const PANE_KEYS = ["file", "page", "markup", "reading"];
/** The panes by the names the UI gives them, as the URL takes them (`?panes=original,preview`): their keys. */
const URL_PANE_NAMES = { files: "file", original: "page", markup: "markup", preview: "reading" };
/** The reading layouts by their UI names (`?reading=flowing`). */
const URL_READING_NAMES = { paged: "paged", flowing: "pageless" };
const DEFAULT_PANE_RATIOS = [1, 1, 1, 1];
const DEFAULT_USER_PANE_VISIBLE = { file: false, page: true, markup: true, reading: true };

const ARROW_STYLE_STORAGE_KEY = "doclang-viewer-arrow-styles";
/** Arrow-based overlay layers and the plumbing that maps each to its CSS + SVG marker. */
const ARROW_LAYERS = {
  readingOrder: { cssKey: "reading-order", colorVar: "--overlay-reading-order", markerId: "reading-order-arrowhead", defaultStyle: "solid" },
  fragment: { cssKey: "fragment", colorVar: "--overlay-fragment", markerId: "fragment-arrowhead", defaultStyle: "dashed" },
  xref: { cssKey: "xref", colorVar: "--kind-footnote", markerId: "xref-arrowhead", defaultStyle: "solid" },
  caption: { cssKey: "caption", colorVar: "--kind-caption", markerId: "caption-arrowhead", defaultStyle: "solid" },
  keyValue: { cssKey: "key-value", colorVar: "--overlay-key-value", markerId: "key-value-arrowhead", defaultStyle: "solid" },
};
const ARROW_STYLE_FIELD_DEFAULTS = { width: 1.5, head: 5 };
const ARROW_DASH_VALUES = { solid: "none", dashed: "6 4", dotted: "1.5 3.5" };
/** @type {Record<string, { color?: string, width?: number, head?: number, style?: string }>} */
let arrowStyles = loadArrowStyles();

/** @type {{ markupXml: string, pageImages: Map<number, string>, assetUrls: Map<string, string>, currentPage: number, pageCount: number, segments: Element[][], defaultResolution: { width: number, height: number }, elementIds: Map<Element, string>, idToElement: Map<string, Element>, hasPageView: boolean, markupOnly: boolean, docRoot: Element, threadPagesById: Map<string, Set<number>>, elementPageByEl: Map<Element, number>, threadNavByElement: Map<Element, { prev: Element | null, next: Element | null }>, pendingSelectElement: Element | null, readingOrder: Element[], readingOrderIndexByElement: Map<Element, number>, pageViewOverlay: { boxes: object[], readingOrderSteps: { box: object, elementId: string }[] } | null } | null} */
let state = null;
let fileCatalog = [];

const changeBanner = {
  root: document.getElementById("file-change-banner"),
  text: document.getElementById("file-change-text"),
  reload: document.getElementById("btn-file-reload"),
  dismiss: document.getElementById("btn-file-change-dismiss"),
};
/** The entry the banner currently refers to, and the version already dismissed. */
let changeBannerEntry = null;
let dismissedChange = null;
/** Hides a note the banner shows on its own (showFileNote()). */
let changeBannerTimer = 0;
let activeFileIndex = -1;
let filePaneUserToggled = false;
/** @type {ResizeObserver | null} */
let pagePaneResizeObserver = null;
/** @type {ResizeObserver | null} */
let pagedPaneResizeObserver = null;
/** @type {string | null} */
let selectedElementId = null;
/** Whether editing is switched on (Settings > Editing); never on when the deployment lacks it. */
let editingOn = startsOn("editing");
// `live`: a document still being written by its host traces itself, the cursor at the end of what is written so far.
/** Trace speeds, in tokens per second; the stream demo plays at them too. */
const TRACE_SPEEDS = [5, 10, 50, 100, 500, 1000];
const tokenLens = { active: startsOn("tokens"), cursor: -Infinity, playing: false, live: false, speed: 100, frame: 0, currentId: null, syncing: false, effects: false, lastTs: 0 };
/** The stream demo (streaming.demo): what it plays, and its bar; see streamDemoOn(). */
/**
 * @type {null | { entry: object, text: string, cuts: number[], at: number, pages: Map<number, Blob>, frame: number,
 *   playing: boolean, waitUntil: number, lastTs: number }}
 */
let streamDemo = null;
/** Seconds before the first token, and after each element written (the speed is the trace's: tokenLens.speed). */
const streamDemoSettings = { startDelay: 0, elementWait: 0 };
let streamDemoBar = null;
/** @type {{ svg: SVGSVGElement, range: { start: number, end: number }, items: object[], current: object | null } | null} */
let tokenLayer = null;
/**
 * A list item selects at two levels that share one element id (its <ldiv/>): the item itself ("item": marker, delete)
 * and the virtual text that follows it ("text": content, bbox, layer, thread). Everything else is "text".
 */
let selectedFacet = "text";
let showAllBboxes = true;
let showLayoutBadges = true;
let showCaptionLinks = false;
let showPictureContents = false;
let showTableContents = false;
let showIndexContents = false;
let showFragmentLinks = false;
let showXrefLinks = false;
let showKeyValueLinks = false;
let showReadingOrder = false;
let showReadingFurniture = true;
let showReadingBackground = true;
let showReadingBboxes = true;
/** The look of the Paged Preview's boxes: what is left out follows the theme. @type {{ color?: string, width?: number, style?: string }} */
let readingBboxStyle = {};
let cropPictures = true;
/** Whether a click on a Preview link opens its target. */
let clickableLinks = false;
/** The Preview's chips on pictures, with their class and description (see pictureDetailsChip()). */
let showPictureDetails = true;
/** The Preview's picture contents: open in the Flowing layout, placed on the page in the Paged one. */
let showReadingPictureContents = true;
/** @type {"pageless" | "paged"} */
let readingLayoutMode = "paged";
/** The DocLang pane's view of choice, for any document; Raw is read-only for one that cannot be edited. @type {"visual" | "raw"} */
let markupViewMode = "visual";
let showLayoutBody = true;
let showLayoutFurniture = true;
let showLayoutBackground = true;
/** Element types (tag names) offered in the Overlays → Types filter, in panel order. */
const OVERLAY_TYPE_FILTERS = [
  "text", "heading", "caption", "footnote", "page_header", "page_footer", "list", "table", "index",
  "formula", "code", "picture", "marker", "group", "surface", "field_region", "field_heading", "field_item",
  "key", "value", "hint",
];
/** Types whose nested contents get their own toggle in the Types panel. */
const OVERLAY_TYPES_WITH_CONTENTS = new Set(["picture", "table", "index"]);
/** @type {Set<string>} element types whose bboxes are filtered out of the page overlay */
let hiddenOverlayTypes = new Set();
/** Overlays-panel toggles that are persisted to the browser. Closures read/write the flags above. */
const OVERLAY_PREF_ACCESSORS = {
  showAllBboxes: { get: () => showAllBboxes, set: (v) => { showAllBboxes = v; }, el: () => els.showAllBboxes, def: true },
  showLayoutBadges: { get: () => showLayoutBadges, set: (v) => { showLayoutBadges = v; }, el: () => els.showLayoutBadges, def: true },
  showLayoutBody: { get: () => showLayoutBody, set: (v) => { showLayoutBody = v; }, el: () => els.showLayoutBody, def: true },
  showLayoutFurniture: { get: () => showLayoutFurniture, set: (v) => { showLayoutFurniture = v; }, el: () => els.showLayoutFurniture, def: true },
  showLayoutBackground: { get: () => showLayoutBackground, set: (v) => { showLayoutBackground = v; }, el: () => els.showLayoutBackground, def: true },
  showReadingOrder: { get: () => showReadingOrder, set: (v) => { showReadingOrder = v; }, el: () => els.showReadingOrder, def: false },
  showPictureContents: { get: () => showPictureContents, set: (v) => { showPictureContents = v; }, el: () => els.showPictureContents, def: false },
  showTableContents: { get: () => showTableContents, set: (v) => { showTableContents = v; }, el: () => els.showTableContents, def: false },
  showIndexContents: { get: () => showIndexContents, set: (v) => { showIndexContents = v; }, el: () => els.showIndexContents, def: false },
  showFragmentLinks: { get: () => showFragmentLinks, set: (v) => { showFragmentLinks = v; }, el: () => els.showFragmentLinks, def: false },
  showXrefLinks: { get: () => showXrefLinks, set: (v) => { showXrefLinks = v; }, el: () => els.showXrefLinks, def: false },
  showCaptionLinks: { get: () => showCaptionLinks, set: (v) => { showCaptionLinks = v; }, el: () => els.showCaptionLinks, def: false },
  showKeyValueLinks: { get: () => showKeyValueLinks, set: (v) => { showKeyValueLinks = v; }, el: () => els.showKeyValueLinks, def: false },
};
let pageSettingsOpen = false;
let readingSettingsOpen = false;
let helpOverlayOpen = false;
let pageZoomPercent = PAGE_ZOOM_DEFAULT;
/** "single": one page at a time; "continuous": every page in one vertical stream, fit to the pane's width. */
let pageLayoutMode = "continuous";
/** What 100% zoom is in the Original: "page", a whole page fits the pane; "width", a page fits its width. */
let pageFitMode = "page";
/**
 * The continuous stream of the Original pane, while it shows. Only the current page's view is live (selection,
 * editing, tokens); the others carry overlays built in their own id space, and a click on one makes it current.
 * @type {{ port: HTMLElement, inner: HTMLElement, connectors: SVGSVGElement, pages: { pageNum: number, wrap: HTMLElement, img: HTMLImageElement }[], urls: string[], state: object | null, entry?: object, sticky: { page: number, scrollTop: number } | null, scrollFrame: number, fallbackAspect: number, loadedAspect?: boolean } | null}
 */
let pageStream = null;
/** @type {{ scrollTop: number, scrollLeft: number, fallbackAspect: number } | null} where a rebuilt stream picks up */
let streamRestore = null;
/** @type {Map<HTMLElement, { page: number, scrollTop: number }>} a page that stays current while its pane barely moves */
const paneSticky = new Map();
/**
 * Only scrolling done by the user moves the current page in the DocLang and Preview panes: they also scroll by
 * themselves (to follow the current page, or to show a selection), and that must not move it back.
 * @type {Map<HTMLElement, { at: number, held: boolean }>}
 */
const paneUserScroll = new Map();
/** @type {{ pointerId: number, startX: number, startY: number, scrollLeft: number, scrollTop: number, moved: boolean } | null} */
let pagePanDrag = null;
let pagePanSuppressClick = false;
/** @type {{ w: number, h: number, imgW: number, imgH: number, mode: string, fitScale: number } | null} */
let pageLayoutCache = null;
/** @type {{ file: boolean, page: boolean, markup: boolean, reading: boolean }} */
let userPaneVisible = { ...DEFAULT_USER_PANE_VISIBLE };
/** @type {number[]} */
let paneRatios = [...DEFAULT_PANE_RATIOS];
/** Where the Files pane sits: a column left or right of the other panes, or a row above or below them. */
let filePanePlacement = "top";
const FILE_PANE_PLACEMENTS = ["top", "bottom", "left", "right"]; // the rows, then the columns
/**
 * Files shows the file names only (no thumbnails), or thumbnails with names: its splitter snaps between the two. Kept
 * per orientation: a row (top, bottom) starts with the names only, a column (left, right) with the thumbnails.
 */
const DEFAULT_FILE_NAMES_ONLY = { row: true, column: false };
let fileNamesOnlyBy = { ...DEFAULT_FILE_NAMES_ONLY };

function fileOrientation() {
  return filePanePlacement === "top" || filePanePlacement === "bottom" ? "row" : "column";
}

function fileNamesOnly() {
  return fileNamesOnlyBy[fileOrientation()];
}

let toolbarOptionsOpen = false;
let hotkeysEnabled = true;
let themePref = "system";
/** The theme the host page set (`doclang-viewer:configure`), over the user's choice; not saved. */
let hostTheme = null;
/** The host window and its origin, once it has posted. */
let hostLink = null;
/** Extensions of the files the host takes, e.g. `[".png", ".pdf"]` (`doclang-viewer:configure`). */
let hostAccept = [];
let fileDownloadMenu = null;
const systemDarkQuery = window.matchMedia("(prefers-color-scheme: dark)");
/** @type {{ physicalSplitterIndex: number, leftKey: string, rightKey: string, startX: number, leftStart: number, rightStart: number, pointerId: number } | null} */
let paneDrag = null;
// Generated before `els` so the per-type "contents" checkboxes it creates resolve below.
buildOverlayTypeControls(document.getElementById("arrow-fields-types"));
const els = {
  openFileBtn: document.getElementById("open-file-btn"),
  emptyStateFileTypes: document.getElementById("empty-state-file-types"),
  docLabel: document.getElementById("doc-label"),
  filePane: document.getElementById("file-pane"),
  filePaneCloseAll: document.getElementById("btn-file-pane-close-all"),
  pageNav: document.getElementById("page-nav"),
  pageIndicator: document.getElementById("page-indicator"),
  pageNumberInput: document.getElementById("page-number-input"),
  pageCountIndicator: document.getElementById("page-count-indicator"),
  layoutNav: document.getElementById("layout-nav"),
  tokenNav: document.getElementById("token-nav"),
  tokenStartBtn: document.getElementById("btn-token-start"),
  tokenPrevBtn: document.getElementById("btn-token-prev"),
  tokenNextBtn: document.getElementById("btn-token-next"),
  btnBboxPrev: document.getElementById("btn-bbox-prev"),
  btnBboxNext: document.getElementById("btn-bbox-next"),
  btnFirst: document.getElementById("btn-first"),
  btnPrev: document.getElementById("btn-prev"),
  btnNext: document.getElementById("btn-next"),
  showAllBboxes: document.getElementById("show-all-bboxes"),
  showLayoutBadges: document.getElementById("show-layout-badges"),
  showLayoutBadgesLabel: document.getElementById("show-layout-badges-label"),
  settingsToggle: document.getElementById("btn-settings-toggle"),
  readingSettingsToggle: document.getElementById("btn-reading-settings-toggle"),
  pageSettingsLayer: document.getElementById("page-settings-layer"),
  pageSettingsScrim: document.getElementById("page-settings-scrim"),
  pageSettingsClose: document.getElementById("btn-page-settings-close"),
  readingSettingsLayer: document.getElementById("reading-settings-layer"),
  readingSettingsScrim: document.getElementById("reading-settings-scrim"),
  readingSettingsClose: document.getElementById("btn-reading-settings-close"),
  helpOverlayLayer: document.getElementById("help-overlay-layer"),
  helpOverlayScrim: document.getElementById("help-overlay-scrim"),
  helpOverlayClose: document.getElementById("btn-help-overlay-close"),
  showReadingFurniture: document.getElementById("show-reading-furniture"),
  showReadingFurnitureLabel: document.getElementById("show-reading-furniture-label"),
  showReadingBackground: document.getElementById("show-reading-background"),
  showReadingBackgroundLabel: document.getElementById("show-reading-background-label"),
  showReadingLayers: document.getElementById("show-reading-layers"),
  showReadingBboxes: document.getElementById("show-reading-bboxes"),
  readingBboxStyleBtn: document.getElementById("btn-reading-bbox-style"),
  readingBboxFields: document.getElementById("reading-bbox-fields"),
  showReadingBboxesLabel: document.getElementById("show-reading-bboxes-label"),
  cropPictures: document.getElementById("crop-pictures"),
  cropPicturesLabel: document.getElementById("crop-pictures-label"),
  clickableLinks: document.getElementById("clickable-links"),
  pictureDetails: document.getElementById("picture-details"),
  readingPictureContents: document.getElementById("reading-picture-contents"),
  showCaptionLinks: document.getElementById("show-caption-links"),
  showCaptionLinksLabel: document.getElementById("show-caption-links-label"),
  layoutLayersLabel: document.getElementById("layout-layers-label"),
  layoutTypesLabel: document.getElementById("layout-types-label"),
  layoutTypesFields: document.getElementById("arrow-fields-types"),
  showLayoutBody: document.getElementById("show-layout-body"),
  showLayoutBodyLabel: document.getElementById("show-layout-body-label"),
  showLayoutFurniture: document.getElementById("show-layout-furniture"),
  showLayoutFurnitureLabel: document.getElementById("show-layout-furniture-label"),
  showLayoutBackground: document.getElementById("show-layout-background"),
  showLayoutBackgroundLabel: document.getElementById("show-layout-background-label"),
  showPictureContents: document.getElementById("show-picture-contents"),
  showTableContents: document.getElementById("show-table-contents"),
  showIndexContents: document.getElementById("show-index-contents"),
  showFragmentLinks: document.getElementById("show-fragment-links"),
  showFragmentLinksLabel: document.getElementById("show-fragment-links-label"),
  showXrefLinks: document.getElementById("show-xref-links"),
  showXrefLinksLabel: document.getElementById("show-xref-links-label"),
  showKeyValueLinks: document.getElementById("show-key-value-links"),
  showKeyValueLinksLabel: document.getElementById("show-key-value-links-label"),
  showReadingOrder: document.getElementById("show-reading-order"),
  showReadingOrderLabel: document.getElementById("show-reading-order-label"),
  pageZoom: document.getElementById("page-zoom"),
  pageZoomLabel: document.getElementById("page-zoom-label"),
  pageZoomReset: document.getElementById("page-zoom-reset"),
  pageZoomTrack: document.getElementById("page-zoom-track"),
  pageZoomFitMark: document.getElementById("page-zoom-fit-mark"),
  pageLayoutToggle: document.getElementById("page-layout-toggle"),
  pageLayoutSingleBtn: document.getElementById("btn-page-layout-single"),
  pageLayoutContinuousBtn: document.getElementById("btn-page-layout-continuous"),
  pageFitPageBtn: document.getElementById("btn-page-fit-page"),
  pageFitWidthBtn: document.getElementById("btn-page-fit-width"),
  main: document.getElementById("main"),
  emptyState: document.getElementById("empty-state"),
  emptyStateLoading: document.getElementById("empty-state-loading"),
  emptyStatePrompt: document.getElementById("empty-state-prompt"),
  markupPane: document.getElementById("markup-pane"),
  editingToggle: document.getElementById("toggle-editing"),
  tokenBar: document.getElementById("token-bar"),
  tokenPlayBtn: document.getElementById("btn-token-play"),
  tokenScrub: document.getElementById("token-scrub"),
  tokenSpeed: document.getElementById("token-speed"),
  tokenSpeedBtn: document.getElementById("token-speed-btn"),
  tokenSpeedMenu: document.getElementById("token-speed-menu"),
  tokenCounter: document.getElementById("token-counter"),
  renderedPane: document.getElementById("rendered-pane"),
  pagePane: document.getElementById("page-pane"),
  paneFile: document.querySelector(".pane-file"),
  panePageView: document.querySelector(".pane-page-view"),
  paneMarkup: document.querySelector(".pane-markup"),
  paneReading: document.querySelector(".pane-reading"),
  splitters: [
    document.getElementById("splitter-0"),
    document.getElementById("splitter-1"),
    document.getElementById("splitter-2"),
  ],
  toolbarOptionsBtn: document.getElementById("btn-toolbar-options"),
  toolbarOptionsPanel: document.getElementById("toolbar-options-panel"),
  toolbarOptionsClose: document.getElementById("btn-toolbar-options-close"),
  toggleFilePane: document.getElementById("toggle-file-pane"),
  toggleFilePaneLabel: document.getElementById("toggle-file-pane-label"),
  togglePagePane: document.getElementById("toggle-page-pane"),
  toggleMarkupPane: document.getElementById("toggle-markup-pane"),
  toggleReadingPane: document.getElementById("toggle-reading-pane"),
  togglePagePaneLabel: document.getElementById("toggle-page-pane-label"),
  readingLayoutPagelessBtn: document.getElementById("btn-reading-layout-pageless"),
  readingLayoutPagedBtn: document.getElementById("btn-reading-layout-paged"),
  resetPaneLayoutBtn: document.getElementById("btn-reset-pane-layout"),
  toggleHotkeys: document.getElementById("toggle-hotkeys"),
  filePlacementToggle: document.getElementById("file-placement-toggle"),
  downloadFileBtn: document.getElementById("btn-download-file"),
  themeToggle: document.getElementById("theme-toggle"),
  hotkeysInfoBtn: document.getElementById("btn-hotkeys-info"),
  pageSettingsPanel: document.getElementById("page-settings"),
  overlaysReset: document.getElementById("btn-overlays-reset"),
  validateBtn: document.getElementById("btn-validate"),
  markupViewToggle: document.getElementById("markup-view-toggle"),
  viewVisualBtn: document.getElementById("btn-view-visual"),
  viewRawBtn: document.getElementById("btn-view-raw"),
  viewTokensBtn: document.getElementById("btn-view-tokens"),
  saveBtn: document.getElementById("btn-save"),
  revertBtn: document.getElementById("btn-revert"),
  pageEditBar: document.getElementById("page-edit-bar"),
  addParentBtn: document.getElementById("btn-add-parent"),
  addPrevBtn: document.getElementById("btn-add-prev"),
  addNextBtn: document.getElementById("btn-add-next"),
  addChildBtn: document.getElementById("btn-add-child"),
  addThreadBtn: document.getElementById("btn-add-thread"),
  undoBtn: document.getElementById("btn-undo"),
  redoBtn: document.getElementById("btn-redo"),
  inspector: document.getElementById("inspector"),
  editError: document.getElementById("edit-error"),
  draftProblem: document.getElementById("edit-draft-problem"),
  validationPanel: document.getElementById("validation-panel"),
  validationSummary: document.getElementById("validation-summary"),
  validationIssues: document.getElementById("validation-issues"),
  validationClose: document.getElementById("btn-validation-close"),
};

// Back to the start screen (its samples): the logo and title. Open files close, so unsaved changes are asked about
// first, as when opening a sample.
function goHome() {
  if (!confirmDiscardEditor() || !confirmDiscardUnsavedFiles()) return;
  resetViewer();
}
document.getElementById("home-link")?.addEventListener("click", (e) => {
  e.preventDefault();
  goHome();
});
// The start screen's "choose a file" opens the same dialog as the header's Open (which an embedding page may hide).
document.getElementById("choose-file-link")?.addEventListener("click", (e) => {
  e.preventDefault();
  document.getElementById("input-archive")?.click();
});
document.getElementById("input-archive")?.addEventListener("click", async (e) => {
  // The file picker keeps a handle to save to; it offers DocLang files only, so with files a host takes as well the
  // plain dialog opens (its `accept` lists both, see initFileTypeHints()).
  if (!window.showOpenFilePicker || hostAccept.length) return;
  e.preventDefault();
  try {
    const handles = await window.showOpenFilePicker({
      multiple: true,
      types: [{
        description: "Doclang documents",
        accept: {
          "application/zip": [".dclx", ".zip"],
          "application/xml": [".dclg", ".xml"],
        },
      }],
    });
    const files = await Promise.all(handles.map(async (handle) => {
      const file = await handle.getFile();
      fileHandles.set(file, handle);
      return file;
    }));
    await addFilesToCatalog(files.filter((f) => isArchiveFile(f) || isMarkupFile(f)));
  } catch (err) {
    if (err?.name !== "AbortError") alert(`Failed to open file: ${err.message}`);
  }
});
document.getElementById("input-archive")?.addEventListener("change", async (e) => {
  const files = [...e.target.files];
  e.target.value = "";
  // As if dropped: DocLang files open, and files a host takes go to it.
  const supported = files.filter((f) => isArchiveFile(f) || isMarkupFile(f));
  const forHost = files.filter((f) => !supported.includes(f) && isHostFile(f));
  if (forHost.length) await handOffToHost(forHost);
  if (supported.length) await addFilesToCatalog(supported);
});
els.btnFirst?.addEventListener("click", () => goToPage(1));
els.btnPrev?.addEventListener("click", () => goToPage(state.currentPage - 1));
els.btnNext?.addEventListener("click", () => goToPage(state.currentPage + 1));
els.btnBboxPrev?.addEventListener("click", () => navigateBbox("prev"));
els.btnBboxNext?.addEventListener("click", () => navigateBbox("next"));
els.pageNumberInput?.addEventListener("keydown", (e) => {
  if (e.key === "Enter") {
    e.preventDefault();
    commitPageNumberInput();
    els.pageNumberInput?.blur();
  } else if (e.key === "Escape") {
    e.preventDefault();
    resetPageNumberInput();
    els.pageNumberInput?.blur();
  }
});
els.pageNumberInput?.addEventListener("blur", resetPageNumberInput);
els.pageNumberInput?.addEventListener("focus", (e) => {
  e.target.select();
});
els.showAllBboxes?.addEventListener("change", () => {
  showAllBboxes = els.showAllBboxes.checked;
  syncLayoutSubtoggles();
  const img = livePageImg();
  if (img) syncOverlayBadges(img);
  applyBboxVisibility();
});
els.showLayoutBadges?.addEventListener("change", () => {
  showLayoutBadges = els.showLayoutBadges.checked;
  const img = livePageImg();
  if (img) syncOverlayBadges(img);
  applyBboxVisibility();
});
els.showCaptionLinks?.addEventListener("change", () => {
  showCaptionLinks = els.showCaptionLinks.checked;
  applyBboxVisibility();
});
els.showLayoutBody?.addEventListener("change", () => {
  showLayoutBody = els.showLayoutBody.checked;
  applyBboxVisibility();
});
els.showLayoutFurniture?.addEventListener("change", () => {
  showLayoutFurniture = els.showLayoutFurniture.checked;
  applyBboxVisibility();
});
els.showLayoutBackground?.addEventListener("change", () => {
  showLayoutBackground = els.showLayoutBackground.checked;
  applyBboxVisibility();
});
els.showPictureContents?.addEventListener("change", () => {
  showPictureContents = els.showPictureContents.checked;
  applyBboxVisibility();
});
els.showTableContents?.addEventListener("change", () => {
  showTableContents = els.showTableContents.checked;
  applyBboxVisibility();
});
els.showIndexContents?.addEventListener("change", () => {
  showIndexContents = els.showIndexContents.checked;
  applyBboxVisibility();
});
els.showFragmentLinks?.addEventListener("change", () => {
  showFragmentLinks = els.showFragmentLinks.checked;
  applyBboxVisibility();
});
els.showXrefLinks?.addEventListener("change", () => {
  showXrefLinks = els.showXrefLinks.checked;
  applyBboxVisibility();
});
els.showKeyValueLinks?.addEventListener("change", () => {
  showKeyValueLinks = els.showKeyValueLinks.checked;
  applyBboxVisibility();
});
els.showReadingOrder?.addEventListener("change", () => {
  showReadingOrder = els.showReadingOrder.checked;
  syncLayoutSubtoggles();
  const img = livePageImg();
  if (img) syncOverlayBadges(img);
  applyBboxVisibility();
});
els.settingsToggle?.addEventListener("click", () => setPageSettingsOpen(!pageSettingsOpen));
els.readingSettingsToggle?.addEventListener("click", () => setReadingSettingsOpen(!readingSettingsOpen));
els.pageSettingsClose?.addEventListener("click", () => setPageSettingsOpen(false));
els.pageSettingsScrim?.addEventListener("click", () => setPageSettingsOpen(false));
els.readingSettingsClose?.addEventListener("click", () => setReadingSettingsOpen(false));
els.readingSettingsScrim?.addEventListener("click", () => setReadingSettingsOpen(false));
els.helpOverlayClose?.addEventListener("click", () => setHelpOverlayOpen(false));
els.helpOverlayScrim?.addEventListener("click", () => setHelpOverlayOpen(false));
els.validateBtn?.addEventListener("click", onValidateClick);
// The DocLang pane's three views: Raw (the source), Visual (formatted), Tokens (formatted, with its tokens, and the
// token overlays and bar elsewhere). The tokens are the tokens feature, switched here.
async function showFormattedMarkup(withTokens) {
  if (markupEditor && !(await (editableEntry() ? applyEdit() : (closeRawView(), true)))) return;
  if (!markupEditor) setMarkupViewMode("visual");
  if (tokenLens.active !== withTokens) {
    setTokenLensActive(withTokens);
    saveFeatureChoice("tokens", withTokens);
  }
  syncEditUi();
}
els.viewVisualBtn?.addEventListener("click", () => showFormattedMarkup(false));
els.viewTokensBtn?.addEventListener("click", () => showFormattedMarkup(true));
els.viewRawBtn?.addEventListener("click", () => {
  if (tokenLens.active && isSwitchable("tokens")) {
    setTokenLensActive(false);
    saveFeatureChoice("tokens", false);
  }
  openRawView();
});
els.saveBtn?.addEventListener("click", saveActiveFile);
els.revertBtn?.addEventListener("click", revertActiveFile);
els.addParentBtn?.addEventListener("click", () => toggleAddElement("parent"));
els.addPrevBtn?.addEventListener("click", () => toggleAddElement("prev"));
els.addNextBtn?.addEventListener("click", () => toggleAddElement("next"));
els.addChildBtn?.addEventListener("click", () => toggleAddElement("child"));
els.addThreadBtn?.addEventListener("click", toggleThread);
els.undoBtn?.addEventListener("click", undoLastEdit);
els.redoBtn?.addEventListener("click", redoLastEdit);
window.addEventListener("beforeunload", (e) => {
  if (fileCatalog.some((entry) => entry.dirty)) e.preventDefault();
});
els.validationClose?.addEventListener("click", () => setValidationPanelOpen(false));
/** True when a keydown should be left alone because it's headed for a form control, not a shortcut. */
function isTypingTarget(el) {
  if (!el) return false;
  const tag = el.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || el.isContentEditable;
}
/** True when a modifier is held that turns a plain key into a browser/OS shortcut (e.g. Cmd+R to reload). */
function hasShortcutModifier(e) {
  return e.ctrlKey || e.metaKey || e.altKey;
}
function setHelpOverlayOpen(open) {
  helpOverlayOpen = open;
  if (els.helpOverlayLayer) els.helpOverlayLayer.hidden = !open;
}
document.addEventListener("keydown", (e) => {
  if (e.key !== "Escape") return;
  if (helpOverlayOpen) setHelpOverlayOpen(false);
  else if (toolbarOptionsOpen) setToolbarOptionsOpen(false);
  else if (pageSettingsOpen) setPageSettingsOpen(false);
  else if (readingSettingsOpen) setReadingSettingsOpen(false);
  else if (tokenLens.playing) {
    e.preventDefault(); // used: nothing else acts on this Esc
    stopTokenReplay(); // a pause, as Space: Space plays on from there
  }
});
// Esc deselects the element (and so closes the inspector) once nothing else is using the key.
document.addEventListener("keydown", (e) => {
  if (e.key !== "Escape" || e.defaultPrevented || !selectedElementId || markupEditor || drawing) return;
  if (helpOverlayOpen || toolbarOptionsOpen || pageSettingsOpen || readingSettingsOpen) return;
  const active = document.activeElement;
  if (isTypingTarget(active)) {
    active.blur(); // finish typing first; the next Esc deselects
    return;
  }
  clearSelection();
});
document.addEventListener("keydown", (e) => {
  if (e.key !== "?") return;
  if (!hotkeysEnabled) return;
  if (isTypingTarget(document.activeElement) || hasShortcutModifier(e)) return;
  e.preventDefault();
  setHelpOverlayOpen(true);
});
document.addEventListener("keydown", (e) => {
  const key = e.key.toLowerCase();
  if (key !== "j" && key !== "k") return;
  if (!hotkeysEnabled) return;
  if (isTypingTarget(document.activeElement) || hasShortcutModifier(e)) return;
  e.preventDefault();
  navigateFile(key === "j" ? "next" : "prev");
});
const OVERLAY_TOGGLE_SHORTCUT_KEYS = {
  d: "showLayoutBody",
  u: "showLayoutFurniture",
  g: "showLayoutBackground",
  r: "showReadingOrder",
  i: "showPictureContents",
  t: "showTableContents",
  f: "showFragmentLinks",
  x: "showXrefLinks",
  c: "showCaptionLinks",
  v: "showKeyValueLinks",
  b: "showLayoutBadges",
};
function toggleOverlayCheckbox(checkbox) {
  if (!checkbox || checkbox.disabled) return;
  checkbox.checked = !checkbox.checked;
  checkbox.dispatchEvent(new Event("change", { bubbles: true }));
}
document.addEventListener("keydown", (e) => {
  if (!hotkeysEnabled) return;
  if (isTypingTarget(document.activeElement) || hasShortcutModifier(e)) return;
  if (!state?.hasPageView) return;
  const key = e.key.toLowerCase();
  if (key === "r" && e.shiftKey) return; // Shift+R reloads the file (see reloadActiveFileFromDisk())
  if (key === "l") {
    e.preventDefault();
    toggleOverlayCheckbox(els.showAllBboxes);
    return;
  }
  const elsKey = OVERLAY_TOGGLE_SHORTCUT_KEYS[key];
  if (!elsKey) return;
  if (!showAllBboxes) return;
  e.preventDefault();
  toggleOverlayCheckbox(els[elsKey]);
});
// 0 shows or hides Files (on whichever side it is), 1–3 the content panes, numbered left to right.
const PANE_SHORTCUT_KEYS = {
  0: "toggleFilePane",
  1: "togglePagePane",
  2: "toggleMarkupPane",
  3: "toggleReadingPane",
};
document.addEventListener("keydown", (e) => {
  const elsKey = PANE_SHORTCUT_KEYS[e.key];
  if (!elsKey || !hotkeysEnabled || !state) return;
  if (isTypingTarget(document.activeElement) || hasShortcutModifier(e)) return;
  e.preventDefault();
  toggleOverlayCheckbox(els[elsKey]); // the pane checkbox keeps at least one pane visible
});
els.showReadingLayers?.addEventListener("change", () => {
  showReadingFurniture = showReadingBackground = els.showReadingLayers.checked;
  onReadingLayersChanged();
});
els.showReadingFurniture?.addEventListener("change", () => {
  showReadingFurniture = els.showReadingFurniture.checked;
  onReadingLayersChanged();
});
els.showReadingBackground?.addEventListener("change", () => {
  showReadingBackground = els.showReadingBackground.checked;
  onReadingLayersChanged();
});
els.showReadingBboxes?.addEventListener("change", () => {
  showReadingBboxes = els.showReadingBboxes.checked;
  onReadingLayersChanged();
});
els.readingBboxStyleBtn?.addEventListener("click", () => {
  const open = !!els.readingBboxFields?.hidden;
  if (els.readingBboxFields) els.readingBboxFields.hidden = !open;
  els.readingBboxStyleBtn.setAttribute("aria-expanded", String(open));
});
for (const type of ["input", "change"]) els.readingBboxFields?.addEventListener(type, onReadingBboxStyleInput);
els.cropPictures?.addEventListener("change", () => {
  cropPictures = els.cropPictures.checked;
  persistReadingOverlayPrefs();
  if (!state?.currentSegment || !els.renderedPane) return;
  const scroll = els.renderedPane.scrollTop;
  renderReadingPane(state.currentSegment, state.elementIds, state.currentBoxes, state.defaultResolution);
  els.renderedPane.scrollTop = scroll;
});
els.clickableLinks?.addEventListener("change", () => {
  clickableLinks = els.clickableLinks.checked;
  els.renderedPane?.classList.toggle("links-clickable", clickableLinks);
  persistReadingOverlayPrefs();
});
els.readingPictureContents?.addEventListener("change", () => {
  showReadingPictureContents = els.readingPictureContents.checked;
  applyReadingPictureContents();
  persistReadingOverlayPrefs();
});
els.pictureDetails?.addEventListener("change", () => {
  showPictureDetails = els.pictureDetails.checked;
  els.renderedPane?.classList.toggle("picture-details-hidden", !showPictureDetails);
  persistReadingOverlayPrefs();
});
// Unless links are clickable, a click on one only selects (any button, any modifier).
for (const type of ["click", "auxclick"]) {
  els.renderedPane?.addEventListener(type, (e) => {
    if (!clickableLinks && e.target.closest?.("a.rendered-link")) e.preventDefault();
  });
}
els.readingLayoutPagelessBtn?.addEventListener("click", () => setReadingLayoutMode("pageless"));
els.readingLayoutPagedBtn?.addEventListener("click", () => setReadingLayoutMode("paged"));
els.pageLayoutSingleBtn?.addEventListener("click", () => setPageLayoutMode("single"));
els.pageLayoutContinuousBtn?.addEventListener("click", () => setPageLayoutMode("continuous"));
els.pageFitPageBtn?.addEventListener("click", () => setPageFitMode("page"));
els.pageFitWidthBtn?.addEventListener("click", () => setPageFitMode("width"));
els.pageSettingsPanel?.addEventListener("change", (e) => {
  if (!(e.target instanceof HTMLInputElement) || e.target.type !== "checkbox") return;
  const group = e.target.dataset.selectAll;
  if (group) setSelectAllGroup(group, e.target.checked);
  syncSelectAllToggles();
  persistOverlayPrefs();
});
els.layoutTypesFields?.addEventListener("change", (e) => {
  const type = e.target instanceof HTMLInputElement ? e.target.dataset.overlayType : null;
  if (!type) return;
  if (e.target.checked) hiddenOverlayTypes.delete(type);
  else hiddenOverlayTypes.add(type);
  applyBboxVisibility();
});
loadLayoutPrefs();
applyUrlHeader();
loadOverlayPrefs();
removeUnavailableMarkup();
initEditingToggle();
initDemoToggle();
initTheme();
loadHotkeysPref();
loadReadingLayoutMode();
loadPageLayoutMode();
initTextStreamScrolling();
loadMarkupViewMode();
loadReadingOverlayPrefs();
syncReadingLayerCheckboxes();
initReadingBboxStyle();
syncReadingLayoutButtons();
syncPageLayoutButtons();
syncOverlayPrefControls();
normalizePaneRatios();
initArrowStyleControls();
initToolbarOptions();
initPaneSplitters();
initLayoutStackListener();
initFileTypeHints();
initCursorHints();
initQuickHints();
initFormulaRewriteHints();
initPictureDetailsHints();
initTokenLens();
initBboxHints();
initDragDrop();
initFilePaneCloseAll();
initPageWheelNav();
initPageViewControls();
let demoLoadInProgress = false;
/** The host's samples while it offers its own (configure's `samples`), else null: the viewer's. */
let hostSamples = null;
let suppressDemoLoad = false;
let launchSource;
/** The address the viewer was launched at, `source` included (takeLaunchSource() drops it from the address bar). */
let launchHref;
initFileHandling();
initHostHandoff();

function setDemoLoading(loading) {
  document.body.classList.toggle("demo-loading", loading);
}

// A file-handling launch (see initFileHandling) or an opener handoff (see
// initHostHandoff) sets suppressDemoLoad synchronously, before this runs.
renderSampleCards();
setTimeout(() => {
  if (suppressDemoLoad) return;
  const samples = viewerSamples();
  const picked = isAvailable("demo") ? urlSample(samples) : null;
  // The sample the URL picks is shown first, also with the samples not opening on launch; the others open next to it.
  if (picked) openSamplesAtLaunch([picked, ...(startsOn("demo") ? samples.filter((s) => s !== picked) : [])]);
  else if (startsOn("demo") && samples.length) openSamplesAtLaunch(samples);
  else setDemoLoading(false); // the page starts out showing "Loading sample…": the start screen instead
}, 0);

/** The sample the URL picks (`?sample=`), by its archive's file name, with or without its extension; else null. */
function urlSample(samples) {
  const name = new URLSearchParams(location.search).get("sample")?.trim().toLowerCase();
  if (!name) return null;
  const fileName = (sample) => decodeURIComponent(sample.file.split(/[?#]/)[0].split("/").pop() ?? "").toLowerCase();
  return samples.find((s) => fileName(s) === name || fileName(s).replace(/\.[^.]*$/, "") === name) ?? null;
}

/**
 * The start screen's samples: the deployment's (`samples` in config.js), else the built-in ones (demo-data.js).
 * Each is `{title, subtitle, file, thumb}`: `file` the archive the card opens, `thumb` a picture for the card.
 */
function viewerSamples() {
  const configured = window.DOCLANG_CONFIG?.samples;
  const samples = Array.isArray(configured) ? configured : typeof DEFAULT_SAMPLES !== "undefined" ? DEFAULT_SAMPLES : [];
  return samples.filter((sample) => typeof sample?.file === "string" && typeof sample.title === "string");
}

/** The sample cards: the host's, which it converts itself, or the viewer's, which open their archive. */
function renderSampleCards() {
  const box = document.getElementById("sample-cards");
  if (!box) return;
  const samples = hostSamples ?? viewerSamples();
  box.replaceChildren(...samples.map((sample) => {
    const card = document.createElement("button");
    card.type = "button";
    card.className = "sample-card";
    const thumb = document.createElement("span");
    thumb.className = "sample-card-thumb";
    if (sample.thumb) {
      const img = document.createElement("img");
      img.src = sample.thumb;
      img.alt = "";
      img.loading = "lazy";
      thumb.append(img);
    }
    const title = document.createElement("span");
    title.className = "sample-card-title";
    title.textContent = sample.title;
    card.append(thumb, title);
    if (sample.subtitle) {
      const subtitle = document.createElement("span");
      subtitle.className = "sample-card-subtitle";
      subtitle.textContent = sample.subtitle;
      card.append(subtitle);
    }
    card.addEventListener("click", () => (hostSamples ? requestHostSample(sample.id) : openSample(sample)));
    return card;
  }));
  const section = document.getElementById("empty-state-samples"); // with its "or" and heading
  if (section) section.hidden = samples.length === 0;
}

/**
 * At launch (the `demo` feature), every sample: the first shown, the others open next to it. A sample that cannot be
 * had is left out (only the first's failure is reported). A document that arrives meanwhile wins: none replaces it.
 */
async function openSamplesAtLaunch(samples) {
  const [first, ...others] = samples;
  await openSample(first, { atLaunch: true });
  if (!fileCatalog.length) return; // the first failed, and was reported
  for (const sample of others) {
    if (suppressDemoLoad) return;
    try {
      const res = await fetch(sample.file, { cache: "no-cache" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const buffer = await res.arrayBuffer();
      if (suppressDemoLoad) return;
      await addArchiveBufferToCatalog(buffer, sample.file.split("/").pop() || "sample.dclx", { activate: false });
    } catch (err) {
      console.warn(`Skipped the sample ${sample.title}: ${err.message}`);
    }
  }
}

/** Opens a sample's archive in place of the open files; at launch, unless a document arrives meanwhile. */
async function openSample(sample, { atLaunch = false } = {}) {
  if (demoLoadInProgress) return;
  // The sample takes the place of the open files: asked first, before anything is downloaded.
  if (!confirmDiscardEditor() || !confirmDiscardUnsavedFiles()) return;
  demoLoadInProgress = true;
  const label = document.getElementById("empty-state-loading-name");
  if (label) label.textContent = sample.title;
  setDemoLoading(true);
  try {
    // Always asks the server: a cached sample can otherwise stay stale for days after the file changes.
    const res = await fetch(sample.file, { cache: "no-cache" });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const buffer = await res.arrayBuffer();
    // At launch, a document may have arrived while the sample was downloading; don't replace it.
    if (atLaunch && suppressDemoLoad) return;
    await addArchiveBufferToCatalog(buffer, sample.file.split("/").pop() || "sample.dclx", { replace: true });
  } catch (err) {
    alert(
      `Failed to load the sample: ${err.message}\n\nServe this directory over HTTP (e.g. python3 -m http.server) and open the viewer from localhost.`,
    );
  } finally {
    demoLoadInProgress = false;
    setDemoLoading(false);
  }
}

async function loadFromFileList(fileList) {
  if (!fileList?.length) return;
  const files = [...fileList];
  if (files.some((f) => f.name === "document.xml")) {
    await appendFolderArchive(files);
    return;
  }
  const supported = files.filter((f) => isArchiveFile(f) || isMarkupFile(f));
  const forHost = files.filter((f) => !supported.includes(f) && isHostFile(f));
  if (forHost.length) await handOffToHost(forHost);
  if (supported.length) await addFilesToCatalog(supported, { replace: false });
}

/**
 * The `source` URL parameter (how the viewer was opened), dropped from the address once read:
 * it describes the launch only, and a reload, which brings no files or handoff, would otherwise
 * keep the demo suppressed and the loading state on forever.
 */
function takeLaunchSource() {
  if (launchSource === undefined) {
    launchHref = location.href;
    const url = new URL(location.href);
    launchSource = url.searchParams.get("source");
    if (launchSource !== null) {
      url.searchParams.delete("source");
      history.replaceState(history.state, "", url);
    }
  }
  return launchSource;
}

/**
 * Receive files opened with the installed PWA (manifest `file_handlers`).
 *
 * The OS launch opens the handler's action URL (`?source=file-handler`), which
 * suppresses the demo up front: launchQueue delivers the files asynchronously,
 * often after the demo load would already have started.
 */
function initFileHandling() {
  if (!("launchQueue" in window)) return;
  if (takeLaunchSource() === "file-handler") suppressDemoLoad = true;
  window.launchQueue.setConsumer(async (launchParams) => {
    if (!launchParams.files?.length) return;
    suppressDemoLoad = true;
    const files = await Promise.all(launchParams.files.map(async (handle) => {
      const file = await handle.getFile();
      if (handle.kind === "file") fileHandles.set(file, handle);
      return file;
    }));
    await loadFromFileList(files);
  });
}

/**
 * The host's `reveal`: the number-th (from 1) `table` or `picture` of the open document, in document order, is shown
 * and selected as a click on it does (revealElement()); without kind and number, or if there is no such element, the
 * viewer goes to `page` if there is one. Returns whether it went anywhere.
 */
function revealForHost({ kind, number, page } = {}) {
  if (!state?.docRoot) return false;
  if ((kind === "table" || kind === "picture") && Number.isInteger(number) && number >= 1) {
    const element = state.docRoot.getElementsByTagNameNS("*", kind)[number - 1];
    if (element && pageHostElement(element)) {
      revealElement(element);
      return true;
    }
  }
  if (Number.isInteger(page) && state.hasPageView && page >= 1 && page <= state.pageCount) {
    goToPage(page);
    return true;
  }
  return false;
}

/** The version of the host API (API.md), in `ready`: raised only by a change a host could break on. */
const HOST_API_VERSION = 2;

/**
 * The host API (API.md): the page that opened the viewer (`?source=opener`), e.g. the docling-serve UI, which cannot
 * pass its in-memory conversion result by URL, or the page that embeds it in an iframe (`?source=embed`).
 *
 * The host posts `ping` until the viewer answers `ready` (with `api`, HOST_API_VERSION); it then posts
 * - `open {name, buffer}`: a file as an ArrayBuffer;
 * - `show {name, markup, pages, tokens, complete}`: DocLang markup as a string and its page images as
 *   `{[pageNo]: Blob | ArrayBuffer}`. Posting `show` again with the same `name` replaces that document, so a host can
 *   show a document while it is still being written, cut off anywhere (see closeStreamedMarkup()). `tokens`, the
 *   model's own `[[text, id, special?], …]`, replace the viewer's tokenization (see alignHostTokens()). Only once
 *   `complete` is the document validated;
 * - `configure {theme, style, accept, samples}`: see applyHostConfig();
 * - `close`: back to the start screen; `reset`: the saved settings cleared, reloaded as launched (a new handshake);
 * - `reveal {kind, number, page}`: goes to the number-th `table` or `picture` of the document and selects it, as a click
 *   on it does, or else to `page`; answered with `revealed {ok}`. See revealForHost().
 * The viewer posts `file {name, buffer}` for a file of a type the host takes (`accept`), and `sample {id}` for a host
 * sample picked. All types are prefixed `doclang-viewer:`; unknown types and fields are ignored. Only messages from
 * the host window are accepted.
 */
function initHostHandoff() {
  const source = takeLaunchSource();
  const host = source === "opener" ? window.opener : source === "embed" && window.parent !== window ? window.parent : null;
  // Embedded, the viewer stays hidden (index.html) until the page configures it or hands over a document, so its own
  // look and samples don't flash first; a page that does neither gets it as it is, shortly.
  const reveal = () => document.documentElement.classList.remove("host-pending");
  if (!host) return reveal();
  setTimeout(reveal, 1500);
  suppressDemoLoad = true;
  // An opener is about to hand over a file; an embedding page may never: the start screen, to drop one on.
  if (source === "embed") setDemoLoading(false);
  // The document the host asked for last, while it opens: a `reveal` waits for it.
  let opening = Promise.resolve();
  window.addEventListener("message", async (event) => {
    if (event.source !== host) return;
    // A host on a file:// page, or in a sandboxed frame, has the origin "null", which postMessage refuses as a target:
    // the viewer answers it with "*", as it already knows the host by its window (event.source above).
    hostLink = { window: host, origin: event.origin === "null" ? "*" : event.origin };
    const { type, name, buffer, markup, pages, tokens, complete } = event.data ?? {};
    if (type !== "doclang-viewer:ping") queueMicrotask(reveal); // after this message has been applied
    if (type === "doclang-viewer:ping") {
      host.postMessage({ type: "doclang-viewer:ready", api: HOST_API_VERSION }, hostLink.origin);
    } else if (type === "doclang-viewer:open" && buffer instanceof ArrayBuffer) {
      opening = loadFromFileList([new File([buffer], name || "document.dclx")]);
      await opening;
    } else if (type === "doclang-viewer:show" && typeof markup === "string") {
      opening = showLiveDocument({ name: name || "document.dclg", markup, pages, tokens, complete: complete === true });
      await opening;
    } else if (type === "doclang-viewer:reveal") {
      await opening.catch(() => {}); // a document that failed to open has nothing to show: ok is false
      const ok = revealForHost(event.data);
      host.postMessage({ type: "doclang-viewer:revealed", ok }, hostLink.origin);
    } else if (type === "doclang-viewer:configure") {
      applyHostConfig(event.data);
    } else if (type === "doclang-viewer:close") {
      // Back to the start screen, as the header's home link (which an embedding page may hide).
      liveShowPending = null;
      resetViewer();
    } else if (type === "doclang-viewer:reset") {
      // Settings' "Reset all settings" (which an embedding page may hide), asked there: the page reloads as it was
      // launched, its URL parameters included, and the page shakes hands with it again.
      clearSavedSettings();
      location.replace(launchHref ?? location.href);
    }
  });
}

/**
 * A host's look, for this visit only: `theme` ("light" or "dark") over the user's choice, and `style`, values for
 * the viewer's own colour variables (e.g. `{"--bg": "#fbf6ee"}`). Anything else is ignored: other names, and values
 * that could load something (`url(…)`) or reach past the one declaration. `accept` lists the extensions of the
 * files the host takes; the start screen and the Open dialog offer them next to the viewer's own. `samples`: see
 * setHostSamples().
 */
function applyHostConfig({ theme, style, accept, samples }) {
  if (Array.isArray(accept)) {
    hostAccept = accept.filter((ext) => typeof ext === "string" && /^\.[a-z0-9]+$/i.test(ext)).map((ext) => ext.toLowerCase());
    initFileTypeHints();
  }
  if (Array.isArray(samples)) setHostSamples(samples);
  if (theme === "light" || theme === "dark") {
    hostTheme = theme;
    applyTheme();
  }
  if (!style || typeof style !== "object") return;
  const root = document.documentElement;
  const known = getComputedStyle(root);
  for (const [name, value] of Object.entries(style)) {
    if (!/^--[a-z][a-z0-9-]*$/.test(name) || !known.getPropertyValue(name)) continue;
    if (typeof value !== "string" || /url\(|image-set\(|[;{}<>\\]/i.test(value)) continue;
    root.style.setProperty(name, value);
  }
}

function isHostFile(file) {
  const name = file.name.toLowerCase();
  return hostLink !== null && hostAccept.some((ext) => name.endsWith(ext));
}

/**
 * The host's own samples, `[{id, title, subtitle, thumb}]` (configure's `samples`), in place of the viewer's: their
 * cards ask the host for the sample, by `id`, and it converts it itself. `thumb` is an image URL (http(s) or a `data:`
 * image) or a Blob.
 */
function setHostSamples(samples) {
  for (const sample of hostSamples ?? []) if (sample.thumbUrl) URL.revokeObjectURL(sample.thumbUrl);
  hostSamples = samples
    .filter((sample) => typeof sample?.id === "string" && typeof sample.title === "string")
    .map(({ id, title, subtitle, thumb }) => {
      const thumbUrl = thumb instanceof Blob ? URL.createObjectURL(thumb) : null;
      const safe = typeof thumb === "string" && /^(https?:|data:image\/)/i.test(thumb) ? thumb : null;
      return { id, title, subtitle: typeof subtitle === "string" ? subtitle : "", thumb: thumbUrl ?? safe, thumbUrl };
    });
  renderSampleCards();
}

/** Asks the host for one of its samples: it shows it as it shows its conversions. */
function requestHostSample(id) {
  hostLink?.window.postMessage({ type: "doclang-viewer:sample", id }, hostLink.origin);
}

/** Files the viewer cannot open but the host takes (a page image to convert, say) go to the host. */
async function handOffToHost(files) {
  for (const file of files) {
    const buffer = await file.arrayBuffer();
    hostLink.window.postMessage({ type: "doclang-viewer:file", name: file.name, buffer }, hostLink.origin, [buffer]);
  }
}

let liveShowPending = null;
let liveShowRunning = false;

/**
 * Shows the latest `show` only: one that arrives while another is being rendered supersedes those queued before it.
 * It may also be a function, run in turn (the stream demo's end, say), so it does not race with a version shown.
 */
async function showLiveDocument(doc) {
  liveShowPending = doc;
  if (liveShowRunning) return;
  liveShowRunning = true;
  try {
    while (liveShowPending) {
      const next = liveShowPending;
      liveShowPending = null;
      await (typeof next === "function" ? next() : applyLiveDocument(next));
    }
  } finally {
    liveShowRunning = false;
  }
}

/**
 * The page image URLs of a live entry. The host hands its images over again with every version of the document;
 * an image the same as before keeps its URL, so it is not loaded again and nothing flickers while the document grows.
 */
function livePageImageUrls(entry) {
  entry.liveUrls ??= new Map();
  const urls = new Map();
  for (const [page, blob] of liveSource(entry).pages) {
    const key = `${blob.size}:${blob.type}`;
    let known = entry.liveUrls.get(page);
    if (known?.key !== key) {
      if (known) revokeLivePageUrl(known.url);
      known = { key, url: URL.createObjectURL(blob) };
      entry.liveUrls.set(page, known);
    }
    urls.set(page, known.url);
  }
  for (const [page, known] of entry.liveUrls) {
    if (urls.has(page)) continue;
    revokeLivePageUrl(known.url);
    entry.liveUrls.delete(page);
  }
  return urls;
}

function revokeLivePageUrl(url) {
  pageImageElementCache.delete(url);
  URL.revokeObjectURL(url);
}

/** Where a live document's Raw view was last put, to tell whether the user has scrolled it since. */
let liveRawScrollTop = 0;

/** How close to the end of the DocLang pane still counts as at the end, for following a live document. */
const LIVE_FOLLOW_SLACK_PX = 24;

/** Tags a model writes without closing them (or that close themselves): no element is open after one. */
const STREAM_VOID_TAGS = new Set(["location", "label", "br", "page_break", ...CELL_TOKENS]);
const STREAM_TOKEN_RE = /<!\[CDATA\[[\s\S]*?\]\]>|<!--[\s\S]*?-->|<\s*\/\s*([A-Za-z][\w.-]*)\s*>|<\s*([A-Za-z][\w.-]*)((?:'[^']*'|"[^"]*"|[^>'"])*)>/g;

/**
 * A document still being written, as far as it is written, made well-formed: what is cut off at the very end (a tag,
 * a comment, a CDATA section or an entity) is left out until it is complete, and the elements still open are closed,
 * innermost first. Returns the markup and how many elements are open, the root not counted. With nothing written yet,
 * it is an empty document. Markup that closes its root is taken as it is, as complete or closed by the host, where
 * what is open is not known (null).
 */
function closeStreamedMarkup(text) {
  const root = /<\s*(doclang|doctag)\b[^>]*>/i.exec(text);
  const rootTag = root ? root[1] : "doclang";
  const rootOpen = root ? root[0] : "<doclang>";
  const start = root ? root.index + root[0].length : 0;
  let end = text.length;
  // A CDATA section still being written shows what it has (it is closed with the elements); its text is not markup.
  const cdata = text.lastIndexOf("<![CDATA[");
  const inCdata = cdata >= start && !text.slice(cdata).includes("]]>");
  let scanEnd = inCdata ? cdata : end;
  for (const [opener, closer] of [["<!--", "-->"], ["<", ">"]]) {
    const at = text.lastIndexOf(opener, scanEnd - 1);
    if (at >= start && !text.slice(at, scanEnd).includes(closer)) scanEnd = end = at;
  }
  // An entity cut off can only be at the very end (an `&` before, in a CDATA section say, is not one).
  if (!inCdata) {
    const amp = /&[#\w]*$/.exec(text.slice(0, end));
    if (amp && amp.index >= start) end = amp.index;
  }
  const open = [];
  const scanned = text.slice(0, scanEnd);
  STREAM_TOKEN_RE.lastIndex = start;
  for (let m; (m = STREAM_TOKEN_RE.exec(scanned));) {
    const [, closeName, openName, attrs] = m;
    if (closeName) {
      if (closeName.toLowerCase() === rootTag.toLowerCase()) return { markup: text, open: null };
      const at = open.map((n) => n.toLowerCase()).lastIndexOf(closeName.toLowerCase());
      if (at >= 0) open.length = at; // a stray closing tag closes nothing
      continue;
    }
    if (!openName) continue; // a comment or CDATA section
    const name = openName.toLowerCase();
    if (!(attrs ?? "").trim().endsWith("/") && !STREAM_VOID_TAGS.has(name) && !/^loc_\d+$/.test(name)) open.push(openName);
  }
  const closing = (inCdata && end > cdata ? "]]>" : "") + open.toReversed().map((n) => `</${n}>`).join("");
  const written = root ? text.slice(0, end) : `${rootOpen}${text.slice(0, end)}`; // as written, a prefix of the markup
  return { markup: `${written}${closing}</${rootTag}>`, open: open.length };
}

/** Why a live document's markup cannot be shown (not well-formed, or not DocLang), or null when it can. */
function liveMarkupError(markupXml) {
  const doc = new DOMParser().parseFromString(markupXml, "application/xml");
  const error = doc.querySelector("parsererror");
  if (error) {
    // Chrome puts the message in a <div> of its own ("error on line 1 at column 59: …"); Firefox on the first line.
    const message = (error.querySelector("div")?.textContent || error.textContent || "").trim().split("\n")[0].replace(/\.$/, "");
    return `Not well-formed XML${message ? ` (${message})` : ""}`;
  }
  return localName(doc.documentElement) === "doclang" ? null : "The root element is not <doclang>";
}

/**
 * A `live` entry holds markup and page images handed over by the host, not file bytes. With `into`, the document is
 * played into that open file instead (see liveSource()): the file itself, its source, edits and validation, is untouched.
 */
async function applyLiveDocument({ name, markup, pages, tokens, complete, into = null }) {
  const pageBlobs = new Map();
  for (const [page, image] of Object.entries(pages ?? {})) {
    const pageNo = Number(page);
    if (!Number.isInteger(pageNo) || pageNo < 1) continue;
    if (image instanceof Blob) pageBlobs.set(pageNo, image);
    else if (image instanceof ArrayBuffer) pageBlobs.set(pageNo, new Blob([image]));
  }
  const hostTokens = Array.isArray(tokens)
    ? tokens.filter((t) => Array.isArray(t) && typeof t[0] === "string" && Number.isInteger(t[1]))
    : null;
  // While it is written, the host may hand it over cut off anywhere: the viewer closes what is open.
  const streamed = complete ? null : closeStreamedMarkup(markup);
  let index = into ? fileCatalog.indexOf(into) : fileCatalog.findIndex((entry) => entry.kind === "live" && entry.label === name);
  if (into && index !== activeFileIndex) return; // closed or left meanwhile
  let source = {
    markupXml: streamed?.markup ?? markup,
    writtenXml: markup, // as written, for the Raw view
    open: streamed?.open ?? null, // how many elements are open; null: not known
    pages: pageBlobs,
    tokens: hostTokens,
    complete,
    malformed: null,
  };
  // What a model writes need not be well-formed, even closed (a stray closing tag, say), and then neither is any later
  // version: the last version that was stays shown, and the validation badge says why (no alert, which would come back
  // with every version). Its pages and whether it is complete are the new version's.
  const malformed = liveMarkupError(source.markupXml);
  if (malformed) {
    const last = index === -1 ? null : liveSource(fileCatalog[index]);
    source = {
      ...(last ?? { markupXml: "<doclang></doclang>", writtenXml: "", open: 0, tokens: null }),
      pages: pageBlobs,
      complete,
      malformed,
    };
  }
  if (into) {
    if (into.snapshot && index !== activeFileIndex) revokeDocumentState(into.snapshot);
    into.snapshot = null;
    into.playing = source; // its validation is paused meanwhile: see validationShown()
  } else if (index === -1) {
    fileCatalog.push({
      id: crypto.randomUUID(),
      label: name,
      kind: "live",
      source,
      currentPage: 1,
      pageZoom: PAGE_ZOOM_DEFAULT,
      snapshot: null,
      thumbnailUrl: null,
    });
    index = fileCatalog.length - 1;
  } else {
    const entry = fileCatalog[index];
    if (entry.snapshot && index !== activeFileIndex) revokeDocumentState(entry.snapshot);
    entry.snapshot = null;
    entry.source = source;
    entry.validation = null; // another version: validated once it is complete
  }
  if (source.malformed && !into) fileCatalog[index].validation = { status: "malformed", error: source.malformed };
  // While the end of what is written is in view, the viewer follows it: to the page being written, and in the DocLang
  // pane to its last line (not the pane's end: the pages still to come are there, empty). Scrolled away, it stays.
  const pane = els.markupPane;
  const end = pane && index === activeFileIndex && state ? writtenMarkupEnd(pane, liveWritingPage(state)) : null;
  const following = !pane || end === null
    || (end >= pane.scrollTop - LIVE_FOLLOW_SLACK_PX && end <= pane.scrollTop + pane.clientHeight + LIVE_FOLLOW_SLACK_PX);
  const scroll = pane?.scrollTop ?? 0;
  // A Raw view follows the end too: until the user scrolls it (it is not where it was put), or once they are back at it.
  const raw = markupEditor;
  const rawFollowing = raw && (Math.abs(raw.scrollTop - liveRawScrollTop) < 2
    || raw.scrollHeight - raw.scrollTop - raw.clientHeight < LIVE_FOLLOW_SLACK_PX);
  const rawScroll = raw?.scrollTop ?? 0;
  await switchToFile(index);
  if (raw && markupEditor) {
    markupEditor.scrollTop = rawFollowing ? markupEditor.scrollHeight : rawScroll;
    liveRawScrollTop = markupEditor.scrollTop;
    syncEditorCurrentLine();
  }
  if (!pane || !state) return;
  if (!following) {
    pane.scrollTop = scroll;
    return;
  }
  const page = liveWritingPage(state);
  // Only when the writing moves on to another page: going to the page it is on would render it all again.
  if (page !== state.currentPage) goToPage(page);
  const block = pane.querySelector(`:scope > .pane-page-block[data-page="${page}"]`);
  const top = block ? offsetInPane(pane, block.getBoundingClientRect().top) : 0;
  const bottom = writtenMarkupEnd(pane, page);
  if (bottom !== null) pane.scrollTop = Math.max(top, bottom - pane.clientHeight + LIVE_FOLLOW_SLACK_PX / 2);
}

/**
 * While a document streams in, the continuous views have room after their last page (the one being written: the host
 * hands over no page after it) to bring it to the top. Without, a view following it rests against the end of what
 * there is, and that end moves with every version (a page image loading, a box fitted), and the view with it.
 */
function syncLiveStreamRoom() {
  const live = isStreamingEntry(fileCatalog[activeFileIndex]);
  const room = (container, pane, last) => {
    if (!container) return;
    let spacer = container.querySelector(":scope > .live-stream-room");
    if (!live || !pane || !last) {
      spacer?.remove();
      return;
    }
    // A whole view's height, whatever the page's: its size may yet change (its image still loading, its boxes not yet
    // fitted), and room measured by it would then fall short.
    const height = pane.clientHeight;
    if (!spacer) {
      spacer = document.createElement("div");
      spacer.className = "live-stream-room";
      spacer.setAttribute("aria-hidden", "true");
    }
    container.appendChild(spacer); // after the last page, also when pages were added since
    spacer.style.height = `${height}px`;
  };
  const streamPages = pageStream?.pages ?? [];
  room(pageStream?.inner, pageStream?.port, streamPages[streamPages.length - 1]?.wrap);
  const pane = els.renderedPane;
  const blocks = pane && isReadingStreamLayout() ? pane.querySelectorAll(":scope > .pane-page-block") : [];
  room(pane, pane, blocks[blocks.length - 1]);
}

/** The last page with markup: in a document still being written, the page being written. */
function liveWritingPage(docState) {
  for (let i = docState.segments.length - 1; i >= 0; i -= 1) {
    if (segmentHasMarkup(docState.segments[i])) return i + 1;
  }
  return 1;
}

/** A viewport y as an offset in `pane`'s scrolled content. */
function offsetInPane(pane, y) {
  return y - pane.getBoundingClientRect().top + pane.scrollTop;
}

/**
 * Where the DocLang pane's markup of `page` ends, in the pane's scrolled content; null when nothing shows. The skeleton
 * after the last written line counts as its end: following the writing keeps it in view too.
 */
function writtenMarkupEnd(pane, page) {
  const block = pane.querySelector(`:scope > .pane-page-block[data-page="${page}"]`) ?? pane;
  const lines = [...block.querySelectorAll(".markup-line")].filter((line) => line.getClientRects().length);
  const last = block.querySelector(".markup > .live-waiting") ?? lines[lines.length - 1];
  return last ? offsetInPane(pane, last.getBoundingClientRect().bottom) : null;
}

// --- What a document still being written is writing ---
//
// While a host streams a document in, the previews show that it is being written, however long the model takes:
// a skeleton of text, shimmering, where the writing is. In the Paged Preview, below the last box (where the element being written is,
// or reading order mostly carries on, down its column), or at the top of a page with none yet; in the Flowing
// preview and the DocLang pane, after what is written (the DocLang pane, following the writing, keeps it in view).

/** The skeleton's shimmer stays in step across rebuilds (a live document's views are built again with every version). */
const LIVE_STEADY_ANIMATIONS = new Set(["live-waiting-shimmer"]);

/** Whether `segment` is the page a document still being written is at. */
function isLiveWritingSegment(segment) {
  const entry = fileCatalog[activeFileIndex];
  return isStreamingEntry(entry) && !!state
    && segment === state.segments[liveWritingPage(state) - 1];
}

/** Keeps the steady animations under `node` in step with the clock, so a rebuilt one carries on where it was. */
function keepLiveAnimationsInStep(node) {
  queueMicrotask(() => {
    if (!node.isConnected) return;
    for (const animation of node.getAnimations({ subtree: true })) {
      if (LIVE_STEADY_ANIMATIONS.has(animation.animationName)) animation.startTime = 0;
    }
  });
}

/** Where a document is being written, in the previews: a skeleton of `lines` lines of text (one: a short one). */
function buildLiveWaiting(lines = 3) {
  const el = document.createElement("div");
  el.className = "live-waiting";
  el.setAttribute("role", "status");
  el.setAttribute("aria-label", "Writing");
  el.style.setProperty("--lines", String(lines));
  for (const width of lines === 1 ? [100] : [100, 97, 62]) el.appendChild(document.createElement("span")).style.width = `${width}%`;
  keepLiveAnimationsInStep(el);
  return el;
}

/**
 * In the Paged Preview: the skeleton below the last element written of the page being written, all of it: its own box
 * and those of its parts, as a table's caption, written after the table's box, can be at its top. On a surface still
 * being written (a photographed sheet), it is on the surface, below the last element written on it, turned and in
 * perspective with it.
 */
function applyPagedLiveProgress(canvas, segment, elementIds, boxes) {
  if (!isLiveWritingSegment(segment)) return;
  const boxById = new Map(boxes.map((b) => [b.elementId, b]));
  // The innermost surface still open with a location, and its slot, where the skeleton goes in the surface's own frame.
  const surface = [...liveOpenElements()].reverse().find((el) => localName(el) === "surface" && boxById.has(elementIds.get(el)));
  const surfaceId = surface && elementIds.get(surface);
  const host = surface ? canvas.querySelector(`:scope > .paged-el-slot[data-element-id="${surfaceId}"]`) : canvas;
  if (!host) return;
  // Page fractions to the host's: through the surface's quadrilateral (or box), else as they are.
  let toLocal = (x, y) => [x, y];
  let scale = 1; // the page's height over the host's
  if (surface) {
    const s = boxById.get(surfaceId);
    const quad = (s.quad ?? [[s.x0, s.y0], [s.x1, s.y0], [s.x1, s.y1], [s.x0, s.y1]]).map(([x, y]) => [x / s.resW, y / s.resH]);
    toLocal = quadToUnitSquare(quad);
    const side = ([ax, ay], [bx, by]) => Math.hypot((bx - ax) * (s.resW / s.resH), by - ay);
    scale = 2 / (side(quad[0], quad[3]) + side(quad[1], quad[2]));
  }
  let last = null; // in the host's fractions
  for (const top of surface ? childElements(surface) : segment) {
    if (top.nodeType !== Node.ELEMENT_NODE) continue;
    let union = null;
    for (const el of [top, ...top.getElementsByTagName("*")]) {
      const b = boxById.get(elementIds.get(el));
      if (!b) continue;
      const corners = (b.quad ?? [[b.x0, b.y0], [b.x1, b.y0], [b.x1, b.y1], [b.x0, b.y1]]).map(([x, y]) => toLocal(x / b.resW, y / b.resH));
      const xs = corners.map(([x]) => x);
      const ys = corners.map(([, y]) => y);
      const r = { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) };
      union = union
        ? { x0: Math.min(union.x0, r.x0), y0: Math.min(union.y0, r.y0), x1: Math.max(union.x1, r.x1), y1: Math.max(union.y1, r.y1) }
        : r;
    }
    last = union ?? last;
  }
  // Heights in % of the host's: three lines of body text (as high as on the page), or one where only one fits below.
  const line = 1.6 * scale;
  let lines = 3;
  let left = 8;
  let top = 5;
  let width = 84;
  const below = last ? 99 - (last.y1 * 100 + 1) : Infinity; // the room below the last element
  if (below < lines * line) lines = 1;
  if (last && below >= lines * line) {
    left = last.x0 * 100;
    width = Math.max(8, (last.x1 - last.x0) * 100);
    top = last.y1 * 100 + 1;
  } else if (last) {
    // No room below (a page number, say, at the very bottom): beside it, on its last line, after it where there is
    // room, else before it.
    width = 6;
    const lastLine = Math.min(3, (last.y1 - last.y0) * 100); // a line's height, at most
    top = last.y1 * 100 - lastLine / 2 - line / 2;
    left = last.x1 * 100 + 1 + width <= 99 ? last.x1 * 100 + 1 : Math.max(1, last.x0 * 100 - 1 - width);
  }
  const indicator = buildLiveWaiting(lines);
  Object.assign(indicator.style, { left: `${left}%`, top: `${top}%`, width: `${width}%`, height: `${lines * line}%` });
  host.appendChild(indicator);
}

/** In the Flowing preview: the skeleton after what is written. */
function applyFlowingLiveProgress(root, segment) {
  if (isLiveWritingSegment(segment)) root.appendChild(buildLiveWaiting());
}

// --- The stream demo (`streaming.demo`, for development only): an opened file played in as if a model were writing it ---
//
// It goes the way a host's document does (showLiveDocument()), cut off anywhere, so it shows the streaming mode
// without a model: the open file, written in place chunk by chunk (a tag, a few characters or a run of spaces, about a
// token each), with its page images as it gets to them. A start delay and a wait after each element written stand
// in for a model that is slow to start, or to get on. What is written so far is the file's `playing` (see
// liveSource()); its editing, validation and download wait meanwhile. Once the demo ends, is stopped (back to the start,
// or at the end) or the file is left, the file shows as it was: its own source, edits and validation are untouched.


/** The demo's bar, closed for the rest of the visit (there is no switch to turn it back on: reload with the URL). */
let streamDemoClosed = false;

function streamDemoOn() {
  return isAvailable("streaming.demo") && !streamDemoClosed;
}

/** Whether the document shown is the one the demo plays in. */
function streamDemoShown() {
  return !!streamDemo && fileCatalog[activeFileIndex] === streamDemo.entry;
}

/** The demo's bar: shown with a document open, to play it in, or while the demo plays one. */
function syncStreamDemoBar() {
  if (streamDemo && !streamDemoShown()) stopStreamDemo(); // another file shown, or the file closed
  const own = streamDemoShown();
  const shown = streamDemoOn() && !!state && (own || fileCatalog[activeFileIndex]?.kind !== "live");
  if (!shown) {
    streamDemoBar?.remove();
    streamDemoBar = null;
    return;
  }
  streamDemoBar ??= buildStreamDemoBar();
  if (!streamDemoBar.isConnected) document.body.appendChild(streamDemoBar);
  const { start, play, scrub, counter } = streamDemoBar.controls;
  const playing = own && streamDemo.playing;
  const icon = playing ? "pause" : "play";
  if (play.dataset.icon !== icon) {
    play.dataset.icon = icon;
    play.innerHTML = playing ? TOKEN_PAUSE_ICON : TOKEN_PLAY_ICON;
  }
  const hint = playing ? "Pause the stream" : own ? "Play the stream on" : "Play this document in as if a model were writing it";
  play.title = hint;
  play.setAttribute("aria-label", hint);
  const last = own ? streamDemo.cuts.length - 1 : 0;
  const at = own ? Math.floor(streamDemo.at) : 0;
  start.disabled = !own || (at === 0 && !playing);
  scrub.disabled = !own;
  scrub.max = String(last);
  scrub.value = String(at);
  scrub.style.setProperty("--scrub-progress", `${last ? (100 * at) / last : 0}%`);
  counter.innerHTML = own ? `<strong>${at.toLocaleString()}</strong> / ${last.toLocaleString()}` : "";
}

/** A pick menu like the trace speed's, for one of the demo's settings. */
function buildStreamDemoPick(label, choices, value, onPick) {
  const wrap = document.createElement("span");
  wrap.className = "token-speed-wrap";
  const button = document.createElement("button");
  button.type = "button";
  button.className = "token-speed-btn";
  button.setAttribute("aria-haspopup", "listbox");
  button.setAttribute("aria-expanded", "false");
  button.title = label;
  const menu = document.createElement("ul");
  menu.className = "token-speed-menu";
  menu.setAttribute("role", "listbox");
  menu.setAttribute("aria-label", label);
  menu.hidden = true;
  const select = document.createElement("select");
  select.hidden = true;
  for (const [text, v] of choices) select.add(new Option(text, String(v), false, v === value));
  select.addEventListener("change", () => {
    onPick(Number(select.value));
    syncPickMenu(select, button, menu);
  });
  wrap.append(button, menu, select);
  initPickMenu(select, button, menu);
  return { wrap, sync: (v) => { select.value = String(v); syncPickMenu(select, button, menu); } };
}

function buildStreamDemoBar() {
  const bar = document.createElement("div");
  bar.className = "stream-demo-bar token-nav";
  bar.setAttribute("role", "group");
  bar.setAttribute("aria-label", "Stream demo");
  const navButton = (html, label, onClick) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "page-nav-btn";
    b.innerHTML = html;
    b.title = label;
    b.setAttribute("aria-label", label);
    b.addEventListener("click", onClick);
    return b;
  };
  const start = navButton(
    '<svg class="page-nav-chevron" viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path d="M4.5 3.5v9M12 3.5 7 8l5 4.5" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"></path></svg>',
    "Back to the start",
    () => {
      if (streamDemoShown()) stopStreamDemo();
    },
  );
  const play = navButton("", "", () => {
    if (!streamDemoShown()) startStreamDemo();
    else if (streamDemo.playing) pauseStreamDemo();
    else playStreamDemo();
  });
  play.classList.add("token-play-btn");
  const scrub = document.createElement("input");
  scrub.type = "range";
  scrub.className = "token-scrub";
  scrub.min = "0";
  scrub.setAttribute("aria-label", "Tokens written");
  scrub.addEventListener("input", () => {
    if (!streamDemoShown()) return;
    const at = Number(scrub.value); // before pausing, which puts the scrub back where the demo is
    pauseStreamDemo();
    streamDemo.at = at;
    if (streamDemo.at >= streamDemo.cuts.length - 1) stopStreamDemo(); // at the end: the file as it is
    else showStreamDemo();
  });
  const counter = document.createElement("span");
  counter.className = "token-counter stream-demo-counter";
  const speed = buildStreamDemoPick("Speed", TRACE_SPEEDS.map((v) => [`${v} tok/s`, v]), tokenLens.speed, (v) => {
    tokenLens.speed = v; // one speed for the trace and the demo
    if (els.tokenSpeed) els.tokenSpeed.value = String(v);
    syncTokenSpeedButton();
    persistTokenPrefs();
  });
  const startDelay = buildStreamDemoPick("Start after", [0, 2, 5, 10].map((v) => [`start ${v ? `after ${v} s` : "at once"}`, v]),
    streamDemoSettings.startDelay, (v) => { streamDemoSettings.startDelay = v; });
  const elementWait = buildStreamDemoPick("Wait after each element", [0, 1, 3].map((v) => [v ? `${v} s per element` : "no wait", v]),
    streamDemoSettings.elementWait, (v) => { streamDemoSettings.elementWait = v; });
  const close = navButton("×", "Close the stream demo for this visit", () => {
    streamDemoClosed = true;
    stopStreamDemo();
    syncStreamDemoBar();
  });
  close.classList.add("stream-demo-close");
  const title = document.createElement("span");
  title.className = "stream-demo-title";
  title.textContent = "Stream";
  bar.append(title, start, play, scrub, counter, speed.wrap, startDelay.wrap, elementWait.wrap, close);
  bar.controls = { start, play, scrub, counter, syncSpeed: () => speed.sync(tokenLens.speed) };
  return bar;
}

/** Where the demo cuts the file: after each tag, each run of spaces, and every few characters of text. */
function streamDemoCuts(text) {
  const cuts = [0];
  for (const m of text.matchAll(/<!\[CDATA\[|\]\]>|<[^>]*>|\s+|[^\s<\]]{1,4}|./gs)) cuts.push(m.index + m[0].length);
  return cuts;
}

async function startStreamDemo() {
  const entry = fileCatalog[activeFileIndex];
  if (!state || !entry || entry.kind === "live" || !confirmDiscardEditor()) return;
  stopStreamDemo();
  const pages = new Map();
  for (const [page, url] of state.pageImages ?? []) {
    try {
      pages.set(page, await (await fetch(url)).blob());
    } catch {
      /* a page without its image */
    }
  }
  if (fileCatalog[activeFileIndex] !== entry || !state) return; // another file opened meanwhile
  const text = state.markupXml;
  streamDemo = { entry, text, cuts: streamDemoCuts(text), at: 0, pages, frame: 0, playing: false, waitUntil: 0, lastTs: 0 };
  await showStreamDemo();
  playStreamDemo({ delay: streamDemoSettings.startDelay });
}

/** Whether the demo's chunk `i` ends an element at the top (none open after it): the model takes a while then. */
function streamDemoElementDone(demo, i) {
  const chunk = demo.text.slice(demo.cuts[i - 1], demo.cuts[i]);
  return (chunk.startsWith("</") || chunk.endsWith("/>")) && closeStreamedMarkup(demo.text.slice(0, demo.cuts[i])).open === 0;
}

/** Plays on, frame by frame at the trace's speed, as the trace does; the views show the latest position. */
function playStreamDemo({ delay = 0 } = {}) {
  const demo = streamDemo;
  if (!demo) return;
  if (demo.at >= demo.cuts.length - 1) demo.at = 0;
  demo.playing = true;
  demo.waitUntil = performance.now() + delay * 1000;
  demo.lastTs = 0;
  const step = (ts) => {
    if (streamDemo !== demo || !demo.playing) return;
    const dt = demo.lastTs ? Math.min(0.25, (ts - demo.lastTs) / 1000) : 0;
    demo.lastTs = ts;
    if (ts >= demo.waitUntil) {
      const from = Math.floor(demo.at);
      demo.at = Math.min(demo.cuts.length - 1, demo.at + dt * tokenLens.speed);
      // An element written whole: the stream stops there for the wait after it.
      for (let i = from + 1; streamDemoSettings.elementWait && i <= Math.floor(demo.at); i += 1) {
        if (!streamDemoElementDone(demo, i)) continue;
        demo.at = i;
        demo.waitUntil = ts + streamDemoSettings.elementWait * 1000;
        break;
      }
      if (Math.floor(demo.at) !== from) showStreamDemo();
    }
    if (demo.at >= demo.cuts.length - 1) {
      stopStreamDemo(); // written whole: the file as it is
      return;
    }
    demo.frame = requestAnimationFrame(step);
  };
  demo.frame = requestAnimationFrame(step);
  syncStreamDemoBar();
}

function pauseStreamDemo() {
  if (!streamDemo) return;
  cancelAnimationFrame(streamDemo.frame);
  streamDemo.playing = false;
  syncStreamDemoBar();
}

/** Ends the demo: its file shows as it is again (in turn with the versions shown, so none comes after). */
function stopStreamDemo() {
  const demo = streamDemo;
  if (!demo) return;
  cancelAnimationFrame(demo.frame);
  demo.playing = false;
  streamDemo = null;
  syncStreamDemoBar();
  showLiveDocument(async () => {
    const { entry } = demo;
    if (!entry.playing) return;
    entry.playing = null;
    for (const { url } of entry.liveUrls?.values() ?? []) revokeLivePageUrl(url);
    entry.liveUrls = null;
    if (entry.validation?.status === "running") entry.validation = null; // its result was dropped: the text had moved on
    const index = fileCatalog.indexOf(entry);
    if (index !== -1 && index === activeFileIndex) {
      await switchToFile(index);
    } else if (entry.snapshot) {
      revokeDocumentState(entry.snapshot);
      entry.snapshot = null;
    }
  });
}

/** Hands the demo's document, as far as it is written, to the viewer as a host would, into the file it plays in. */
async function showStreamDemo() {
  const demo = streamDemo;
  if (!demo) return;
  const at = Math.floor(demo.at);
  const written = demo.text.slice(0, demo.cuts[at]);
  const pageCount = (written.match(/<page_break\b/g) ?? []).length + 1;
  const pages = {};
  for (const [page, blob] of demo.pages) if (page <= pageCount) pages[page] = blob;
  await showLiveDocument({ markup: written, pages, tokens: null, complete: false, into: demo.entry });
  syncStreamDemoBar();
}

/** File System Access handles for files that came with one, keyed by their `File`. */
const fileHandles = new WeakMap();

function fileFingerprint(file) {
  return { name: file.name, size: file.size, lastModified: file.lastModified };
}

/**
 * The bytes are read up front: a `File` is only a reference to the file on disk
 * and becomes unreadable as soon as that file is modified or replaced.
 */
async function createFileCatalogEntry(file) {
  return {
    id: crypto.randomUUID(),
    label: file.name,
    kind: isMarkupFile(file) ? "markup" : "archive",
    source: await file.arrayBuffer(),
    fingerprint: fileFingerprint(file),
    handle: fileHandles.get(file) ?? null,
    currentPage: 1,
    pageZoom: PAGE_ZOOM_DEFAULT,
    snapshot: null,
    thumbnailUrl: null,
  };
}

function pageImageMimeFromExt(ext) {
  const normalized = ext.toLowerCase().replace("jpeg", "jpg");
  if (normalized === "png") return "image/png";
  if (normalized === "webp") return "image/webp";
  return "image/jpeg";
}

function createPageImageObjectUrl(data, ext) {
  return URL.createObjectURL(new Blob([data], { type: pageImageMimeFromExt(ext) }));
}

function createFirstPageImageUrlFromFiles(files) {
  let bestPage = Infinity;
  /** @type {File | null} */
  let bestFile = null;
  for (const f of files) {
    const relPath = f.webkitRelativePath || f.name;
    const parts = relPath.split("/");
    if (parts.length < 2 || parts[parts.length - 2] !== "pages") continue;
    const m = PAGE_IMAGE_RE.exec(f.name);
    if (!m) continue;
    const pageNum = Number(m[1]);
    if (pageNum < bestPage) {
      bestPage = pageNum;
      bestFile = f;
    }
  }
  return bestFile ? URL.createObjectURL(bestFile) : null;
}

async function createFirstPageImageUrlFromZip(source) {
  const buffer = source instanceof File ? await source.arrayBuffer() : source;
  const entries = await unzip(buffer, {
    shouldExtract: (name) => /^pages\/\d+\.(png|jpe?g|webp)$/i.test(name),
  });
  let bestPage = Infinity;
  /** @type {{ name: string, data: Uint8Array } | null} */
  let bestEntry = null;
  for (const e of entries) {
    const m = e.name.match(/^pages\/(\d+)\.(png|jpe?g|webp)$/i);
    if (!m) continue;
    const pageNum = Number(m[1]);
    if (pageNum < bestPage) {
      bestPage = pageNum;
      bestEntry = e;
    }
  }
  if (!bestEntry) return null;
  const ext = bestEntry.name.split(".").pop() ?? "png";
  return createPageImageObjectUrl(bestEntry.data, ext);
}

/**
 * Archive path of the first image `<src>` in document order (a picture, a track
 * `<cover>` or `<frame>`, …) — the thumbnail fallback for documents without a
 * page image. Embedded data URIs and external URLs are skipped.
 */
function firstReferencedImagePath(markupXml) {
  const re = /<(?:\w+:)?src\b[^>]*?\buri\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  for (const m of markupXml.matchAll(re)) {
    const uri = (m[1] ?? m[2]).trim();
    if (/^[a-z][a-z0-9+.-]*:/i.test(uri) || uri.startsWith("//")) continue;
    if (/\.(png|jpe?g|webp)$/i.test(uri)) return normalizeArchivePath(uri);
  }
  return null;
}

async function createFirstReferencedImageUrlFromFiles(files) {
  const markupFile = files.find((f) => f.name === "document.xml");
  if (!markupFile) return null;
  const path = firstReferencedImagePath(await markupFile.text());
  if (!path) return null;
  const file = files.find((f) => archiveRelativeAssetPath(f.webkitRelativePath || f.name) === path);
  return file ? URL.createObjectURL(file) : null;
}

async function createFirstReferencedImageUrlFromZip(source) {
  const buffer = source instanceof File ? await source.arrayBuffer() : source;
  const [markup] = await unzip(buffer, { shouldExtract: (name) => name === "document.xml" });
  if (!markup) return null;
  const path = firstReferencedImagePath(new TextDecoder().decode(markup.data));
  if (!path) return null;
  const [image] = await unzip(buffer, { shouldExtract: (name) => name === path });
  return image ? createPageImageObjectUrl(image.data, path.split(".").pop() ?? "png") : null;
}

async function resolveCatalogEntryThumbnail(entry) {
  if (entry.thumbnailUrl) return entry.thumbnailUrl;
  if (entry.kind === "markup") return null;
  try {
    if (entry.kind === "folder") {
      entry.thumbnailUrl = createFirstPageImageUrlFromFiles(entry.source)
        ?? await createFirstReferencedImageUrlFromFiles(entry.source);
    } else if (entry.kind === "archive") {
      entry.thumbnailUrl = await createFirstPageImageUrlFromZip(entry.source)
        ?? await createFirstReferencedImageUrlFromZip(entry.source);
    }
  } catch {
    entry.thumbnailUrl = null;
  }
  return entry.thumbnailUrl;
}

function enrichCatalogEntryThumbnail(entry) {
  resolveOriginalSource(entry).then((info) => {
    if (info && entry === fileCatalog[activeFileIndex]) syncDownloadFileButton();
  });
  resolveCatalogEntryThumbnail(entry).then((url) => {
    if (!fileCatalog.includes(entry)) {
      if (url?.startsWith("blob:")) URL.revokeObjectURL(url);
      return;
    }
    if (url) renderFileView();
  });
}

function revokeCatalogEntry(entry) {
  if (entry?.thumbnailUrl?.startsWith("blob:")) {
    URL.revokeObjectURL(entry.thumbnailUrl);
  }
  if (entry) entry.thumbnailUrl = null;
  for (const { url } of entry?.liveUrls?.values() ?? []) revokeLivePageUrl(url);
  entry?.liveUrls?.clear();
}

function createFileViewThumbnail(entry) {
  const thumb = document.createElement("span");
  thumb.className = "file-view-thumb";
  thumb.setAttribute("aria-hidden", "true");
  if (entry.thumbnailUrl) {
    const img = document.createElement("img");
    img.src = entry.thumbnailUrl;
    img.alt = "";
    thumb.appendChild(img);
  } else {
    const placeholder = document.createElement("span");
    placeholder.className = "file-view-thumb-placeholder";
    placeholder.innerHTML = FILE_THUMB_PLACEHOLDER_SVG;
    thumb.appendChild(placeholder);
  }
  return thumb;
}

function findCatalogIndexForFile(file) {
  return fileCatalog.findIndex((entry) => entry.fingerprint?.name === file.name);
}

async function addFilesToCatalog(files, { replace = false } = {}) {
  if (replace) {
    // Asked before the open document goes: afterwards there would be nothing to compare the editor's text with.
    if (!confirmDiscardEditor() || !confirmDiscardUnsavedFiles()) return;
    clearFileCatalog();
    filePaneUserToggled = false;
  }
  const startIndex = fileCatalog.length;
  let switchIndex = null;
  let refreshActive = false;
  for (const file of files) {
    const existingIndex = replace ? -1 : findCatalogIndexForFile(file);
    if (existingIndex !== -1) {
      const existing = fileCatalog[existingIndex];
      const { size, lastModified } = existing.fingerprint;
      if (size !== file.size || lastModified !== file.lastModified) {
        // Same file re-opened after it changed on disk: show the latest content.
        if (!(await refreshCatalogEntry(existing, file))) continue;
        if (existingIndex === activeFileIndex) refreshActive = true;
      }
      if (switchIndex === null) switchIndex = existingIndex;
      continue;
    }
    let entry;
    try {
      entry = await createFileCatalogEntry(file);
    } catch (err) {
      alert(`Failed to read ${file.name}: ${err.message}`);
      continue;
    }
    fileCatalog.push(entry);
    enrichCatalogEntryThumbnail(entry);
    if (switchIndex === null) switchIndex = fileCatalog.length - 1;
  }
  if (!fileCatalog.length) return;
  const target = replace ? 0 : switchIndex ?? startIndex;
  if (target === activeFileIndex && !refreshActive) return;
  await switchToFile(target);
}


function hideChangeBanner() {
  changeBannerEntry = null;
  clearTimeout(changeBannerTimer);
  if (changeBanner.root) changeBanner.root.hidden = true;
  if (changeBanner.reload) changeBanner.reload.hidden = false;
}

/** A note in the banner, without Reload, for a few seconds. */
function showFileNote(text) {
  if (!changeBanner.root) return;
  hideChangeBanner();
  changeBanner.text.textContent = text;
  if (changeBanner.reload) changeBanner.reload.hidden = true;
  changeBanner.root.hidden = false;
  changeBannerTimer = setTimeout(hideChangeBanner, 4000);
}

/**
 * Shift+R: the active file again from disk, whether or not it changed (unsaved changes asked about first). Only a file
 * opened with a handle to it can be: one from the Open dialog or dropped in a browser that hands them out.
 */
async function reloadActiveFileFromDisk() {
  const entry = fileCatalog[activeFileIndex];
  if (!entry) return;
  if (!entry.handle) {
    showFileNote(`${entry.label} was not opened from a file on disk: nothing to reload.`);
    return;
  }
  let file;
  try {
    file = await entry.handle.getFile();
  } catch {
    showFileNote(`${entry.label} could not be read from disk (moved, deleted, or no permission).`);
    return;
  }
  if (fileCatalog[activeFileIndex] !== entry) return;
  if (entry.dirty && !confirm("Reloading discards your unsaved changes. Continue?")) return;
  if (!confirmDiscardEditor()) return;
  hideChangeBanner();
  fileHandles.set(file, entry.handle);
  stopEditing({ render: false });
  entry.dirty = false;
  entry.savedSource = null;
  entry.validation = null;
  if (await refreshCatalogEntry(entry, file)) await switchToFile(activeFileIndex);
}
document.addEventListener("keydown", (e) => {
  if (e.key !== "R" || !e.shiftKey || !hotkeysEnabled) return;
  if (isTypingTarget(document.activeElement) || hasShortcutModifier(e)) return;
  e.preventDefault();
  reloadActiveFileFromDisk();
});

/** Look for edits to the active file on disk and offer to reload it. */
async function checkActiveFileChanged() {
  const entry = fileCatalog[activeFileIndex];
  if (!entry?.handle || !changeBanner.root) {
    hideChangeBanner();
    return;
  }
  let file;
  try {
    file = await entry.handle.getFile();
  } catch {
    return; // deleted, moved or permission lost: keep showing what we have
  }
  if (fileCatalog[activeFileIndex] !== entry) return;
  const { size, lastModified } = entry.fingerprint;
  if (file.size === size && file.lastModified === lastModified) {
    hideChangeBanner();
    return;
  }
  if (dismissedChange?.entry === entry && dismissedChange.lastModified === file.lastModified) return;
  fileHandles.set(file, entry.handle);
  changeBannerEntry = { entry, file };
  changeBanner.text.textContent = `${entry.label} changed on disk.`;
  changeBanner.root.hidden = false;
}

changeBanner.reload?.addEventListener("click", async () => {
  const pending = changeBannerEntry;
  if (!pending || fileCatalog[activeFileIndex] !== pending.entry) return hideChangeBanner();
  if (pending.entry.dirty && !confirm("Reloading discards your unsaved changes. Continue?")) return;
  hideChangeBanner();
  stopEditing({ render: false });
  pending.entry.dirty = false;
  pending.entry.savedSource = null;
  pending.entry.validation = null;
  if (await refreshCatalogEntry(pending.entry, pending.file)) await switchToFile(activeFileIndex);
});
els.downloadFileBtn?.addEventListener("click", onFileDownloadClick);

changeBanner.dismiss?.addEventListener("click", () => {
  if (changeBannerEntry) {
    dismissedChange = { entry: changeBannerEntry.entry, lastModified: changeBannerEntry.file.lastModified };
  }
  hideChangeBanner();
});
// Enter reloads without aiming, unless it is meant for a field or a focused control.
document.addEventListener("keydown", (e) => {
  if (e.key !== "Enter" || e.defaultPrevented || e.isComposing || changeBanner.root.hidden) return;
  if (e.target instanceof Element && e.target.closest("input, textarea, select, button, a, [contenteditable]")) return;
  e.preventDefault();
  changeBanner.reload.click();
});
window.addEventListener("focus", checkActiveFileChanged);
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) checkActiveFileChanged();
});

async function refreshCatalogEntry(entry, file) {
  let buffer;
  try {
    buffer = await file.arrayBuffer();
  } catch (err) {
    alert(`Failed to read ${file.name}: ${err.message}`);
    return false;
  }
  entry.source = buffer;
  entry.fingerprint = fileFingerprint(file);
  entry.altChoices = null;
  entry.handle = fileHandles.get(file) ?? entry.handle;
  if (dismissedChange?.entry === entry) hideChangeBanner();
  if (entry.snapshot && fileCatalog[activeFileIndex] !== entry) {
    revokeDocumentState(entry.snapshot);
  }
  entry.snapshot = null;
  revokeCatalogEntry(entry);
  enrichCatalogEntryThumbnail(entry);
  return true;
}

async function appendFolderArchive(files) {
  if (!files.some((f) => f.name === "document.xml")) {
    alert("Archive must contain document.xml at its root.");
    return;
  }
  const rootName = (files[0].webkitRelativePath || files[0].name).split("/")[0] || "archive";
  const entry = {
    id: crypto.randomUUID(),
    label: rootName,
    kind: "folder",
    source: files,
    currentPage: 1,
    pageZoom: PAGE_ZOOM_DEFAULT,
    snapshot: null,
    thumbnailUrl: null,
  };
  fileCatalog.push(entry);
  enrichCatalogEntryThumbnail(entry);
  await switchToFile(fileCatalog.length - 1);
}

async function addArchiveBufferToCatalog(buffer, label, { replace = false, activate = true } = {}) {
  if (replace) {
    clearFileCatalog();
    filePaneUserToggled = false;
  }
  const entry = {
    id: crypto.randomUUID(),
    label,
    kind: "archive",
    source: buffer,
    currentPage: 1,
    pageZoom: PAGE_ZOOM_DEFAULT,
    snapshot: null,
    thumbnailUrl: null,
  };
  fileCatalog.push(entry);
  enrichCatalogEntryThumbnail(entry);
  if (activate) await switchToFile(replace ? 0 : fileCatalog.length - 1);
  else updateFileView();
}

async function extractArchiveFromFiles(files) {
  const markupFile = files.find((f) => f.name === "document.xml");
  if (!markupFile) throw new Error("Archive must contain document.xml at its root.");
  const markupXml = await markupFile.text();
  const pageImages = new Map();
  const assetUrls = new Map();
  for (const f of files) {
    const relPath = f.webkitRelativePath || f.name;
    const parts = relPath.split("/");
    if (parts.length >= 2 && parts[parts.length - 2] === "pages") {
      const m = PAGE_IMAGE_RE.exec(f.name);
      if (m) pageImages.set(Number(m[1]), URL.createObjectURL(f));
    }
    const assetPath = archiveRelativeAssetPath(relPath);
    if (assetPath) {
      assetUrls.set(assetPath, URL.createObjectURL(f));
    } else if (parts.length >= 2 && /^(?:audio|video)$/i.test(parts[parts.length - 2])) {
      assetUrls.set(`${parts[parts.length - 2].toLowerCase()}/${f.name}`, URL.createObjectURL(f));
    }
  }
  return { markupXml, pageImages, assetUrls };
}

async function parseCatalogEntry(entry) {
  try {
    // A live entry, or a file the stream demo plays into: what is written so far (failing that, the file itself).
    const live = liveSource(entry);
    const docState = live && buildDocumentState(live.markupXml, livePageImageUrls(entry), entry.label, new Map(), { markupOnly: entry.kind === "markup", altChoices: entry.altChoices });
    if (live && (docState || !entry.playing)) {
      if (!docState) return null;
      docState.sharedPageUrls = true; // the entry's, kept from one version to the next: see livePageImageUrls()
      if (live.tokens?.length) docState.hostTokens = live.tokens;
      // Tokens before the first paint: the trace's effects would otherwise flash off while they are worked out.
      if (tokenLens.active || (isStreamingEntry(entry) && isAvailable("streaming.tokens"))) {
        await ensureTokenData(docState).catch(() => {});
      }
      return docState;
    }
    if (entry.kind === "markup") {
      const text = entry.source instanceof File
        ? await entry.source.text()
        : new TextDecoder().decode(entry.source);
      return buildDocumentState(text, new Map(), entry.label, new Map(), { markupOnly: true, altChoices: entry.altChoices });
    }
    if (entry.kind === "archive") {
      const buffer = entry.source instanceof File
        ? await entry.source.arrayBuffer()
        : entry.source;
      const { markupXml, pageImages, assetUrls } = await extractArchiveFromZipBuffer(buffer);
      return buildDocumentState(markupXml, pageImages, entry.label, assetUrls, { markupOnly: false, altChoices: entry.altChoices });
    }
    if (entry.kind === "folder") {
      const { markupXml, pageImages, assetUrls } = await extractArchiveFromFiles(entry.source);
      return buildDocumentState(markupXml, pageImages, entry.label, assetUrls, { markupOnly: false, altChoices: entry.altChoices });
    }
  } catch (err) {
    alert(`Failed to read ${entry.label}: ${err.message}`);
  }
  return null;
}

function persistActiveFileViewState() {
  if (activeFileIndex < 0 || !state) return;
  const entry = fileCatalog[activeFileIndex];
  entry.currentPage = state.currentPage;
  entry.pageZoom = pageZoomPercent;
}

function releaseActiveDocument() {
  if (activeFileIndex >= 0) {
    const entry = fileCatalog[activeFileIndex];
    if (entry?.snapshot) {
      revokeDocumentState(entry.snapshot);
      entry.snapshot = null;
    }
  }
  if (state) revokeDocumentState(state);
  state = null;
  selectedElementId = null;
  pagePanDrag = null;
  pagePanSuppressClick = false;
}

function clearFileCatalog() {
  releaseActiveDocument();
  for (const entry of fileCatalog) revokeCatalogEntry(entry);
  fileCatalog = [];
  activeFileIndex = -1;
}

async function switchToFile(index) {
  if (index < 0 || index >= fileCatalog.length) return;
  if (!confirmDiscardEditor()) return;

  persistActiveFileViewState();
  releaseActiveDocument();
  hideChangeBanner();

  activeFileIndex = index;
  const entry = fileCatalog[index];
  const docState = await parseCatalogEntry(entry);
  if (!docState) {
    revokeCatalogEntry(entry);
    fileCatalog.splice(index, 1);
    activeFileIndex = -1;
    if (fileCatalog.length) {
      await switchToFile(Math.min(index, fileCatalog.length - 1));
    } else {
      resetViewer();
    }
    return;
  }

  entry.snapshot = docState;
  docState.currentPage = entry.currentPage ?? 1;
  activateDocument(docState, entry);
  checkActiveFileChanged();
}

function navigateFile(direction) {
  if (!fileCatalog.length) return;
  const step = direction === "prev" ? -1 : 1;
  const nextIndex = activeFileIndex < 0
    ? (direction === "prev" ? fileCatalog.length - 1 : 0)
    : activeFileIndex + step;
  if (nextIndex < 0 || nextIndex >= fileCatalog.length || nextIndex === activeFileIndex) return;
  switchToFile(nextIndex);
}

function defaultFilePaneVisible() {
  return fileCatalog.length > 1;
}

function syncFilePaneDefault() {
  if (!filePaneUserToggled) {
    const wasVisible = userPaneVisible.file;
    const shouldBeVisible = defaultFilePaneVisible();
    userPaneVisible.file = shouldBeVisible;
    if (!wasVisible && shouldBeVisible) {
      paneRatios = [...DEFAULT_PANE_RATIOS];
      normalizePaneRatios();
    }
  }
}

async function closeCatalogFile(index) {
  if (index < 0 || index >= fileCatalog.length) return;

  const wasActive = index === activeFileIndex;
  const entry = fileCatalog[index];
  if (entry.dirty && !confirm(`${entry.label} has unsaved changes. Close it anyway?`)) return;
  if (wasActive) stopEditing({ render: false });

  if (wasActive) {
    releaseActiveDocument();
    activeFileIndex = -1;
  }

  revokeCatalogEntry(entry);
  fileCatalog.splice(index, 1);

  if (!fileCatalog.length) {
    resetViewer();
    return;
  }

  if (wasActive) {
    await switchToFile(Math.min(index, fileCatalog.length - 1));
    return;
  }

  if (index < activeFileIndex) {
    activeFileIndex -= 1;
  }
  updateFileView();
}

function renderFileView() {
  closeFileDownloadMenu();
  syncDownloadFileButton();
  if (!els.filePane) return;
  els.filePane.replaceChildren();
  if (!fileCatalog.length) return;

  const list = document.createElement("ul");
  list.className = "file-view-list";
  list.setAttribute("role", "listbox");
  list.setAttribute("aria-label", "Open files");

  let activeCard = null;
  fileCatalog.forEach((entry, index) => {
    const item = document.createElement("li");
    const card = document.createElement("div");
    card.className = "file-view-item";
    card.title = entry.label;
    card.tabIndex = 0;
    card.setAttribute("role", "option");
    if (index === activeFileIndex) {
      card.classList.add("is-active");
      card.setAttribute("aria-selected", "true");
      activeCard = card;
    } else {
      card.setAttribute("aria-selected", "false");
    }

    const thumbWrap = document.createElement("div");
    thumbWrap.className = "file-view-thumb-wrap";

    const closeBtn = document.createElement("button");
    closeBtn.type = "button";
    closeBtn.className = "file-view-close";
    closeBtn.setAttribute("aria-label", `Close ${entry.label}`);
    closeBtn.textContent = "×";
    closeBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      closeCatalogFile(index);
    });

    const dirtyDot = document.createElement("span");
    dirtyDot.className = "file-view-dirty";
    dirtyDot.title = "Unsaved changes";
    card.classList.toggle("is-dirty", !!entry.dirty);

    thumbWrap.append(createFileViewThumbnail(entry), closeBtn, dirtyDot);

    const label = document.createElement("span");
    label.className = "file-view-label";
    label.textContent = entry.label;
    label.dataset.name = entry.label;

    card.append(thumbWrap, label);
    card.addEventListener("click", (e) => {
      if (e.target.closest(".file-view-close")) return;
      switchToFile(index);
    });
    card.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        switchToFile(index);
      }
    });

    item.appendChild(card);
    list.appendChild(item);
  });

  els.filePane.appendChild(list);
  fitFileLabels();
  activeCard?.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "smooth" });
}

/**
 * A file name that doesn't fit is cut with "…", which also stands for its extension, to keep more of the name itself:
 * my_final_quar… (the card's title has it whole). The cut name is only drawn (find-in-page skips it); the name itself
 * stays in the page whole, hidden until found, so find-in-page matches any part of it: a match there shows the name
 * whole until the labels are next fit.
 */
function fitFileLabels() {
  for (const label of els.filePane?.querySelectorAll(".file-view-label[data-name]") ?? []) {
    const name = label.dataset.name;
    delete label.dataset.shown;
    label.textContent = name;
    const vertical = getComputedStyle(label).writingMode.startsWith("vertical"); // names turned in a side column
    const fits = () => (vertical ? label.scrollHeight <= label.clientHeight : label.scrollWidth <= label.clientWidth);
    if (fits()) continue;
    const dot = name.lastIndexOf(".");
    const stem = dot > 0 ? name.slice(0, dot) : name;
    let lo = 1;
    let hi = dot > 0 ? stem.length : stem.length - 1; // with an extension, all of the name may fit before "…"
    while (lo < hi) {
      const mid = Math.ceil((lo + hi) / 2);
      label.textContent = `${stem.slice(0, mid)}…`;
      if (fits()) lo = mid;
      else hi = mid - 1;
    }
    const whole = document.createElement("span");
    whole.hidden = "until-found";
    whole.textContent = name;
    whole.addEventListener("beforematch", () => delete label.dataset.shown);
    label.dataset.shown = `${stem.slice(0, lo)}…`;
    label.replaceChildren(whole);
  }
}

let fileLabelsFitFrame = 0;
let fileLabelsFitLength = null;
if (els.filePane) {
  // Fit again only when the pane changes along its names: not when a found name, shown whole, wraps.
  new ResizeObserver(([{ contentRect }]) => {
    const label = els.filePane.querySelector(".file-view-label");
    const vertical = label && getComputedStyle(label).writingMode.startsWith("vertical");
    const length = `${vertical ? "v" : "h"}${vertical ? contentRect.height : contentRect.width}`;
    if (length === fileLabelsFitLength) return;
    fileLabelsFitLength = length;
    cancelAnimationFrame(fileLabelsFitFrame);
    fileLabelsFitFrame = requestAnimationFrame(fitFileLabels);
  }).observe(els.filePane);
}

/** Downloads an open file as it is now: its applied edits included, in its own format. */
function downloadCatalogFile(entry) {
  if (entry.kind === "folder") return;
  if (entry.kind === "live") {
    downloadBlob(new Blob([entry.source.markupXml], { type: "application/xml" }), entry.label);
    return;
  }
  downloadBlob(new Blob([entry.source]), entry.label);
}

async function downloadOriginalFile(entry) {
  const info = await resolveOriginalSource(entry);
  const part = info && (await readPackagePart(entry, info.path));
  if (!part) {
    alert(`The original file of ${entry.label} could not be read.`);
    return;
  }
  downloadBlob(part, info.name);
}

/** Download is available for an open file, and for a folder that carries its original file. */
function syncDownloadFileButton() {
  const btn = els.downloadFileBtn;
  if (!btn) return;
  const entry = fileCatalog[activeFileIndex];
  const original = entry?.originalSource?.info;
  btn.setAttribute("aria-disabled", String(!entry || !!entry.playing || (entry.kind === "folder" && !original)));
  btn.toggleAttribute("aria-haspopup", !!original);
  btn.title = !entry
    ? "Download is available once a file is open"
    : entry.playing
    ? "Download is paused while the stream demo plays"
    : original
      ? "Download the active file, or the original file it was made from"
      : entry.kind === "folder"
        ? "Download is available for files, and for folders that carry their original file"
        : "Download the active file, with any applied edits";
}

/** With an original file in the package, offers it next to the file itself; otherwise downloads the file. */
async function onFileDownloadClick() {
  const button = els.downloadFileBtn;
  const entry = fileCatalog[activeFileIndex];
  if (!entry || button.getAttribute("aria-disabled") === "true") return;
  const info = await resolveOriginalSource(entry);
  if (!info) {
    downloadCatalogFile(entry);
    return;
  }
  const items = [];
  if (entry.kind !== "folder") {
    items.push({ label: entry.kind === "archive" ? "DocLang archive" : "DocLang document", name: entry.label, run: () => downloadCatalogFile(entry) });
  }
  items.push({ label: "Original file", name: info.name, run: () => downloadOriginalFile(entry) });
  openFileDownloadMenu(button, items);
}

function closeFileDownloadMenu() {
  if (!fileDownloadMenu) return;
  fileDownloadMenu.button.setAttribute("aria-expanded", "false");
  fileDownloadMenu.el.remove();
  document.removeEventListener("pointerdown", fileDownloadMenu.onOutside, true);
  document.removeEventListener("keydown", fileDownloadMenu.onKey, true);
  fileDownloadMenu = null;
}

function openFileDownloadMenu(button, items) {
  const reopen = fileDownloadMenu?.button !== button;
  closeFileDownloadMenu();
  if (!reopen) return;
  const el = document.createElement("div");
  el.className = "file-download-menu";
  el.setAttribute("role", "menu");
  for (const item of items) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.setAttribute("role", "menuitem");
    btn.className = "file-download-menu-item";
    const label = document.createElement("span");
    label.textContent = item.label;
    const name = document.createElement("span");
    name.className = "file-download-menu-name";
    name.textContent = item.name;
    btn.append(label, name);
    btn.addEventListener("click", () => {
      closeFileDownloadMenu();
      item.run();
    });
    el.append(btn);
  }
  document.body.append(el);
  const rect = button.getBoundingClientRect();
  const left = Math.min(rect.right - el.offsetWidth, window.innerWidth - el.offsetWidth - 8);
  el.style.left = `${Math.max(8, left)}px`;
  el.style.top = `${rect.bottom + 4}px`;
  const onOutside = (e) => {
    if (!el.contains(e.target) && !button.contains(e.target)) closeFileDownloadMenu();
  };
  const onKey = (e) => {
    if (e.key !== "Escape") return;
    e.stopPropagation();
    closeFileDownloadMenu();
    button.focus();
  };
  document.addEventListener("pointerdown", onOutside, true);
  document.addEventListener("keydown", onKey, true);
  button.setAttribute("aria-expanded", "true");
  fileDownloadMenu = { el, button, onOutside, onKey };
  el.querySelector("button")?.focus();
}

// --- Original source (DocLang 0.10 packages, spec "Original source") ---

/** Path of a folder file relative to the opened folder, as a part path. */
function folderPartPath(file) {
  const rel = file.webkitRelativePath || file.name;
  return rel.includes("/") ? rel.slice(rel.indexOf("/") + 1) : rel;
}

/** A part of an open archive or folder, by its path from the package root, or null. */
async function readPackagePart(entry, path) {
  if (entry.kind === "archive") {
    const buffer = entry.source instanceof File ? await entry.source.arrayBuffer() : entry.source;
    const [part] = await unzip(buffer, { shouldExtract: (name) => name === path });
    return part ? new Blob([part.data]) : null;
  }
  if (entry.kind === "folder") return entry.source.find((f) => folderPartPath(f) === path) ?? null;
  return null;
}

/** The part a package-level relationship targets, as a path from the package root. */
function packageRelationshipTarget(rels, type) {
  const rel = [...rels.getElementsByTagNameNS(PACKAGE_RELATIONSHIPS_NS, "Relationship")]
    .find((r) => r.getAttribute("Type") === type && r.getAttribute("TargetMode") !== "External");
  const target = rel?.getAttribute("Target");
  if (!target) return null;
  try {
    return normalizeArchivePath(decodeURIComponent(target).replace(/^\/+/, ""));
  } catch {
    return null;
  }
}

/**
 * The original file a package carries, as `{ path, name }`, or null. The name is the one its source descriptor records,
 * else the open file's name with the extension(s) of the part. Cached per bytes of the entry.
 */
async function resolveOriginalSource(entry) {
  if (entry.kind !== "archive" && entry.kind !== "folder") return null;
  if (entry.originalSource && entry.originalSource.of === entry.source) return entry.originalSource.info;
  let info = null;
  try {
    const relsPart = await readPackagePart(entry, "_rels/.rels");
    const rels = relsPart && new DOMParser().parseFromString(await relsPart.text(), "application/xml");
    const path = rels && packageRelationshipTarget(rels, SOURCE_RELATIONSHIP_TYPE);
    if (path) {
      let name = null;
      const metadataPath = packageRelationshipTarget(rels, SOURCE_METADATA_RELATIONSHIP_TYPE);
      const metadataPart = metadataPath && (await readPackagePart(entry, metadataPath));
      if (metadataPart) {
        const root = new DOMParser().parseFromString(await metadataPart.text(), "application/xml").documentElement;
        if (root?.namespaceURI === SOURCE_METADATA_NS && root.localName === "source") {
          name = root.getAttribute("name")?.split(/[\\/]/).pop()?.trim() || null;
        }
      }
      info = { path, name: name || defaultOriginalFileName(entry.label, path) };
    }
  } catch {
    info = null;
  }
  entry.originalSource = { of: entry.source, info };
  return info;
}

function defaultOriginalFileName(label, path) {
  const stem = label.replace(/\.(dclx|zip)$/i, "");
  const base = path.split("/").pop() ?? "";
  const dot = base.indexOf(".");
  return dot > 0 ? stem + base.slice(dot) : stem;
}

function updateFileView() {
  syncStreamDemoBar();
  syncFilePaneDefault();
  syncFilePaneCloseAllButton();
  renderFileView();
  syncToolbarPaneCheckboxes();
  applyPaneLayout();
}

function syncFilePaneCloseAllButton() {
  if (!els.filePaneCloseAll) return;
  els.filePaneCloseAll.hidden = fileCatalog.length === 0;
}

function initFilePaneCloseAll() {
  els.filePaneCloseAll?.addEventListener("click", () => {
    if (!fileCatalog.length) return;
    const count = fileCatalog.length;
    const message = count === 1
      ? `Remove "${fileCatalog[0].label}" from the viewer?`
      : `Remove all ${count} open files from the viewer?`;
    if (confirm(message)) resetViewer();
  });
}

/**
 * True when DocLang or Preview is the pane the user is interacting with, so
 * up/down/page-up/page-down should scroll it instead of flipping pages. Neither pane
 * has a focusable container (unlike Original), so plain :focus never lands there
 * on click — the browser instead scrolls whichever of them the pointer is over, so we
 * key off :hover (which also matches while hovering a descendant); :focus-within is
 * kept as a fallback for keyboard-only navigation onto a link inside either pane.
 */
function isScrollablePaneFocused() {
  const active = document.activeElement;
  return Boolean(
    els.markupPane?.contains(active)
    || els.renderedPane?.contains(active)
    || els.markupPane?.matches(":hover")
    || els.renderedPane?.matches(":hover"),
  );
}

function initPageWheelNav() {
  if (!els.pagePane) return;

  let pixelAccum = 0;
  let pixelGestureUntil = 0;
  let lastFlipAt = 0;

  function wheelDir(e) {
    if (e.deltaMode === 1) {
      return e.deltaY > 0 ? 1 : e.deltaY < 0 ? -1 : 0;
    }
    if (e.deltaMode === 2) {
      return Math.sign(e.deltaY);
    }
    const now = performance.now();
    if (now > pixelGestureUntil) pixelAccum = 0;
    pixelGestureUntil = now + PAGE_WHEEL_GESTURE_MS;
    pixelAccum += e.deltaY;
    if (Math.abs(pixelAccum) >= PAGE_WHEEL_PIXEL_THRESHOLD) {
      const dir = pixelAccum > 0 ? 1 : -1;
      pixelAccum = 0;
      return dir;
    }
    return 0;
  }

  function tryFlipPage(dir) {
    if (!dir || !state) return false;
    const now = performance.now();
    if (now - lastFlipAt < PAGE_WHEEL_COOLDOWN_MS) return false;
    const before = state.currentPage;
    goToPage(state.currentPage + dir);
    if (state.currentPage !== before) {
      lastFlipAt = now;
      return true;
    }
    return false;
  }

  function isScrollAtTop(pane) {
    return pane.scrollTop <= 0;
  }

  function isScrollAtBottom(pane) {
    return pane.scrollTop + pane.clientHeight >= pane.scrollHeight - 1;
  }

  function onScrollPaneWheel(e, pane) {
    if (!state || state.markupOnly || state.pageCount <= 1) return;
    const dir = wheelDir(e);
    if (!dir) return;

    const atTop = isScrollAtTop(pane);
    const atBottom = isScrollAtBottom(pane);
    const wantPrev = dir < 0 && atTop;
    const wantNext = dir > 0 && atBottom;
    if (!wantPrev && !wantNext) return;

    e.preventDefault();
    if (!tryFlipPage(dir)) return;

    requestAnimationFrame(() => {
      pane.scrollTop = dir > 0 ? 0 : pane.scrollHeight;
    });
  }

  els.pagePane.addEventListener(
    "wheel",
    (e) => {
      if (!state?.hasPageView || pageStream) return; // the continuous stream just scrolls
      const pane = pageViewScrollPane();
      if (!pane) return;
      const scrollable = pane.scrollHeight > pane.clientHeight || pane.scrollWidth > pane.clientWidth;
      if (scrollable) {
        onScrollPaneWheel(e, pane);
        return;
      }
      e.preventDefault();
      const dir = wheelDir(e);
      if (dir) tryFlipPage(dir);
    },
    { passive: false },
  );

  // Scrolling past the end of the Paged Preview flips the page, as in the Original pane. The DocLang pane and the
  // Pageless Preview do not: they are read or worked in by scrolling, and a stray wheel at the end must not change the page.
  els.renderedPane?.addEventListener(
    "wheel",
    (e) => {
      if (effectiveReadingLayoutMode() === "paged" && !isReadingStreamLayout()) onScrollPaneWheel(e, els.renderedPane);
    },
    { passive: false },
  );

  els.pagePane.tabIndex = 0;
  els.pagePane.setAttribute("role", "region");
  els.pagePane.setAttribute("aria-label", "Original");

  els.pagePane.addEventListener("pointerdown", (e) => {
    if (state?.hasPageView) els.pagePane.focus({ preventScroll: true });
  });

  document.addEventListener("keydown", (e) => {
    if (!state) return;
    if (isTypingTarget(document.activeElement) || hasShortcutModifier(e)) return;

    if (hotkeysEnabled && (e.key === "n" || e.key === "N")) {
      e.preventDefault();
      navigateBbox("next");
      return;
    }
    if (hotkeysEnabled && (e.key === "p" || e.key === "P")) {
      e.preventDefault();
      navigateBbox("prev");
      return;
    }
    if (!state.hasPageView) return;

    let dir = 0;
    switch (e.key) {
      // Page Up / Page Down flip pages wherever the left and right arrows do, also over a pane that scrolls.
      case "ArrowRight":
      case "PageDown":
        dir = 1;
        break;
      case "ArrowLeft":
      case "PageUp":
        dir = -1;
        break;
      case "ArrowDown":
        if (isScrollablePaneFocused()) return;
        dir = 1;
        break;
      case "ArrowUp":
        if (isScrollablePaneFocused()) return;
        dir = -1;
        break;
      default:
        return;
    }

    e.preventDefault();
    tryFlipPage(dir);
  });
}

function pageViewScrollPane() {
  if (!els.pagePane) return null;
  return els.pagePane.querySelector(".page-view-port") ?? els.pagePane;
}

function isPagePaneScrollable() {
  const pane = pageViewScrollPane();
  if (!pane) return false;
  return pane.scrollWidth > pane.clientWidth || pane.scrollHeight > pane.clientHeight;
}

function canStartPagePan(event) {
  if (!(event.target instanceof Element)) return false;
  if (!event.target.closest(".page-view")) return false;
  return isPagePaneScrollable();
}

function updatePagePanePanCursor() {
  if (!els.pagePane) return;
  els.pagePane.classList.toggle("can-pan", isPagePaneScrollable() && !pagePanDrag);
}

function initPageViewControls() {
  if (!els.pagePane) return;

  // A drag near 100% stays there; the arrow keys step on past it.
  let zoomDragging = false;
  els.pageZoom?.addEventListener("pointerdown", () => { zoomDragging = true; });
  window.addEventListener("pointerup", () => { zoomDragging = false; });
  els.pageZoom?.addEventListener("input", () => {
    const value = Number(els.pageZoom.value);
    if (zoomDragging && value !== PAGE_ZOOM_DEFAULT && Math.abs(value - PAGE_ZOOM_DEFAULT) <= PAGE_ZOOM_SNAP) {
      els.pageZoom.value = String(PAGE_ZOOM_DEFAULT);
    }
    pageZoomPercent = Math.max(pageZoomMin(), Number(els.pageZoom.value));
    if (Number(els.pageZoom.value) < pageZoomMin()) {
      els.pageZoom.value = String(pageZoomPercent);
    }
    els.pageZoom.setAttribute("aria-valuenow", String(pageZoomPercent));
    updatePageZoomResetButton();
    refreshPageViewLayout();
  });

  els.pageZoomFitMark?.addEventListener("click", () => {
    if (pageZoomPercent !== PAGE_ZOOM_DEFAULT) resetPageZoom();
  });

  els.pageZoomReset?.addEventListener("click", () => {
    if (pageZoomPercent === PAGE_ZOOM_DEFAULT) return;
    resetPageZoom();
  });

  els.pagePane.addEventListener("pointerdown", (e) => {
    if (e.button !== 0 || !canStartPagePan(e)) return;
    const scrollPane = pageViewScrollPane();
    if (!scrollPane) return;
    pagePanDrag = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      scrollLeft: scrollPane.scrollLeft,
      scrollTop: scrollPane.scrollTop,
      moved: false,
    };
  });

  els.pagePane.addEventListener("pointermove", (e) => {
    if (!pagePanDrag || e.pointerId !== pagePanDrag.pointerId) return;
    const dx = e.clientX - pagePanDrag.startX;
    const dy = e.clientY - pagePanDrag.startY;
    if (!pagePanDrag.moved && Math.hypot(dx, dy) >= PAGE_PAN_DRAG_THRESHOLD) {
      pagePanDrag.moved = true;
      els.pagePane.classList.add("is-panning");
      els.pagePane.classList.remove("can-pan");
      els.pagePane.setPointerCapture(e.pointerId);
    }
    if (!pagePanDrag.moved) return;
    const scrollPane = pageViewScrollPane();
    if (!scrollPane) return;
    scrollPane.scrollLeft = pagePanDrag.scrollLeft + pagePanDrag.startX - e.clientX;
    scrollPane.scrollTop = pagePanDrag.scrollTop + pagePanDrag.startY - e.clientY;
    e.preventDefault();
  });

  function endPagePan(e) {
    if (!pagePanDrag || e.pointerId !== pagePanDrag.pointerId) return;
    if (pagePanDrag.moved) pagePanSuppressClick = true;
    pagePanDrag = null;
    els.pagePane.classList.remove("is-panning");
    if (els.pagePane.hasPointerCapture(e.pointerId)) {
      els.pagePane.releasePointerCapture(e.pointerId);
    }
    updatePagePanePanCursor();
  }

  els.pagePane.addEventListener("pointerup", endPagePan);
  els.pagePane.addEventListener("pointercancel", endPagePan);
}

function escapeHtml(text) {
  return String(text)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function headTextPreview(el, maxLen = 72) {
  const text = el.textContent?.replace(/\s+/g, " ").trim() ?? "";
  if (!text) return "—";
  return text.length > maxLen ? `${text.slice(0, maxLen)}…` : text;
}

function virtualTextHeadLocations(el) {
  const parent = el.parentElement;
  if (!parent) return [];
  const nodes = [...parent.childNodes];
  const idx = nodes.indexOf(el);
  if (idx < 0) return [];
  return parseElementHeadAt(nodes, idx + 1)?.locs ?? [];
}

function elementHeadLocations(el) {
  const own = headLocations(el);
  return isLocationBlock(own) ? own : virtualTextHeadLocations(el);
}

/** URI of an element's <href> head child, or null. */
function readHrefUri(el) {
  const hrefEl = childElements(el).find((c) => localName(c) === "href");
  return hrefEl?.getAttribute("uri")?.trim() || null;
}

/** Allow only http(s) / mailto targets for rendered links. */
function safeLinkUri(uri) {
  return uri && /^(https?:|mailto:)/i.test(uri) ? uri : null;
}

function firstHeadChild(el, tag) {
  return childElements(el).find((child) => localName(child) === tag) ?? null;
}

const ELEMENT_LAYERS = new Set(["body", "background", "furniture"]);

function layerFromHeadNodes(nodes, startIdx) {
  let i = startIdx;
  while (i < nodes.length) {
    const node = nodes[i];
    if (node.nodeType !== Node.ELEMENT_NODE) {
      i += 1;
      continue;
    }
    const tag = localName(node);
    if (tag === "layer") {
      const value = node.getAttribute("value") ?? "body";
      return ELEMENT_LAYERS.has(value) ? value : "body";
    }
    if (tag === "location") break;
    if (HEAD_TAGS.has(tag)) {
      i += 1;
      continue;
    }
    break;
  }
  return "body";
}

function elementLayer(el) {
  const layerEl = firstHeadChild(el, "layer");
  if (layerEl) {
    const value = layerEl.getAttribute("value") ?? "body";
    return ELEMENT_LAYERS.has(value) ? value : "body";
  }
  if (isLocationBlock(headLocations(el))) return "body";
  const parent = el.parentElement;
  if (!parent) return "body";
  const nodes = [...parent.childNodes];
  const idx = nodes.indexOf(el);
  if (idx < 0) return "body";
  return layerFromHeadNodes(nodes, idx + 1);
}

function layerClassForValue(layer) {
  if (layer === "furniture") return "layer-furniture";
  if (layer === "background") return "layer-background";
  return "";
}

function applyElementLayerAttr(sourceEl, domEl) {
  domEl.setAttribute("data-doclang-layer", elementLayer(sourceEl));
}

function syncReadingLayerCheckboxes() {
  if (els.showReadingFurniture) els.showReadingFurniture.checked = showReadingFurniture;
  if (els.showReadingBackground) els.showReadingBackground.checked = showReadingBackground;
  if (els.showReadingLayers) {
    els.showReadingLayers.checked = showReadingFurniture && showReadingBackground;
    els.showReadingLayers.indeterminate = showReadingFurniture !== showReadingBackground;
  }
  if (els.showReadingBboxes) els.showReadingBboxes.checked = showReadingBboxes;
  if (els.cropPictures) els.cropPictures.checked = cropPictures;
  if (els.clickableLinks) els.clickableLinks.checked = clickableLinks;
  els.renderedPane?.classList.toggle("links-clickable", clickableLinks);
  if (els.pictureDetails) els.pictureDetails.checked = showPictureDetails;
  els.renderedPane?.classList.toggle("picture-details-hidden", !showPictureDetails);
  if (els.readingPictureContents) els.readingPictureContents.checked = showReadingPictureContents;
  applyReadingPictureContents();
}

/** Opens or closes every picture's contents in the Flowing layout, and shows or hides them on the Paged one's pages. */
function applyReadingPictureContents() {
  els.renderedPane?.classList.toggle("picture-contents-hidden", !showReadingPictureContents);
  for (const details of els.renderedPane?.querySelectorAll("details.rendered-picture-contents") ?? []) {
    details.open = showReadingPictureContents;
  }
}

function applyReadingBboxStyle() {
  const root = document.documentElement.style;
  setCssVar(root, "--reading-bbox-color", readingBboxStyle.color);
  setCssVar(root, "--reading-bbox-width", readingBboxStyle.width != null ? `${readingBboxStyle.width}px` : null);
  setCssVar(root, "--reading-bbox-line", readingBboxStyle.style);
}

function initReadingBboxStyle() {
  if (!els.readingBboxFields) return;
  enhanceArrowRangeInputs(els.readingBboxFields);
  const accent = getComputedStyle(document.documentElement).getPropertyValue("--accent");
  const values = { color: readingBboxStyle.color ?? toHexColor(accent), width: readingBboxStyle.width ?? 1, style: readingBboxStyle.style ?? "solid" };
  for (const input of els.readingBboxFields.querySelectorAll("[data-reading-bbox]")) {
    input.value = String(values[input.dataset.readingBbox]);
    if (input.type === "range") updateArrowRangeReadout(input);
  }
  applyReadingBboxStyle();
}

function onReadingBboxStyleInput(e) {
  const input = e.target.closest?.("[data-reading-bbox]");
  if (!input) return;
  const field = input.dataset.readingBbox;
  readingBboxStyle[field] = field === "width" ? Number(input.value) : input.value;
  if (input.type === "range") updateArrowRangeReadout(input);
  applyReadingBboxStyle();
  persistReadingOverlayPrefs();
}

function onReadingLayersChanged() {
  syncReadingLayerCheckboxes();
  syncReadingLayerVisibility();
  persistReadingOverlayPrefs();
}

function loadReadingOverlayPrefs() {
  try {
    const data = JSON.parse(localStorage.getItem(READING_OVERLAY_PREFS_STORAGE_KEY) ?? "null");
    if (typeof data?.furniture === "boolean") showReadingFurniture = data.furniture;
    if (typeof data?.background === "boolean") showReadingBackground = data.background;
    if (typeof data?.bboxes === "boolean") showReadingBboxes = data.bboxes;
    if (data?.bboxStyle && typeof data.bboxStyle === "object") readingBboxStyle = data.bboxStyle;
    if (typeof data?.cropPictures === "boolean") cropPictures = data.cropPictures;
    if (typeof data?.clickableLinks === "boolean") clickableLinks = data.clickableLinks;
    if (typeof data?.pictureDetails === "boolean") showPictureDetails = data.pictureDetails;
    if (typeof data?.pictureContents === "boolean") showReadingPictureContents = data.pictureContents;
  } catch {
    /* ignore invalid stored prefs */
  }
}

function persistReadingOverlayPrefs() {
  try {
    localStorage.setItem(READING_OVERLAY_PREFS_STORAGE_KEY, JSON.stringify({ furniture: showReadingFurniture, background: showReadingBackground, bboxes: showReadingBboxes, bboxStyle: readingBboxStyle, cropPictures, clickableLinks, pictureDetails: showPictureDetails, pictureContents: showReadingPictureContents }));
  } catch {
    /* ignore quota / private mode */
  }
}

/** @returns {{ key: string, value: string, isDefault: boolean }[]} */
function collectElementHeadInfo(el, defaultResolution) {
  const labelEl = firstHeadChild(el, "label");
  const threadEl = firstHeadChild(el, "thread");
  const xrefEl = firstHeadChild(el, "xref");
  const hrefEl = firstHeadChild(el, "href");
  const layerEl = firstHeadChild(el, "layer");
  const captionEl = firstHeadChild(el, "caption");
  const descriptionEl = firstHeadChild(el, "description");
  const summaryEl = firstHeadChild(el, "summary");
  const customEl = firstHeadChild(el, "custom");
  const locs = elementHeadLocations(el);
  const rows = [{ key: "element", value: elementLabel(el), isDefault: false }];
  if (el.hasAttribute("class") || localName(el) === "picture") {
    rows.push({ key: "class", value: el.getAttribute("class") ?? "undefined", isDefault: !el.hasAttribute("class") });
  }

  rows.push({
    key: "label",
    value: labelEl?.getAttribute("value") ?? "undefined",
    isDefault: !labelEl?.hasAttribute("value"),
  });

  if (threadEl) {
    rows.push({
      key: "thread_id",
      value: threadEl.getAttribute("thread_id") ?? "—",
      isDefault: false,
    });
  } else {
    rows.push({ key: "thread", value: "—", isDefault: true });
  }

  if (xrefEl) {
    rows.push({
      key: "xref",
      value: `thread_id ${xrefEl.getAttribute("thread_id") ?? "—"}`,
      isDefault: false,
    });
  } else {
    rows.push({ key: "xref", value: "—", isDefault: true });
  }

  if (hrefEl) {
    rows.push({
      key: "href",
      value: hrefEl.getAttribute("uri") ?? "—",
      isDefault: false,
    });
  } else {
    rows.push({ key: "href", value: "—", isDefault: true });
  }

  rows.push({
    key: "layer",
    value: layerEl?.getAttribute("value") ?? "body",
    isDefault: !layerEl?.hasAttribute("value"),
  });

  const cornerLabels = locs.length === 8
    ? ["x0", "y0", "x1", "y1", "x2", "y2", "x3", "y3"]
    : ["x_min", "y_min", "x_max", "y_max"];
  if (isLocationBlock(locs)) {
    for (let idx = 0; idx < locs.length; idx += 1) {
      const loc = locs[idx];
      const axisDefault = idx % 2 === 0 ? defaultResolution.width : defaultResolution.height;
      const resolution = locationResolution(loc, axisDefault);
      const value = locationValue(loc);
      const offPage = value < 0 || value >= resolution;
      rows.push({
        key: cornerLabels[idx],
        value: `${value} @ ${resolution}${offPage ? " (off page)" : ""}`,
        isDefault: false,
      });
    }
  } else {
    for (const key of cornerLabels) {
      rows.push({ key, value: "—", isDefault: false });
    }
  }

  rows.push({
    key: "caption",
    value: captionEl ? headTextPreview(captionEl) : "—",
    isDefault: !captionEl,
  });
  rows.push({
    key: "description",
    value: descriptionEl ? headTextPreview(descriptionEl) : "—",
    isDefault: !descriptionEl,
  });
  rows.push({
    key: "summary",
    value: summaryEl ? headTextPreview(summaryEl) : "—",
    isDefault: !summaryEl,
  });
  rows.push({
    key: "custom",
    value: customEl ? headTextPreview(customEl) : "—",
    isDefault: !customEl,
  });

  return rows;
}

function elementHeadTooltipHtml(el, defaultResolution) {
  const rows = collectElementHeadInfo(el, defaultResolution);
  const body = rows
    .map(({ key, value, isDefault }) => {
      const rendered = escapeHtml(value);
      const suffix = isDefault ? ' <span class="head-default">(default)</span>' : "";
      return `<tr><th scope="row">${escapeHtml(key)}</th><td>${rendered}${suffix}</td></tr>`;
    })
    .join("");
  return `<table class="head-tooltip"><tbody>${body}</tbody></table>`;
}

const cursorHintEl = document.getElementById("cursor-hint");
const CURSOR_HINT_OFFSET = 10;
const CURSOR_HINT_MARGIN = 8;

/**
 * Hints appear once the pointer has been on something for a moment, so they don't flicker past while it crosses the
 * page; once one is showing (or just was), the next one shows at once, so moving along a row of controls stays quick.
 */
const CURSOR_HINT_DELAY_MS = 300;
let cursorHintTimer = 0;
let cursorHintPending = null;
let cursorHintHiddenAt = -Infinity;

function scheduleCursorHint(render) {
  const warm = !cursorHintEl.hidden || performance.now() - cursorHintHiddenAt < CURSOR_HINT_DELAY_MS;
  if (warm) {
    clearTimeout(cursorHintTimer);
    cursorHintTimer = 0;
    cursorHintPending = null;
    render();
    return;
  }
  cursorHintPending = render; // the latest content and position, when the wait is over
  cursorHintTimer ||= setTimeout(() => {
    cursorHintTimer = 0;
    const pending = cursorHintPending;
    cursorHintPending = null;
    pending?.();
  }, CURSOR_HINT_DELAY_MS);
}

function hideCursorHint() {
  clearTimeout(cursorHintTimer);
  cursorHintTimer = 0;
  cursorHintPending = null;
  if (!cursorHintEl.hidden) cursorHintHiddenAt = performance.now();
  cursorHintEl.hidden = true;
  cursorHintEl.classList.remove("cursor-hint-detail");
  cursorHintEl.replaceChildren();
}

function showCursorHint(content, clientX, clientY, options) {
  scheduleCursorHint(() => renderCursorHint(content, clientX, clientY, options));
}

function renderCursorHint(content, clientX, clientY, { detail = false } = {}) {
  cursorHintEl.replaceChildren();
  if (typeof content === "string") {
    cursorHintEl.textContent = content;
  } else {
    cursorHintEl.appendChild(content);
  }
  cursorHintEl.classList.toggle("cursor-hint-detail", detail);
  cursorHintEl.hidden = false;

  let left = clientX + CURSOR_HINT_OFFSET;
  let top = clientY + CURSOR_HINT_OFFSET;
  const rect = cursorHintEl.getBoundingClientRect();
  if (left + rect.width > window.innerWidth - CURSOR_HINT_MARGIN) {
    left = clientX - rect.width - CURSOR_HINT_OFFSET;
  }
  if (top + rect.height > window.innerHeight - CURSOR_HINT_MARGIN) {
    top = clientY - rect.height - CURSOR_HINT_OFFSET;
  }
  cursorHintEl.style.left = `${Math.max(CURSOR_HINT_MARGIN, left)}px`;
  cursorHintEl.style.top = `${Math.max(CURSOR_HINT_MARGIN, top)}px`;
}

function showCursorHintHtml(html, clientX, clientY) {
  scheduleCursorHint(() => renderCursorHintHtml(html, clientX, clientY));
}

function renderCursorHintHtml(html, clientX, clientY) {
  cursorHintEl.innerHTML = html;
  cursorHintEl.classList.add("cursor-hint-detail");
  cursorHintEl.hidden = false;

  let left = clientX + CURSOR_HINT_OFFSET;
  let top = clientY + CURSOR_HINT_OFFSET;
  const rect = cursorHintEl.getBoundingClientRect();
  if (left + rect.width > window.innerWidth - CURSOR_HINT_MARGIN) {
    left = clientX - rect.width - CURSOR_HINT_OFFSET;
  }
  if (top + rect.height > window.innerHeight - CURSOR_HINT_MARGIN) {
    top = clientY - rect.height - CURSOR_HINT_OFFSET;
  }
  cursorHintEl.style.left = `${Math.max(CURSOR_HINT_MARGIN, left)}px`;
  cursorHintEl.style.top = `${Math.max(CURSOR_HINT_MARGIN, top)}px`;
}

function initFileTypeHints() {
  const extensions = [...hostAccept, ...SUPPORTED_FILE_EXTENSIONS];
  if (els.emptyStateFileTypes) {
    els.emptyStateFileTypes.innerHTML = extensions.map((ext) => `<code>${ext}</code>`).join(", ");
  }
  const title = document.querySelector("#empty-state-prompt .empty-state-title");
  if (title) title.textContent = hostAccept.length ? "Drop a file here" : "Drop a DocLang file here";
  const input = document.getElementById("input-archive");
  const ownAccept = input?.dataset.ownAccept ?? input?.accept;
  if (input) {
    input.dataset.ownAccept = ownAccept;
    input.accept = [...hostAccept, ownAccept].filter(Boolean).join(",");
  }
}

function initCursorHints() {
  els.markupPane?.addEventListener("mousemove", (e) => {
    const tokenSpan = e.target.closest(".token-span");
    setHoveredMarkupToken(tokenSpan);
    if (tokenSpan) {
      showCursorHint(markupTokenHint(tokenSpan), e.clientX, e.clientY);
      return;
    }
    if (!e.target.closest(".markup-ghost-tag-part")) {
      hideCursorHint();
      return;
    }
    showCursorHint(VIRTUAL_TEXT_TAG_HINT, e.clientX, e.clientY);
  });
  els.markupPane?.addEventListener("mouseleave", () => {
    setHoveredMarkupToken(null);
    hideCursorHint();
  });

  els.openFileBtn?.addEventListener("mousemove", (e) => {
    showCursorHint(OPEN_FILE_HINT, e.clientX, e.clientY);
  });
  els.openFileBtn?.addEventListener("mouseleave", hideCursorHint);
  // The help names the modifier of this platform.
  for (const key of document.querySelectorAll("kbd.mod-key")) key.textContent = `${MOD_KEY_LABEL}${key.dataset.key}`;
}

/**
 * Shows every `title` next to the cursor, after a short delay (see CURSOR_HINT_DELAY_MS). The native tooltip appears only
 * after a long delay and cannot be styled, so the titles from the pointer's element up to the root are moved to `data-hint` as the pointer reaches them
 * (and again whenever the code sets a new one), all of them, or the browser would show an outer title as well.
 */
function moveTitlesToHints(target) {
  for (let el = target; el?.getAttribute; el = el.parentElement) {
    const title = el.getAttribute("title");
    if (title === null) continue;
    if (title) el.dataset.hint = title;
    else delete el.dataset.hint;
    el.removeAttribute("title");
  }
}

/** The hint for what the pointer is on: a disabled control gives way to the hint of what holds it, which says why. */
function quickHintOwner(target) {
  const el = target.closest?.("[data-hint]");
  return el?.disabled ? (el.parentElement.closest("[data-hint]") ?? el) : el;
}

function initQuickHints() {
  let owner = null;
  document.addEventListener("mouseover", (e) => moveTitlesToHints(e.target), true);
  document.addEventListener("mousemove", (e) => {
    moveTitlesToHints(e.target); // a title set while the pointer was already there
    if (e.buttons) return; // no hints on the way of a drag
    const el = quickHintOwner(e.target);
    if (el) {
      owner = el;
      showCursorHint(el.dataset.hint, e.clientX, e.clientY);
    } else if (owner) {
      owner = null;
      hideCursorHint();
    }
  });
  // On pointerdown: a drag that cancels it (e.g. of a bbox handle) gets no mousedown.
  document.addEventListener("pointerdown", () => {
    if (!owner) return;
    owner = null;
    hideCursorHint();
  }, true);
}

function initFormulaRewriteHints() {
  els.renderedPane?.addEventListener("mousemove", (e) => {
    const badge = e.target.closest?.(".formula-rewrite-badge");
    if (!badge) {
      hideCursorHint();
      return;
    }
    const wrap = document.createElement("div");
    const title = document.createElement("div");
    title.textContent = FORMULA_REWRITE_HINT;
    title.className = "formula-rewrite-title";
    const pre = document.createElement("pre");
    pre.className = "formula-rewrite-latex";
    pre.textContent = badge.dataset.latex ?? "";
    const copy = document.createElement("div");
    copy.className = "formula-rewrite-copy";
    copy.textContent = badge.classList.contains("copied") ? FORMULA_REWRITE_COPIED : FORMULA_REWRITE_COPY;
    wrap.append(title, pre, copy);
    showCursorHint(wrap, e.clientX, e.clientY, { detail: true });
  });
  // Capture phase: copying must not also select the formula underneath.
  els.renderedPane?.addEventListener("click", (e) => {
    const badge = e.target.closest?.(".formula-rewrite-badge");
    if (!badge) return;
    e.stopPropagation();
    navigator.clipboard?.writeText(badge.dataset.latex ?? "").then(() => {
      badge.classList.add("copied");
      const live = cursorHintEl.querySelector(".formula-rewrite-copy");
      if (live) live.textContent = FORMULA_REWRITE_COPIED;
      setTimeout(() => badge.classList.remove("copied"), 1500);
    }, () => {});
  }, true);
  els.renderedPane?.addEventListener("mouseleave", hideCursorHint);
}

/* ---- DocLang tokenization -------------------------------------------- *
 * Tokenizes the markup with the custom DocLang tokenizer (tokenizer.js).
 * The markup is first reduced to its dense form, which reads the same under
 * the DocLang 0.9 whitespace rules: whitespace they ignore (pretty-printing,
 * the edges of a text block) is dropped, other runs become a single space,
 * and <content> and CDATA stay as written. So the token stream reflects how
 * DocLang is meant to be used.
 * ------------------------------------------------------------------- */

const TOKEN_SPAN_COLOR_COUNT = 6;

/** Split well-formed DocLang XML into a flat list of lexical pieces. */
function scanMarkupPieces(src) {
  const pieces = [];
  const n = src.length;
  let i = 0;
  while (i < n) {
    if (src[i] !== "<") {
      let j = i + 1;
      while (j < n && src[j] !== "<") j += 1;
      pieces.push({ type: "text", raw: src.slice(i, j) });
      i = j;
      continue;
    }
    let end;
    let type;
    if (src.startsWith("<![CDATA[", i)) {
      const e = src.indexOf("]]>", i);
      end = e < 0 ? n : e + 3;
      type = "cdata";
    } else if (src.startsWith("<!--", i)) {
      const e = src.indexOf("-->", i);
      end = e < 0 ? n : e + 3;
      type = "comment";
    } else if (src.startsWith("<?", i)) {
      const e = src.indexOf("?>", i);
      end = e < 0 ? n : e + 2;
      type = "pi";
    } else if (src.startsWith("<!", i)) {
      const e = src.indexOf(">", i);
      end = e < 0 ? n : e + 1;
      type = "decl";
    } else {
      const e = src.indexOf(">", i);
      end = e < 0 ? n : e + 1;
      const raw = src.slice(i, end);
      if (raw[1] === "/") {
        pieces.push({ type: "close", raw, name: raw.slice(2, -1).trim() });
      } else {
        const m = raw.match(/^<([^\s/>]+)/);
        pieces.push({ type: raw.endsWith("/>") ? "selfclose" : "open", raw, name: m ? m[1] : "" });
      }
      i = end;
      continue;
    }
    pieces.push({ type, raw: src.slice(i, end) });
    i = end;
  }
  return pieces;
}

function buildMarkupPieceTree(pieces) {
  const root = { children: [] };
  const stack = [root];
  for (const piece of pieces) {
    const top = stack[stack.length - 1];
    if (piece.type === "open") {
      const node = { piece, name: piece.name, children: [] };
      top.children.push(node);
      stack.push(node);
    } else if (piece.type === "close") {
      if (stack.length > 1) {
        top.close = piece;
        stack.pop();
      }
    } else {
      top.children.push({ piece, children: [] });
    }
  }
  return root;
}

/** Pairs the text and element pieces of `node` with the nodes of its parsed element, in source order. */
function pairMarkupPieces(node, el) {
  const isPaired = (c) => ["text", "cdata", "open", "selfclose"].includes(c.piece.type);
  const pieces = node.children.filter(isPaired);
  const nodes = [...el.childNodes].filter((n) => isTextLikeNode(n) || n.nodeType === Node.ELEMENT_NODE);
  if (pieces.length !== nodes.length) return;
  pieces.forEach((c, i) => {
    c.node = nodes[i];
    if (c.piece.type === "open" && nodes[i].nodeType === Node.ELEMENT_NODE) pairMarkupPieces(c, nodes[i]);
  });
}

/** The dense form of the piece tree: an ordered list of the `{ code }` parts to tokenize. `spaces` as in computeMarkupGlue. */
function canonicalizeMarkup(root, spaces) {
  const parts = [];
  (function emit(node) {
    for (const c of node.children) {
      if (c.piece.type === "text") {
        const code = node.name === "content" ? c.piece.raw : canonicalWhitespace(c.piece.raw, c.node && spaces.get(c.node));
        if (code) parts.push({ code });
        continue;
      }
      parts.push({ code: c.piece.raw, opens: c });
      if (c.piece.type === "open") {
        emit(c);
        parts.push({ code: `</${c.name}>`, closes: c });
      }
    }
  })(root);
  return parts;
}

/**
 * Tokenizes the document once, for the token lens (page and source view). Besides the
 * token stream, maps every element to the tokens of its markup: the k-th element tag in the
 * source is the k-th element of the parsed document, leaving out what alternatives inserted.
 */
function ensureTokenData(docState) {
  docState.tokenDataPromise ??= (async () => {
    const { stdExt } = await window.DoclangTokenizers.loadTokenizerAssets();
    const srcXml = docState.markupXml.replace(/\r\n/g, "\n");
    const tree = buildMarkupPieceTree(scanMarkupPieces(srcXml));
    // Read from the source as written: the document in `docState` may have alternatives swapped in.
    const written = new DOMParser().parseFromString(srcXml, "application/xml").documentElement;
    const rootPiece = tree.children.find((c) => c.piece.type === "open");
    if (rootPiece) pairMarkupPieces(rootPiece, written);
    const parts = canonicalizeMarkup(tree, computeMarkupGlue([written]).spaces);

    // dense = what we tokenize.
    let dense = "";
    for (const part of parts) {
      const base = dense.length;
      dense += part.code;
      if (part.opens) part.opens.denseStart = base;
      if (part.closes) part.closes.closeStart = base;
      const node = part.opens ?? part.closes;
      if (node) node.denseEnd = dense.length;
    }

    const tokens = docState.hostTokens
      ? alignHostTokens(dense, docState.hostTokens, stdExt)
      : stdExt.encode(dense).filter((t) => t.end > t.start);
    const denseToToken = new Int32Array(dense.length).fill(-1);
    tokens.forEach((t, ti) => {
      for (let d = t.start; d < t.end; d += 1) denseToToken[d] = ti;
    });

    const nodes = [];
    (function collect(node) {
      for (const c of node.children) {
        if (c.piece.type !== "open" && c.piece.type !== "selfclose") continue;
        nodes.push(c);
        collect(c);
      }
    })(tree);
    const elements = [];
    (function collect(el) {
      if (docState.altReplacements?.has(el)) return;
      if (!docState.altInactive?.has(el)) elements.push(el);
      for (const c of childElements(el)) collect(c);
    })(docState.docRoot);
    if (nodes.length !== elements.length) {
      console.warn(`Token map: ${nodes.length} tags in the source vs ${elements.length} elements`);
    }
    /** @type {Map<Element, { start: number, end: number, closeStart: number }>} token index ranges */
    const elementTokens = new Map();
    nodes.forEach((node, k) => {
      if (k >= elements.length || node.denseStart == null) return;
      const start = denseToToken[node.denseStart];
      const end = denseToToken[node.denseEnd - 1] + 1;
      const closeStart = node.closeStart != null ? denseToToken[node.closeStart] : end;
      elementTokens.set(elements[k], { start, end, closeStart });
    });

    // With the host's tokens, the source view takes each line's tokens from these, not from the tokenizer.
    return { tokenizer: stdExt, tokens, elementTokens, dense: docState.hostTokens ? dense : null };
  })();
  return docState.tokenDataPromise.then(
    (data) => {
      docState.tokenData = data;
      return data;
    },
    (err) => {
      docState.tokenDataPromise = null; // let a later call try again
      throw err;
    },
  );
}

/** How far ahead a host token is looked for: past markup the model did not write, like a page break. */
const HOST_TOKEN_LOOKAHEAD = 32;

/**
 * The host's tokens (the model's own, as generated) placed on the text the viewer tokenizes. Text the model did not
 * write (the root or page breaks a host adds around its pages) is tokenized by `fallback`; a token not found close
 * ahead (an end-of-text marker, whitespace the canonical form drops, what is generated past the shown markup) is
 * left out.
 */
function alignHostTokens(dense, hostTokens, fallback) {
  const tokens = [];
  let pos = 0;
  const fill = (to) => {
    if (to <= pos) return;
    for (const t of fallback.encode(dense.slice(pos, to))) {
      if (t.end > t.start) tokens.push({ ...t, start: t.start + pos, end: t.end + pos });
    }
    pos = to;
  };
  for (const [text, id, special] of hostTokens) {
    if (!text) continue;
    const at = dense.startsWith(text, pos) ? pos : dense.indexOf(text, pos);
    if (at < 0 || at - pos > HOST_TOKEN_LOOKAHEAD || (at > pos && !text.trim())) continue;
    fill(at);
    tokens.push({ id, start: at, end: at + text.length, special: Boolean(special) });
    pos = at + text.length;
  }
  fill(dense.length);
  return tokens;
}

/**
 * A source line's share of the document's tokens, from token `first` on, or null when the line's text does not
 * follow them (then it is tokenized on its own). A token that runs past the line's end is cut there.
 */
function lineTokensFromDocument(data, text, first) {
  const out = [];
  let i = 0;
  for (let ti = first; i < text.length && ti < data.tokens.length; ti += 1) {
    const t = data.tokens[ti];
    const piece = data.dense.slice(t.start, t.end);
    const end = text.startsWith(piece, i) ? i + piece.length : piece.startsWith(text.slice(i)) ? text.length : -1;
    if (end < 0) return null;
    out.push({ id: t.id, start: i, end, special: t.special });
    i = end;
  }
  return i === text.length ? out : null;
}

/** Token range of an element; a list item or table cell runs from its token up to the next one. */
function elementTokenSpan(data, el) {
  const own = data.elementTokens.get(el);
  if (!own || !isVirtualUnit(el)) return own ?? null;
  const { nodes, end } = virtualRange(el);
  const next = nodes.slice(end).find((n) => n.nodeType === Node.ELEMENT_NODE);
  const stop = next ? data.elementTokens.get(next)?.start : data.elementTokens.get(el.parentElement)?.closeStart;
  return { start: own.start, end: stop ?? own.end };
}

/**
 * How much of an element is revealed once `c` tokens are written: evenly over all its tokens, its head and what is
 * nested in it included, so a reveal moves on every token.
 */
function revealProgress(start, end, c) {
  if (end <= start) return c >= end ? 1 : 0;
  return Math.min(1, Math.max(0, (c - start) / (end - start)));
}

/* ---- DocLang pane: tokens in place ------------------------------------ *
 * While the token lens is on, every line of the source view shows its
 * tokens as coloured spans. Each line is tokenized on its own (DocLang tags
 * are single tokens, so boundaries match the document's stream) and pinned
 * to its place in that stream by its element's start or closing tokens,
 * which lets a replay dim what is not written yet.
 * --------------------------------------------------------------------- */

// Source-view text that is not markup: tag hints of virtual text, the "...</tag>" of a folded element, size chips.
const TOKENS_SKIPPED_MARKUP = ".markup-ghost-tag-part, .markup-fold-suffix, .xml-attr-value-chip";

/** Token index a source line starts at, when the line opens or closes an element; null otherwise. */
function markupLineTokenAnchor(line, data) {
  const closing = line.parentElement?.classList.contains("markup-fold-body");
  const block = closing ? line.parentElement.parentElement : line.parentElement;
  if (!block?.matches(".markup-el[data-element-id]:not(.markup-el-virtual-text):not(.markup-el-cue)")) return null;
  if (!closing && block.firstElementChild !== line) return null;
  const el = state.idToElement?.get(block.dataset.elementId);
  const span = el && data.elementTokens.get(el);
  if (!span) return null;
  return closing ? span.closeStart : span.start;
}

function decorateMarkupTokens() {
  const root = els.markupPane && livePaneRoot(els.markupPane).querySelector(".markup");
  const data = state?.tokenData;
  if (!root || !data || root.dataset.tokens === "on") return;
  root.dataset.tokens = "on";
  let pos = 0;
  for (const line of root.querySelectorAll(".markup-line")) {
    const body = line.querySelector(".markup-line-body");
    if (!body || line.classList.contains("markup-embedded-uri-panel")) continue;
    pos = markupLineTokenAnchor(line, data) ?? pos;
    const textNodes = [];
    const walker = document.createTreeWalker(body, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      if (!n.parentElement.closest(TOKENS_SKIPPED_MARKUP)) textNodes.push(n);
    }
    const text = textNodes.map((n) => n.nodeValue).join("");
    const tokens = (data.dense && lineTokensFromDocument(data, text, pos))
      ?? data.tokenizer.encode(text).filter((t) => t.end > t.start);
    line.dataset.tokenStart = String(pos);
    let offset = 0;
    let ti = 0;
    for (const node of textNodes) {
      const a = offset;
      const b = offset + node.nodeValue.length;
      offset = b;
      const frag = document.createDocumentFragment();
      // A token can run across text nodes (e.g. ` value` = the space before an attribute and its name).
      while (ti < tokens.length && tokens[ti].start < b) {
        const t = tokens[ti];
        const span = document.createElement("span");
        span.className = `token-span token-span-c${(pos + ti) % TOKEN_SPAN_COLOR_COUNT}${t.special ? " token-span-special" : ""}`;
        if (t.start < a) span.classList.add("token-cont-l");
        if (t.end > b) span.classList.add("token-cont-r");
        span.dataset.tokenId = String(t.id);
        span.dataset.tokenIndex = String(pos + ti);
        span.textContent = text.slice(Math.max(a, t.start), Math.min(b, t.end));
        frag.appendChild(span);
        if (t.end > b) break;
        ti += 1;
      }
      node.replaceWith(frag);
    }
    pos += tokens.length;
  }
  syncMarkupReplay();
}

function undecorateMarkupTokens() {
  const root = els.markupPane && livePaneRoot(els.markupPane).querySelector('.markup[data-tokens="on"]');
  if (root) undecorateMarkupRoot(root);
}

/** The tokens of a continuous source view are on the current page only (the lens works page by page): off the others. */
function undecorateOtherPagesTokens() {
  if (!els.markupPane) return;
  const live = livePaneRoot(els.markupPane);
  for (const root of els.markupPane.querySelectorAll('.markup[data-tokens="on"]')) {
    if (!live.contains(root)) undecorateMarkupRoot(root);
  }
}

function undecorateMarkupRoot(root) {
  delete root.dataset.tokens;
  delete root.dataset.replayAt;
  root.classList.remove("token-replay");
  for (const span of root.querySelectorAll(".token-span")) span.replaceWith(...span.childNodes);
  for (const line of root.querySelectorAll(".markup-line")) {
    line.classList.remove("token-future");
    delete line.dataset.tokenStart;
  }
  root.normalize();
}

/** Shows or hides the tokens of the source view to match the lens; called whenever the view is rebuilt. */
function syncMarkupTokens() {
  undecorateOtherPagesTokens();
  if (!tokensShown() || !state) return undecorateMarkupTokens();
  if (state.tokenData) return decorateMarkupTokens();
  const docState = state;
  ensureTokenData(docState)
    .then(() => {
      if (state !== docState || !tokensShown()) return;
      decorateMarkupTokens();
      updateTokenReplay();
    })
    .catch(() => {}); // the token bar reports it
}

/** During a replay: dims the source lines and tokens not written yet and keeps the current one in view. */
function syncMarkupReplay(range = currentTokenRange()) {
  const root = els.markupPane && livePaneRoot(els.markupPane).querySelector('.markup[data-tokens="on"]');
  if (!root) return;
  const replaying = isReplayShown(range);
  const at = replaying ? Math.floor(tokenLens.cursor) : Infinity;
  const key = `${at}${tokenLens.effects ? "+" : ""}`;
  if (root.dataset.replayAt === key) return;
  root.dataset.replayAt = key;
  // Greying out what is not written yet is a trace effect: only playing or scrubbing turns it on.
  root.classList.toggle("token-replay", replaying && tokenLens.effects);
  let current = null;
  for (const line of root.querySelectorAll(".markup-line[data-token-start]")) {
    const future = Number(line.dataset.tokenStart) >= at;
    line.classList.toggle("token-future", future);
    if (!future) current = line;
  }
  root.querySelectorAll(".token-span.is-cursor, .token-span.token-future").forEach((el) => {
    el.classList.remove("is-cursor", "token-future");
  });
  if (!replaying || !current) return;
  for (const span of current.querySelectorAll(".token-span")) {
    const i = Number(span.dataset.tokenIndex);
    if (i >= at) span.classList.add("token-future");
    else if (i === at - 1) span.classList.add("is-cursor");
  }
  current.scrollIntoView({ block: "nearest" });
}

function markupTokenPieces(span) {
  const line = span.closest(".markup-line");
  return line ? [...line.querySelectorAll(`.token-span[data-token-index="${span.dataset.tokenIndex}"]`)] : [span];
}

/** Hover text for a token in the source view: its id and full text (a token can span several pieces). */
function markupTokenHint(span) {
  const text = markupTokenPieces(span).map((s) => s.textContent).join("");
  return `id ${span.dataset.tokenId} · ${JSON.stringify(text)}`;
}

/** Outlines every piece of the hovered token, or none. */
function setHoveredMarkupToken(span) {
  els.markupPane?.querySelectorAll(".token-span.is-hover").forEach((el) => el.classList.remove("is-hover"));
  if (span) markupTokenPieces(span).forEach((el) => el.classList.add("is-hover"));
}

/* ---- Token lens: replay and page layer -------------------------------- *
 * Replays the current page's markup token by token: the element being
 * written becomes the selection, the source view dims what is not written
 * yet and, when the document has page images, the page stays veiled except
 * where the tokens written so far have described it. The page layer can
 * also shade each leaf bbox by its token density (tokens per page area).
 * --------------------------------------------------------------------- */

const TOKEN_BADGE_MIN_SCREEN_PX = { w: 70, h: 13 };
/** While tracing, the Original is revealed and the Paged Preview built up as tokens are written. */
const TOKEN_TRACE_REVEAL = true;
const TOKEN_TRACE_RENDER = true;

/**
 * The markup a document streamed in has so far (markupXml, writtenXml, open, pages, tokens, complete, malformed): a
 * `live` entry's source, or what the stream demo has played into an open file so far (its `playing`), or null.
 */
function liveSource(entry) {
  return entry?.playing ?? (entry?.kind === "live" ? entry.source : null);
}

/** A document a host streams in (or the stream demo plays in), still being written. */
function isStreamingEntry(entry) {
  const source = liveSource(entry);
  return !!source && !source.complete;
}

/**
 * Whether the tokens show: in the DocLang pane's Tokens view (the tokens feature, on), and while a document streams in
 * (`streaming.tokens`), whatever the view: it is then traced as it is written. Once it is complete, the view decides.
 */
function tokensShown() {
  return tokenLens.active || (isStreamingEntry(fileCatalog[activeFileIndex]) && isAvailable("streaming.tokens"));
}

function setTokenLensActive(active) {
  if (active && !isAvailable("tokens")) return;
  tokenLens.active = active;
  tokenLens.cursor = -Infinity;
  tokenLens.effects = false;
  highlightReplayElement(null);
  if (!active) stopTokenReplay();
  els.pagePane?.classList.toggle("token-lens", tokensShown());
  syncTokenLensControls();
  refreshPageViewLayout();
  syncMarkupTokens();
  syncEditUi(); // the DocLang pane's Visual / Tokens
}

function pageTokenRange(data) {
  let start = Infinity;
  let end = -Infinity;
  for (const el of state?.currentSegment ?? []) {
    const span = data.elementTokens.get(el);
    if (!span) continue;
    start = Math.min(start, span.start);
    end = Math.max(end, span.end);
  }
  return start < end ? { start, end } : null;
}

/** The current page's token range, or null while the tokenizer loads or the page holds no markup. */
function currentTokenRange() {
  const data = state?.tokenData;
  return tokensShown() && data ? pageTokenRange(data) : null;
}

/**
 * No trace playback for a document a host streams in (a `live` entry), while it is written and after: the trace
 * shows how it was generated as it happens, and the host offers what comes after.
 */
function tracePlaybackOff() {
  return tokenLens.live || !!liveSource(fileCatalog[activeFileIndex]);
}

/**
 * True while a replay is under way: playing, or paused somewhere inside the page. At either end the
 * page shows as usual, so a fresh page (cursor at its start) is not veiled until it plays.
 */
function isReplayShown(range) {
  return !!range && (tokenLens.playing || tokenLens.live || (tokenLens.cursor > range.start && tokenLens.cursor < range.end));
}

/** Brings every token view (page layer, highlight, controls, source view) in line with the replay cursor. */
function updateTokenReplay() {
  const range = currentTokenRange();
  if (range && tokenLens.live) tokenLens.cursor = range.end;
  if (range && !(tokenLens.cursor >= range.start && tokenLens.cursor <= range.end)) {
    tokenLens.cursor = range.start;
  }
  updateTokenLayer(range);
  syncPagedTraceRender(range);
  syncTraceUpcomingPages(range);
  syncReplaySelection(range);
  syncTokenBar(range);
  syncMarkupReplay(range);
}

/** The replay highlights the element being written in every pane, the way a selection does. */
function syncReplaySelection(range) {
  const last = Math.floor(tokenLens.cursor) - 1; // the token written last
  if (!isReplayShown(range) || last < range.start || !state.idToElement) {
    highlightReplayElement(null);
    return;
  }
  let innermost = null;
  let innermostLength = Infinity;
  for (const [id, el] of state.idToElement) {
    const span = elementTokenSpan(state.tokenData, el);
    if (!span || last < span.start || last >= span.end || span.end - span.start >= innermostLength) continue;
    innermost = id;
    innermostLength = span.end - span.start;
  }
  const id = resolveSelectionElementId(innermost);
  if (!id) return;
  if (tokenLens.playing || tokenLens.live) {
    // While playing, the traced element is only highlighted: the inspector would flicker open and closed.
    if (id !== tokenLens.currentId) highlightReplayElement(id);
    return;
  }
  // Paused: the traced element is the selection. A selected element that holds the cursor (e.g. the list around
  // the traced item) already agrees with the trace and stays.
  highlightReplayElement(null);
  const selected = selectedElementId && state.idToElement.get(selectedElementId);
  const span = selected && elementTokenSpan(state.tokenData, selected);
  if (span && last >= span.start && last < span.end) return;
  tokenLens.syncing = true;
  try {
    selectElement(id);
  } finally {
    tokenLens.syncing = false;
  }
}

/** With tokens on, selecting an element seeks the trace to the element's first token. */
function seekTraceToElement(elementId) {
  if (tracePlaybackOff()) return; // the trace follows the document being written
  const range = currentTokenRange();
  if (!range) return;
  const el = state.idToElement?.get(elementId);
  const span = el && elementTokenSpan(state.tokenData, el);
  if (!span || span.start < range.start || span.start >= range.end) return;
  tokenLens.cursor = span.start + 1;
  if (!tokenLens.playing) tokenLens.effects = false; // a selection moves the trace without its effects
  // While playing, the trace's highlight stands in for the selection, as from the start of the trace.
  if (tokenLens.playing) clearSelection();
  updateTokenReplay();
}

/**
 * Marks an element like a selection (same look, kept in view) without selecting it, so the inspector
 * and edit handles stay closed during a replay.
 */
function highlightReplayElement(id) {
  if (id === tokenLens.currentId) return;
  // An element that is also the actual selection keeps its selected look.
  const keepSelected = tokenLens.currentId === selectedElementId;
  tokenLens.currentId = id;
  document.querySelectorAll(".token-current").forEach((el) => {
    el.classList.remove("token-current");
    if (!keepSelected) el.classList.remove("selected");
  });
  if (!id) return applyBboxVisibility();
  const markupEl = findMarkupElementForSelection(id);
  const renderedEl = findRenderedElementForSelection(id);
  if (renderedEl) revealRenderedSelectionContext(renderedEl);
  const targets = [
    markupEl,
    renderedEl,
    els.renderedPane && livePaneRoot(els.renderedPane).querySelector(`.paged-el-slot[data-element-id="${id}"]`),
    ...replayPageBoxes(id),
  ];
  for (const el of targets) el?.classList.add("selected", "token-current");
  renderedEl?.scrollIntoView({ block: "nearest" });
  // While a document is being written, the skeleton after it too, in the Flowing preview (in the Paged one it is on the page).
  if (renderedEl && isStreamingEntry(fileCatalog[activeFileIndex])) livePaneRoot(els.renderedPane).querySelector(".rendered-doc > .live-waiting")?.scrollIntoView({ block: "nearest" });
  applyBboxVisibility();
}

/**
 * The Original's boxes for a traced element: its own, or else its nearest enclosing element's (a table's for a cell),
 * unless that one holds boxes in its body (a surface, for the tags around its blocks): it shows its own outline then.
 */
function replayPageBoxes(id) {
  const view = livePageView();
  const boxed = (state.pageViewOverlay?.boxes ?? []).map((b) => state.idToElement?.get(b.elementId)).filter(Boolean);
  const containers = new Set([...boxNesting(boxed)].filter(([, n]) => n.container).map(([el]) => el));
  for (let el = state.idToElement?.get(id); view && el; el = el.parentElement) {
    if (containers.has(el)) return [];
    const elId = state.elementIds?.get(el);
    const boxes = elId ? view.querySelectorAll(`.bbox[data-element-id="${elId}"]`) : [];
    if (boxes.length) return [...boxes];
  }
  return [];
}

/**
 * How boxed elements nest, for revealing them as they are written: for each, the boxed elements in its head (a table's
 * or a picture's caption, written before its body), and whether it holds boxes in its body (a surface: a container,
 * uncovered whole once they are all written, while they are uncovered as they go).
 * @returns {Map<Element, { head: Element[], container: boolean }>}
 */
function boxNesting(boxedEls) {
  const nesting = new Map(boxedEls.map((el) => [el, { head: [], container: false }]));
  for (const el of boxedEls) {
    const nodes = [...el.childNodes];
    const head = new Set(nodes.slice(0, skipElementHeadNodes(nodes, 0)));
    for (const o of boxedEls) {
      if (o === el || !el.contains(o)) continue;
      let top = o;
      while (top.parentElement !== el) top = top.parentElement;
      if (head.has(top)) nesting.get(el).head.push(o);
      else nesting.get(el).container = true;
    }
  }
  return nesting;
}

function svgEl(tag, attrs = {}) {
  const el = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
  return el;
}

// --- A document streaming in, without its tokens shown: what is written, revealed as it is written ---
//
// With the tokens shown, the token trace does it (see tokenLens.live), token by token. Without them, it goes by
// element: the Original is veiled but where the written elements are (each whole once it is closed), the pages after
// the one being written are veiled whole, and the element being written is highlighted in every pane.

/** Whether the active document streams in and its tokens are not shown: the element-based effects apply. */
function liveEffectsByElement() {
  return isStreamingEntry(fileCatalog[activeFileIndex]) && !tokensShown();
}

/** The Original's veil, with a hole where each written element is; rebuilt whenever the page view is laid out. */
function syncLiveVeil(img) {
  img.parentElement?.querySelector("svg.live-veil")?.remove();
  if (!liveEffectsByElement() || !state?.hasPageView || !img.naturalWidth) return;
  const W = img.naturalWidth;
  const H = img.naturalHeight;
  // Veiled from the start (no fade): it is rebuilt with every version of the document.
  const svg = svgEl("svg", { class: "token-layer live-veil is-replaying", viewBox: `0 0 ${W} ${H}` });
  const mask = svgEl("mask", { id: "live-veil-mask", maskUnits: "userSpaceOnUse", x: 0, y: 0, width: W, height: H });
  mask.appendChild(svgEl("rect", { x: 0, y: 0, width: W, height: H, fill: "white" }));
  // An element still open, its end not known yet, stays veiled with its outline showing; uncovered whole once closed.
  const open = liveOpenElements();
  const unit = W / (img.getBoundingClientRect().width || W); // image pixels per screen pixel
  for (const b of state.pageViewOverlay?.boxes ?? []) {
    const el = state.idToElement?.get(b.elementId);
    const q = boxPixelQuad(b, img);
    const r = boxPixelRect(b, img);
    const shape = (attrs) => (q
      ? svgEl("polygon", { ...attrs, points: wipePolygonPoints(q, 1) })
      : svgEl("rect", { ...attrs, x: r.x, y: r.y, width: r.w, height: r.h }));
    if (!q && !(r.w > 0 && r.h > 0)) continue;
    if (open.has(el)) {
      mask.appendChild(shape({ fill: "none", stroke: "black", "stroke-width": 5 * unit }));
      continue;
    }
    mask.appendChild(shape({ fill: "black" }));
  }
  // The bboxes' label badges show over the veil, as in the trace.
  const imgRect = img.getBoundingClientRect();
  if (imgRect.width && imgRect.height) {
    const sx = W / imgRect.width;
    const sy = H / imgRect.height;
    for (const badge of img.parentElement?.querySelectorAll("svg.overlay .element-badge") ?? []) {
      const r = badge.getBoundingClientRect();
      if (!r.width) continue;
      mask.appendChild(svgEl("rect", {
        x: (r.left - imgRect.left) * sx, y: (r.top - imgRect.top) * sy, width: r.width * sx, height: r.height * sy, fill: "black",
      }));
    }
  }
  const defs = svgEl("defs");
  defs.appendChild(mask);
  svg.append(defs, svgEl("rect", { class: "token-veil", x: 0, y: 0, width: W, height: H, mask: "url(#live-veil-mask)" }));
  img.parentElement.appendChild(svg); // above the bbox overlay; clicks pass through
}

/** The elements still open at the end of what is written, outermost first (the document's own root left out). */
function liveOpenElements() {
  const open = liveSource(fileCatalog[activeFileIndex])?.open ?? 0;
  const lastElement = (node) => [...node.children].reverse().find((el) => localName(el) !== "page_break") ?? null;
  const els = new Set();
  let el = state?.docRoot ? lastElement(state.docRoot) : null;
  for (let depth = 1; el && depth <= open; depth += 1, el = lastElement(el)) els.add(el);
  return els;
}

/**
 * Whether an element still being written may not have all its location yet: fewer than eight <location>s, and nothing
 * written after them. Four of eight would read as an upright box, to be turned into a quadrilateral a moment later.
 */
function liveLocationUnfinished(el) {
  const nodes = [...el.childNodes];
  const last = nodes.findLastIndex((n) => n.nodeType === Node.ELEMENT_NODE && localName(n) === "location");
  if (last < 0) return false;
  const count = nodes.filter((n) => n.nodeType === Node.ELEMENT_NODE && localName(n) === "location").length;
  return count < 8 && nodes.slice(last + 1).every(isWhitespaceOnlyText);
}

/** The element being written: the innermost one still open at the end of what is written, else the last one. */
function liveWritingElement() {
  const open = liveSource(fileCatalog[activeFileIndex])?.open ?? 0;
  const lastElement = (node) => [...node.children].reverse().find((el) => localName(el) !== "page_break") ?? null;
  let el = state?.docRoot ? lastElement(state.docRoot) : null;
  for (let depth = 1; el && depth < open; depth += 1) el = lastElement(el) ?? el;
  return el;
}

/**
 * The element-based effects, after each version of a document streaming in (and once it is complete, to end them):
 * the element being written highlighted, the pages after the one being written veiled (Original) and left empty
 * (Paged Preview).
 */
function syncLiveEffects() {
  const live = liveEffectsByElement();
  if (live || liveEffectsShown) {
    tokenLens.currentId = null; // the views are new: highlight again
    let id = null;
    if (live) {
      const el = liveWritingElement();
      for (const [elementId, candidate] of state.idToElement ?? []) if (candidate === el) id = resolveSelectionElementId(elementId);
    }
    highlightReplayElement(id);
  }
  liveEffectsShown = live;
  const current = live && state ? liveWritingPage(state) : 0;
  for (const { pageNum, wrap } of pageStream?.pages ?? []) {
    if (live || !tokenLens.live) wrap.classList.toggle("token-upcoming", live && pageNum > current);
  }
  for (const { pageNum, el } of previewPageEls()) {
    if (live || !tokenLens.live) el.classList.toggle("token-upcoming", live && pageNum > current);
  }
}
let liveEffectsShown = false;

/** Rebuilds the token layer for the current page; called whenever the page view is laid out. */
function syncTokenLayer(img) {
  img.parentElement?.querySelector("svg.token-layer")?.remove();
  tokenLayer = null;
  if (!tokensShown() || !state?.hasPageView || !img.naturalWidth) return syncTokenBar();
  const docState = state;
  const data = docState.tokenData;
  if (!data) {
    syncTokenBar();
    ensureTokenData(docState)
      .then(() => { if (state === docState) refreshPageViewLayout(); })
      .catch((err) => console.error("Failed to load/tokenize with the DocLang tokenizer", err));
    return;
  }
  const pageRange = pageTokenRange(data);
  if (!pageRange) return syncTokenBar();
  const pageTokens = pageRange.end - pageRange.start;

  const W = img.naturalWidth;
  const H = img.naturalHeight;
  const items = [];
  for (const b of state.pageViewOverlay?.boxes ?? []) {
    const el = state.idToElement?.get(b.elementId);
    const span = el && elementTokenSpan(data, el);
    if (!span || span.end <= span.start) continue;
    const r = boxPixelRect(b, img);
    if (!(r.w > 0 && r.h > 0)) continue;
    const quad = boxPixelQuad(b, img);
    if (quad) r.area = polygonArea(quad);
    items.push({ box: b, el, ...r, quad, spanStart: span.start, start: span.start, end: span.end, count: span.end - span.start });
  }
  // A box with boxes in its head (a table's caption) is uncovered once they are written; see boxNesting.
  const nesting = boxNesting(items.map((it) => it.el));
  const itemOf = new Map(items.map((it) => [it.el, it]));
  for (const it of items) {
    const n = nesting.get(it.el);
    it.container = n.container;
    for (const o of n.head) it.start = Math.max(it.start, itemOf.get(o).end);
  }
  // Heat goes on leaf boxes only: a container's tokens are mostly its children's.
  for (const it of items) {
    it.leaf = !items.some((o) => o !== it && o.area < it.area * 0.95
      && o.x + o.w / 2 >= it.x && o.x + o.w / 2 <= it.x + it.w && o.y + o.h / 2 >= it.y && o.y + o.h / 2 <= it.y + it.h);
    it.density = it.count / (it.area / (W * H));
  }
  const logs = items.filter((it) => it.leaf).map((it) => Math.log(it.density));
  const lo = Math.min(...logs);
  const hi = Math.max(...logs);

  // Already veiled when the trace shows it: a rebuilt layer (a live document's next version) does not fade in again.
  const shown = isReplayShown(currentTokenRange()) && tokenLens.effects && TOKEN_TRACE_REVEAL;
  const svg = svgEl("svg", { class: `token-layer${shown ? " is-replaying" : ""}`, viewBox: `0 0 ${W} ${H}` });
  const mask = svgEl("mask", { id: "token-veil-mask", maskUnits: "userSpaceOnUse", x: 0, y: 0, width: W, height: H });
  mask.appendChild(svgEl("rect", { x: 0, y: 0, width: W, height: H, fill: "white" }));
  const defs = svgEl("defs");
  defs.appendChild(mask);
  svg.appendChild(defs);
  svg.appendChild(svgEl("rect", { class: "token-veil", x: 0, y: 0, width: W, height: H, mask: "url(#token-veil-mask)" }));
  const heatGroup = svgEl("g", { class: "token-heat" });
  svg.appendChild(heatGroup);
  const badgeGroup = svgEl("g", { class: "token-badges" });

  const unit = W / (img.getBoundingClientRect().width || W); // image pixels per screen pixel
  const fontSize = 10 * unit;
  for (const it of [...items].sort((a, b) => b.area - a.area)) {
    // A box is uncovered from the top as it is written: a quadrilateral along its sides; a container whole, once its
    // boxes are all written, as the page is at its end: only one front moves at a time.
    it.hole = it.quad
      ? svgEl("polygon", { points: wipePolygonPoints(it.quad, 0), fill: "black" })
      : svgEl("rect", { x: it.x, y: it.y, width: it.w, height: 0, fill: "black" });
    mask.appendChild(it.hole);
    // Each shows its outline through the veil while it is written (see updateTokenLayer).
    const rim = { fill: "none", stroke: "black", "stroke-width": 5 * unit, display: "none" };
    it.rim = it.quad
      ? svgEl("polygon", { ...rim, points: wipePolygonPoints(it.quad, 1) })
      : svgEl("rect", { ...rim, x: it.x, y: it.y, width: it.w, height: it.h });
    mask.appendChild(it.rim);
    if (!it.leaf) continue;
    const t = hi > lo ? (Math.log(it.density) - lo) / (hi - lo) : 0.5;
    it.heat = it.quad
      ? svgEl("polygon", { class: "token-heat-cell", points: wipePolygonPoints(it.quad, 0) })
      : svgEl("rect", { class: "token-heat-cell", x: it.x, y: it.y, width: it.w, height: 0 });
    it.heat.style.fillOpacity = String(0.08 + 0.5 * t);
    heatGroup.appendChild(it.heat);
    if (it.w / unit >= TOKEN_BADGE_MIN_SCREEN_PX.w && it.h / unit >= TOKEN_BADGE_MIN_SCREEN_PX.h) {
      // By the top-right corner: a quadrilateral's own (its second corner), else the box's.
      const [bx, by] = it.quad ? it.quad[1] : [it.x + it.w, it.y];
      it.badge = svgEl("text", {
        class: "token-badge",
        x: bx - 3 * unit,
        y: by + 2 * unit,
        "font-size": fontSize,
        "stroke-width": 3 * unit,
      });
      const share = (100 * it.count) / pageTokens;
      it.badge.textContent = `${it.count.toLocaleString()} (${share < 1 ? share.toFixed(1) : Math.round(share)}%)`;
      badgeGroup.appendChild(it.badge);
    }
  }
  svg.appendChild(badgeGroup);
  // The bboxes' label badges are veiled until their element starts being written, then shown whole, over the veil.
  // They stay in the overlay, which handles their clicks and hints: the veil gets a hole where each one is, opened
  // once the element's first token is written (see updateTokenLayer).
  const badgeHoles = [];
  const imgRect = img.getBoundingClientRect();
  if (imgRect.width && imgRect.height) {
    const sx = W / imgRect.width;
    const sy = H / imgRect.height;
    for (const badge of img.parentElement?.querySelectorAll("svg.overlay .element-badge") ?? []) {
      const r = badge.getBoundingClientRect();
      const el = docState.idToElement?.get(badge.getAttribute("data-element-id"));
      const span = el && elementTokenSpan(data, el);
      if (!r.width) continue;
      const h = r.height * sy;
      const hole = svgEl("rect", { x: (r.left - imgRect.left) * sx, y: (r.top - imgRect.top) * sy, width: r.width * sx, height: h, fill: "black" });
      mask.appendChild(hole);
      badgeHoles.push({ hole, h, start: span ? span.start : -Infinity });
    }
  }

  // Above the bbox overlay, so the veil darkens it too; clicks pass through to the overlay.
  img.parentElement.appendChild(svg);
  tokenLayer = { svg, items, badgeHoles };
  const highlighted = tokenLens.currentId;
  tokenLens.currentId = null; // the page's bboxes are new: highlight them again
  highlightReplayElement(highlighted);
  updateTokenReplay();
}

/** Uncovers each page box top-down as it is written (see revealProgress). */
function updateTokenLayer(range) {
  const layer = tokenLayer;
  if (!layer?.svg.isConnected || !range) return;
  // Without Reveal the page keeps the overlay's own look; the replay only highlights the element being written.
  const shown = isReplayShown(range) && tokenLens.effects && TOKEN_TRACE_REVEAL;
  const c = shown ? tokenLens.cursor : range.end;
  layer.svg.classList.toggle("is-replaying", shown);
  // While a document streams in, an element still open is not written to its end yet, though its tokens so far end there.
  const open = tokenLens.live ? liveOpenElements() : null;
  for (const it of layer.items) {
    const writing = !!open?.has(it.el);
    const progress = writing ? 0 : it.container ? Number(c >= it.end) : revealProgress(it.start, it.end, c);
    if (it.quad) {
      const points = wipePolygonPoints(it.quad, progress);
      it.hole.setAttribute("points", points);
      it.heat?.setAttribute("points", points);
    } else {
      const h = String(it.h * progress);
      it.hole.setAttribute("height", h);
      it.heat?.setAttribute("height", h);
    }
    it.badge?.classList.toggle("is-shown", progress >= 1);
    it.rim?.setAttribute("display", shown && (writing || (c > it.spanStart && c < it.end)) ? "inline" : "none");
  }
  for (const { hole, h, start } of layer.badgeHoles ?? []) hole.setAttribute("height", String(c > start ? h : 0));
}

/**
 * While a trace shows its effects, the pages after the one being written (in a continuous view) are not written yet
 * either: the Original veils them whole, as what is not scanned yet of the page, and the Paged Preview leaves them
 * empty, as what is not written yet. The pages before are done, and show as they are.
 */
function syncTraceUpcomingPages(range) {
  const tracing = isReplayShown(range) && tokenLens.effects;
  const veil = tracing && TOKEN_TRACE_REVEAL;
  const empty = tracing && TOKEN_TRACE_RENDER;
  // A live document's upcoming pages follow the page being written, wherever the user is looking.
  const current = tokenLens.live && state ? liveWritingPage(state) : state?.currentPage ?? 0;
  for (const { pageNum, wrap } of pageStream?.pages ?? []) wrap.classList.toggle("token-upcoming", veil && pageNum > current);
  for (const { pageNum, el } of previewPageEls()) el.classList.toggle("token-upcoming", empty && pageNum > current);
}

/** Where the Paged Preview's slots are in the token stream, built once for each rendering of the page. */
let pagedTraceRender = null;

function pagedTraceItems(canvas) {
  if (pagedTraceRender?.canvas === canvas) return pagedTraceRender.items;
  const data = state.tokenData;
  const items = [];
  for (const slot of canvas.querySelectorAll(".paged-el-slot[data-element-id]")) {
    const el = state.idToElement?.get(slot.getAttribute("data-element-id"));
    const span = el && elementTokenSpan(data, el);
    if (!span) continue;
    const start = span.start;
    const end = Math.max(start + 1, span.closeStart ?? span.end);
    const texts = [];
    let total = 0;
    const walker = document.createTreeWalker(slot, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const node = walker.currentNode;
      if (!node.nodeValue.trim() || node.parentElement.closest(".katex-mathml, .formula-rewrite-badge, .picture-chip")) continue;
      texts.push(node);
      total += node.length;
    }
    items.push({ slot, el, start, end, texts, total, wipe: !total || !!slot.querySelector("img"), shown: null });
  }
  pagedTraceRender = { canvas, items };
  return items;
}

/** A range over what is not written yet of a slot's text, when `written` of its characters are. */
function unwrittenTextRange(item, written) {
  let left = written;
  for (const node of item.texts) {
    if (left < node.length) {
      const range = new Range();
      range.setStart(node, left);
      const last = item.texts[item.texts.length - 1];
      range.setEnd(last, last.length);
      return range;
    }
    left -= node.length;
  }
  return null;
}

/** While tracing, the Paged Preview is built up in reading order: each slot appears as its tokens are written. */
function syncPagedTraceRender(range) {
  const canvas = els.renderedPane && livePaneRoot(els.renderedPane).querySelector(".paged-canvas");
  const active = !!canvas && isReplayShown(range) && tokenLens.effects && TOKEN_TRACE_RENDER;
  const wasActive = canvas?.classList.contains("token-rendering");
  if (!active) {
    if (!wasActive) return;
    canvas.classList.remove("token-rendering");
    for (const item of pagedTraceItems(canvas)) {
      item.slot.classList.remove("token-unwritten");
      item.slot.style.clipPath = "";
      item.shown = null;
    }
    CSS.highlights?.delete("token-unwritten");
    return;
  }
  canvas.classList.add("token-rendering");
  const ranges = [];
  for (const item of pagedTraceItems(canvas)) {
    const progress = revealProgress(item.start, item.end, tokenLens.cursor);
    if (progress !== item.shown) {
      item.slot.classList.toggle("token-unwritten", progress <= 0);
      item.slot.style.clipPath = item.wipe && progress > 0 && progress < 1 ? `inset(0 0 ${(1 - progress) * 100}% 0)` : "";
      item.shown = progress;
    }
    if (!item.wipe && progress > 0 && progress < 1) {
      const unwritten = unwrittenTextRange(item, Math.floor(progress * item.total));
      if (unwritten) ranges.push(unwritten);
    }
  }
  if (typeof Highlight !== "undefined") CSS.highlights.set("token-unwritten", new Highlight(...ranges));
}

function syncTokenBar(range = currentTokenRange()) {
  const bar = els.tokenBar;
  if (!bar || bar.hidden) return;
  const data = state?.tokenData;
  // A document a host streams in has no trace playback: no controls (see tracePlaybackOff()).
  const live = tracePlaybackOff();
  if (els.tokenNav) els.tokenNav.hidden = live;
  if (els.tokenStartBtn) els.tokenStartBtn.disabled = live || !range || (tokenLens.cursor <= range.start && !tokenLens.playing);
  if (els.tokenPrevBtn) els.tokenPrevBtn.disabled = live || !range || tokenLens.cursor <= range.start;
  if (els.tokenNextBtn) els.tokenNextBtn.disabled = live || !range || tokenLens.cursor >= range.end;
  if (els.tokenPlayBtn) {
    els.tokenPlayBtn.disabled = live || !range;
    const icon = tokenLens.playing ? "pause" : "play";
    if (els.tokenPlayBtn.dataset.icon !== icon) {
      els.tokenPlayBtn.dataset.icon = icon;
      els.tokenPlayBtn.innerHTML = tokenLens.playing ? TOKEN_PAUSE_ICON : TOKEN_PLAY_ICON;
    }
    const hint = live
      ? "Tracing follows the document as it is generated"
      : tokenLens.playing
        ? "Pause the trace"
        : "Trace DocLang, token by token";
    els.tokenPlayBtn.dataset.hint = hint; // shown at once by the quick hints
    els.tokenPlayBtn.setAttribute("aria-label", hint);
  }
  if (els.tokenScrub) {
    els.tokenScrub.disabled = live || !range;
    if (range) {
      els.tokenScrub.min = String(range.start);
      els.tokenScrub.max = String(range.end);
      els.tokenScrub.value = String(Math.floor(tokenLens.cursor));
    }
  }
  if (els.tokenCounter) {
    // The replay position shows only while a replay is under way.
    const written = isReplayShown(range) ? `<strong>${(Math.floor(tokenLens.cursor) - range.start).toLocaleString()}</strong> / ` : "";
    els.tokenCounter.innerHTML = !data
      ? "Loading tokenizer&hellip;"
      : !range
        ? `${data.tokens.length.toLocaleString()} tokens in document`
        : `${written}${(range.end - range.start).toLocaleString()} tokens on page · ${data.tokens.length.toLocaleString()} in document`;
  }
}

const TOKEN_PLAY_ICON = '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M5 3.5v9l7-4.5z" fill="currentColor"/></svg>';
const TOKEN_PAUSE_ICON = '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M4.5 3.5h2.5v9H4.5zM9 3.5h2.5v9H9z" fill="currentColor"/></svg>';

/** Steps the replay by single tokens; stepping back from the full page starts a replay at its last token. */
function stepTokenReplay(delta) {
  if (tracePlaybackOff()) return;
  const range = currentTokenRange();
  if (!range) return;
  if (tokenLens.playing) stopTokenReplay();
  tokenLens.cursor = Math.min(range.end, Math.max(range.start, Math.floor(tokenLens.cursor) + delta));
  updateTokenReplay();
}

function startTokenReplay() {
  if (tracePlaybackOff()) return;
  const range = currentTokenRange();
  if (!range) return;
  if (tokenLens.cursor >= range.end) tokenLens.cursor = range.start;
  clearSelection(); // the replay's highlight takes the selection's place
  tokenLens.effects = true;
  tokenLens.playing = true;
  tokenLens.lastTs = 0;
  cancelAnimationFrame(tokenLens.frame);
  tokenLens.frame = requestAnimationFrame(tokenReplayTick);
  updateTokenReplay();
}

function stopTokenReplay() {
  tokenLens.playing = false;
  tokenLens.effects = false; // the trace's greying and darkening show only while playing or scrubbing
  cancelAnimationFrame(tokenLens.frame);
  updateTokenReplay();
}

function toggleTokenReplay() {
  if (tokenLens.playing) stopTokenReplay();
  else startTokenReplay();
}



function tokenReplayTick(ts) {
  if (!tokenLens.playing) return;
  const dt = tokenLens.lastTs ? Math.min(0.1, (ts - tokenLens.lastTs) / 1000) : 0;
  tokenLens.lastTs = ts;
  tokenLens.frame = requestAnimationFrame(tokenReplayTick);
  const range = currentTokenRange();
  if (!range) return;
  tokenLens.cursor = Math.min(range.end, tokenLens.cursor + dt * tokenLens.speed);
  updateTokenReplay();
  if (tokenLens.cursor < range.end) return;
  if (state.currentPage < state.pageCount) {
    tokenLens.cursor = -1; // updateTokenReplay starts the next page from its first token
    goToPage(state.currentPage + 1);
  } else {
    stopTokenReplay();
  }
}

function initTokenLens() {
  els.pagePane?.classList.toggle("token-lens", tokenLens.active);
  els.tokenPlayBtn?.addEventListener("click", toggleTokenReplay);
  els.tokenStartBtn?.addEventListener("click", () => {
    const range = currentTokenRange();
    if (!range || tracePlaybackOff()) return;
    if (tokenLens.playing) stopTokenReplay();
    tokenLens.cursor = range.start;
    updateTokenReplay();
  });
  els.tokenPrevBtn?.addEventListener("click", () => stepTokenReplay(-1));
  els.tokenNextBtn?.addEventListener("click", () => stepTokenReplay(1));
  els.tokenScrub?.addEventListener("input", () => {
    if (tracePlaybackOff()) return;
    if (tokenLens.playing) stopTokenReplay();
    tokenLens.cursor = Number(els.tokenScrub.value);
    tokenLens.effects = true;
    updateTokenReplay();
  });
  els.tokenScrub?.addEventListener("change", () => {
    if (tracePlaybackOff()) return;
    tokenLens.effects = false; // released: paused, like after a pause
    updateTokenReplay();
  });
  loadTokenPrefs();
  // Clicking a token in the source seeks the trace to it (that token written last); a playing trace plays on.
  els.markupPane?.addEventListener("click", (e) => {
    const span = e.target.closest?.(".token-span");
    const range = span && currentTokenRange();
    if (!range || tracePlaybackOff()) return;
    tokenLens.cursor = Math.min(range.end, Number(span.dataset.tokenIndex) + 1);
    if (!tokenLens.playing) tokenLens.effects = false; // a click moves the trace without its effects
    updateTokenReplay();
  });
  els.tokenSpeed?.addEventListener("change", () => {
    tokenLens.speed = Number(els.tokenSpeed.value) || 100; // tokens per second
    syncTokenSpeedButton();
    persistTokenPrefs();
  });
  initTokenSpeedMenu();
  document.addEventListener("keydown", (e) => {
    if (!tokenLens.active || !state || !hotkeysEnabled) return;
    if (isTypingTarget(document.activeElement) || hasShortcutModifier(e)) return;
    switch (e.key) {
      case ",": stepTokenReplay(-1); break;
      case ".": stepTokenReplay(1); break;
      case " ":
        // A focused control handles Space itself.
        if (document.activeElement?.closest?.("button, select, input, a")) return;
        toggleTokenReplay();
        break;
      default:
        return;
    }
    e.preventDefault();
  });
}

/** Restores the heatmap, counts, reveal and speed choices. */
function loadTokenPrefs() {
  let prefs = {};
  try {
    prefs = JSON.parse(localStorage.getItem(TOKEN_PREFS_STORAGE_KEY) ?? "{}") ?? {};
  } catch {
    /* ignore invalid stored token prefs */
  }
  if (els.tokenSpeed && !els.tokenSpeed.options.length) fillTraceSpeeds(els.tokenSpeed);
  const speed = String(prefs.speed);
  if (els.tokenSpeed && [...els.tokenSpeed.options].some((o) => o.value === speed)) els.tokenSpeed.value = speed;
  tokenLens.speed = Number(els.tokenSpeed?.value) || 100;
  syncTokenSpeedButton();
}

function syncTokenSpeedButton() {
  syncPickMenu(els.tokenSpeed, els.tokenSpeedBtn, els.tokenSpeedMenu);
  streamDemoBar?.controls.syncSpeed();
}


/** Fills a <select> with the trace speeds, the default one chosen. */
function fillTraceSpeeds(select) {
  for (const speed of TRACE_SPEEDS) select.add(new Option(`${speed} tok/s`, String(speed), speed === 100, speed === 100));
}

/** Shows a pick menu's choice on its button and in its list. */
function syncPickMenu(select, button, menu) {
  const option = select?.selectedOptions[0];
  if (button && option) button.textContent = option.textContent;
  for (const item of menu?.children ?? []) item.setAttribute("aria-selected", String(item.dataset.value === select?.value));
}

/** The menu of trace speeds: it opens above its button, all of it in view, and picks into the hidden <select>. */
function initTokenSpeedMenu() {
  initPickMenu(els.tokenSpeed, els.tokenSpeedBtn, els.tokenSpeedMenu);
}

/**
 * A pick menu (the trace speed's, say): a button showing the choice of a hidden <select>, with a list that opens above
 * it, all of it in view (a <select> at the bottom of the window opens on its choice, the ones after it out of view).
 */
function initPickMenu(select, button, menu) {
  if (!select || !button || !menu) return;
  for (const option of select.options) {
    const item = document.createElement("li");
    item.className = "token-speed-option";
    item.setAttribute("role", "option");
    item.dataset.value = option.value;
    item.textContent = option.textContent;
    menu.appendChild(item);
  }
  const items = () => [...menu.children];
  const setOpen = (open) => {
    menu.hidden = !open;
    button.setAttribute("aria-expanded", String(open));
    if (open) {
      for (const item of items()) item.classList.toggle("is-active", item.dataset.value === select.value);
    }
  };
  const pick = (value) => {
    setOpen(false);
    button.focus();
    if (value === select.value) return;
    select.value = value;
    select.dispatchEvent(new Event("change"));
  };
  const move = (step) => {
    const list = items();
    const at = list.findIndex((item) => item.classList.contains("is-active"));
    const next = list[Math.min(list.length - 1, Math.max(0, at + step))];
    for (const item of list) item.classList.toggle("is-active", item === next);
  };
  button.addEventListener("click", () => setOpen(menu.hidden));
  menu.addEventListener("click", (e) => {
    const item = e.target.closest(".token-speed-option");
    if (item) pick(item.dataset.value);
  });
  button.addEventListener("keydown", (e) => {
    if (menu.hidden) {
      if (e.key === "ArrowUp" || e.key === "ArrowDown") {
        e.preventDefault();
        setOpen(true);
      }
      return;
    }
    if (e.key === "ArrowUp" || e.key === "ArrowDown") move(e.key === "ArrowUp" ? -1 : 1);
    else if (e.key === "Enter" || e.key === " ") pick(menu.querySelector(".is-active")?.dataset.value ?? select.value);
    else if (e.key === "Escape") setOpen(false);
    else return;
    e.preventDefault();
    e.stopPropagation();
  });
  document.addEventListener("pointerdown", (e) => {
    if (!menu.hidden && !menu.parentElement.contains(e.target)) setOpen(false);
  });
  syncPickMenu(select, button, menu);
}

function persistTokenPrefs() {
  try {
    localStorage.setItem(TOKEN_PREFS_STORAGE_KEY, JSON.stringify({ speed: tokenLens.speed }));
  } catch {
    /* ignore quota / private mode */
  }
}

function initBboxHints() {
  if (!els.pagePane) return;

  els.pagePane.addEventListener("mousemove", (e) => {
    if (pagePanDrag?.moved || els.pagePane.classList.contains("is-panning")) {
      hideCursorHint();
      return;
    }
    if (e.target.closest(".bbox-handle[data-hint]")) return; // shown by the quick hints
    const navBtn = e.target.closest(".fragment-nav-btn:not(.fragment-nav-btn-disabled)");
    if (navBtn) {
      const hint = navBtn.getAttribute("data-nav") === "prev"
        ? FRAGMENT_NAV_HINT_PREV
        : FRAGMENT_NAV_HINT_NEXT;
      showCursorHint(hint, e.clientX, e.clientY);
      return;
    }
    const badge = e.target.closest(".element-badge[data-element-id]");
    if (!badge || !state?.idToElement) {
      hideCursorHint();
      return;
    }
    const elementId = badge.getAttribute("data-element-id");
    const xmlEl = state.idToElement.get(elementId);
    if (!xmlEl) {
      hideCursorHint();
      return;
    }
    showCursorHintHtml(elementHeadTooltipHtml(xmlEl, state.defaultResolution), e.clientX, e.clientY);
  });
  els.pagePane.addEventListener("mouseleave", hideCursorHint);
}

function initDragDrop() {
  document.body.addEventListener("dragenter", (e) => {
    if (!hasArchiveTransfer(e.dataTransfer)) return;
    e.preventDefault();
    document.body.classList.add("drag-over");
  });

  document.body.addEventListener("dragover", (e) => {
    if (!hasArchiveTransfer(e.dataTransfer)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "copy";
  });

  document.body.addEventListener("dragleave", (e) => {
    if (!hasArchiveTransfer(e.dataTransfer)) return;
    if (e.relatedTarget && document.body.contains(e.relatedTarget)) return;
    document.body.classList.remove("drag-over");
  });

  document.body.addEventListener("drop", async (e) => {
    if (!hasArchiveTransfer(e.dataTransfer)) return;
    e.preventDefault();
    document.body.classList.remove("drag-over");
    await loadFromDrop(e.dataTransfer);
  });
}

function hasArchiveTransfer(dataTransfer) {
  return [...dataTransfer.types].includes("Files");
}

function isArchiveFile(file) {
  return /\.dclx$/i.test(file.name) || /\.zip$/i.test(file.name);
}

function isMarkupFile(file) {
  return /\.(?:dclg(?:\.xml)?|xml)$/i.test(file.name);
}

async function loadFromDrop(dataTransfer) {
  const files = [...dataTransfer.files];
  await attachDroppedHandles(dataTransfer, files);
  if (files.some((f) => f.name === "document.xml")) {
    await appendFolderArchive(files);
    return;
  }
  const supported = files.filter((f) => isArchiveFile(f) || isMarkupFile(f));
  const forHost = files.filter((f) => !supported.includes(f) && isHostFile(f));
  if (forHost.length) await handOffToHost(forHost);
  if (supported.length) await addFilesToCatalog(supported, { replace: false });
}

/** Chromium exposes a handle per dropped file, which lets us notice later edits. */
async function attachDroppedHandles(dataTransfer, files) {
  const items = [...dataTransfer.items].filter((item) => item.kind === "file");
  if (!items.length || !items[0].getAsFileSystemHandle) return;
  // Handles must be requested synchronously within the drop event.
  const pending = items.map((item) => item.getAsFileSystemHandle().catch(() => null));
  const handles = await Promise.all(pending);
  handles.forEach((handle, i) => {
    if (handle?.kind === "file" && files[i]?.name === handle.name) fileHandles.set(files[i], handle);
  });
}

/**
 * Alternative representations: a host element may carry
 * `<custom><docling__alt_repr><docling__alt_opt>…</docling__alt_opt>…</docling__alt_repr></custom>`,
 * where each option holds replacement elements (as CDATA or as child elements).
 * `choices` maps an alt_repr index (document order) to the chosen option index. A chosen
 * option replaces its host in the document: the host is moved into an inert `<custom>`
 * wrapper (skipped by rendering) and the option's elements follow it as siblings, up to a
 * comment that marks where they end. The source view hides that bookkeeping and shows the
 * document as it was written; saving puts it back the way it was written, with what was
 * edited between the wrapper and the end mark as the option (see withoutAlternativesApplied).
 * @returns {{ options: Map<Element, { host: number, opt: number, active: boolean }>, inactive: Map<Element, { host: number, opt: number, replacement: Element[], end: Comment, original: string, asText: boolean, cdata: boolean }>, replacements: Set<Element> }}
 */
function applyAlternatives(doc, choices) {
  const options = new Map();
  const inactive = new Map();
  const replacements = new Set();
  const reprs = [...doc.getElementsByTagName("*")].filter((el) => localName(el) === "docling__alt_repr");
  reprs.forEach((repr, hostIdx) => {
    const opts = childElements(repr).filter((el) => localName(el) === "docling__alt_opt");
    const chosen = choices?.get(hostIdx);
    opts.forEach((opt, optIdx) => options.set(opt, { host: hostIdx, opt: optIdx, active: chosen === optIdx }));

    const host = repr.parentElement?.parentElement;
    if (chosen === undefined || !opts[chosen] || !host?.parentNode) return;
    const replacement = parseAlternativeElements(doc, opts[chosen]);
    if (!replacement.length) return;
    const wrapper = doc.createElementNS(host.namespaceURI, "custom");
    host.parentNode.insertBefore(wrapper, host);
    wrapper.appendChild(host);
    let anchor = wrapper;
    for (const el of replacement) {
      anchor.parentNode.insertBefore(el, anchor.nextSibling);
      anchor = el;
      replacements.add(el);
    }
    const end = doc.createComment(" end of the chosen alternative ");
    anchor.parentNode.insertBefore(end, anchor.nextSibling);
    const option = opts[chosen];
    inactive.set(wrapper, {
      host: hostIdx,
      opt: chosen,
      replacement,
      end,
      original: replacement.map(alternativeElementSource).join("\n"),
      asText: !childElements(option).length,
      cdata: [...option.childNodes].some((n) => n.nodeType === Node.CDATA_SECTION_NODE),
    });
  });
  return { options, inactive, replacements };
}

/** An element as source text, without the namespace it shares with the document. */
function alternativeElementSource(el) {
  const ns = el.ownerDocument.documentElement.namespaceURI;
  const xml = new XMLSerializer().serializeToString(el);
  return ns ? xml.replace(` xmlns="${ns}"`, "") : xml;
}

function nodePath(node) {
  const path = [];
  for (let n = node; n.parentNode; n = n.parentNode) path.unshift([...n.parentNode.childNodes].indexOf(n));
  return path;
}

function nodeAtPath(root, path) {
  let n = root;
  for (const i of path) n = n?.childNodes[i];
  return n ?? null;
}

/**
 * The document as written, from one with alternatives swapped in: each host goes back in place, and what is between
 * its wrapper and the end mark (the chosen option, with any edits made to it, also elements added or removed there)
 * goes back into its <docling__alt_opt>, in the form it had (text, CDATA or elements). An option left as it was keeps
 * its text exactly.
 */
function withoutAlternativesApplied(doc) {
  const copy = doc.cloneNode(true);
  const swaps = [...state.altInactive].map(([wrapper, alt]) => ({
    wrapper: nodeAtPath(copy, nodePath(wrapper)),
    end: nodeAtPath(copy, nodePath(alt.end)),
    alt,
  }));
  for (const { wrapper, end, alt } of swaps) {
    if (!wrapper?.parentNode || !end) continue;
    const run = [];
    for (let n = wrapper.nextSibling; n && n !== end; n = n.nextSibling) run.push(n);
    const elements = run.filter((n) => n.nodeType === Node.ELEMENT_NODE);
    const host = childElements(wrapper)[0] ?? null;
    const current = elements.map(alternativeElementSource).join("\n");
    if (host && current !== alt.original) writeAlternativeOption(host, alt, elements, current);
    for (const n of run) n.remove();
    end.remove();
    if (host) wrapper.parentNode.insertBefore(host, wrapper);
    wrapper.remove();
  }
  return copy;
}

function writeAlternativeOption(host, alt, elements, source) {
  const repr = [...host.getElementsByTagName("*")]
    .find((el) => localName(el) === "docling__alt_repr" && el.parentElement?.parentElement === host);
  const opt = repr ? childElements(repr).filter((el) => localName(el) === "docling__alt_opt")[alt.opt] : null;
  if (!opt) return;
  const doc = opt.ownerDocument;
  if (!alt.asText) {
    opt.replaceChildren(...elements.flatMap((el) => [doc.createTextNode("\n"), el]), doc.createTextNode("\n"));
  } else if (!alt.cdata) {
    opt.replaceChildren(doc.createTextNode(source));
  } else {
    // A CDATA section cannot hold "]]>": split it across two sections.
    const pieces = source.split("]]>");
    opt.replaceChildren(...pieces.map((piece, i) =>
      doc.createCDATASection(`${i ? ">" : ""}${piece}${i < pieces.length - 1 ? "]]" : ""}`)));
  }
}

function parseAlternativeElements(doc, opt) {
  const kids = childElements(opt);
  if (kids.length) return kids.map((k) => doc.importNode(k, true));
  const text = opt.textContent?.trim();
  if (!text) return [];
  const ns = doc.documentElement.namespaceURI;
  const frag = new DOMParser().parseFromString(`<r${ns ? ` xmlns="${ns}"` : ""}>${text}</r>`, "application/xml");
  if (frag.querySelector("parsererror")) return [];
  return childElements(frag.documentElement).map((k) => doc.importNode(k, true));
}

/**
 * Make `optIdx` of alternative set `hostIdx` effective. Choosing the option that is already
 * effective, or passing `optIdx` null, restores the original host.
 */
async function chooseAlternative(hostIdx, optIdx) {
  const entry = fileCatalog[activeFileIndex];
  if (!entry) return;
  const choices = entry.altChoices ?? new Map();
  if (optIdx === null || choices.get(hostIdx) === optIdx) choices.delete(hostIdx);
  else choices.set(hostIdx, optIdx);
  entry.altChoices = choices.size ? choices : null;
  const scroll = els.markupPane?.scrollTop ?? 0;
  await switchToFile(activeFileIndex);
  if (els.markupPane) els.markupPane.scrollTop = scroll;
}

function buildDocumentState(markupXml, pageImages, label, assetUrls, { markupOnly, altChoices = null }) {
  const doc = new DOMParser().parseFromString(markupXml, "application/xml");
  const parseError = doc.querySelector("parsererror");
  if (parseError) {
    alert(`Invalid XML in ${label}`);
    return null;
  }
  const root = doc.documentElement;
  if (localName(root) !== "doclang") {
    alert(`${label}: root element must be <doclang>`);
    return null;
  }

  const alt = applyAlternatives(doc, altChoices);

  const head = childElements(root).find((el) => localName(el) === "head") ?? null;
  const defaultResolution = readDefaultResolution(head);
  const segments = markupOnly
    ? [childElements(root).filter((el) => localName(el) !== "head")]
    : splitIntoSegments(root);
  // The markup defines the pages (spec, Annex B); an image beyond them is not shown, but reported by archiveIssues().
  const pageCount = markupOnly ? 1 : segments.length;
  const hasPageView = !markupOnly && [...pageImages.keys()].some((page) => page <= pageCount);
  const readingOrder = computeReadingOrder(root);
  const elementPageByEl = buildElementPageMap(segments);

  return {
    markupXml,
    altOptions: alt.options,
    altInactive: alt.inactive,
    altReplacements: alt.replacements,
    pageImages,
    assetUrls,
    trackMedia: buildTrackMedia(root, assetUrls),
    currentPage: 1,
    pageCount,
    segments,
    defaultResolution,
    hasPageView,
    markupOnly,
    docRoot: root,
    threadPagesById: buildThreadPagesById(root, elementPageByEl),
    elementPageByEl,
    threadNavByElement: buildThreadNavByElement(root),
    pendingSelectElement: null,
    readingOrder,
    readingOrderIndexByElement: new Map(readingOrder.map((el, i) => [el, i])),
    pageViewOverlay: null,
    tokenData: null,
    tokenDataPromise: null,
  };
}

/**
 * Enumerate <track> elements in document order and map each to its whole-track
 * media, following PR doclang#175: media lives at video/{N}.{ext} / audio/{N}.{ext}
 * where N is the 1-based position of the <track> in the document.
 * @returns {Map<Element, { videoUrl: string | null, audioUrl: string | null, vttUrl: string | null }>}
 */
function buildTrackMedia(root, assetUrls) {
  const media = new Map();
  let ordinal = 0;
  walkElements(childElements(root), (el) => {
    if (localName(el) !== "track") return;
    ordinal += 1;
    const videoUrl = findTrackAsset(assetUrls, "video", ordinal, TRACK_VIDEO_EXTS);
    // Captions overlay a video surface only; skip the blob for audio-only tracks.
    const vtt = videoUrl ? trackCuesToWebVTT(parseTrackCues(el)) : null;
    media.set(el, {
      videoUrl,
      audioUrl: findTrackAsset(assetUrls, "audio", ordinal, TRACK_AUDIO_EXTS),
      vttUrl: vtt ? URL.createObjectURL(new Blob([vtt], { type: "text/vtt" })) : null,
    });
  });
  return media;
}

/** @returns {string | null} */
function findTrackAsset(assetUrls, dir, ordinal, preferredExts) {
  for (const ext of preferredExts) {
    const url = assetUrls.get(`${dir}/${ordinal}.${ext}`);
    if (url) return url;
  }
  const prefix = `${dir}/${ordinal}.`;
  for (const [key, url] of assetUrls) {
    if (key.startsWith(prefix)) return url;
  }
  return null;
}

function activateDocument(docState, entry) {
  state = docState;
  resetPageLayoutCache();
  closeAllSettings();

  pageZoomPercent = entry.pageZoom ?? PAGE_ZOOM_DEFAULT;
  if (els.pageZoom) {
    els.pageZoom.value = String(pageZoomPercent);
    els.pageZoom.setAttribute("aria-valuenow", String(pageZoomPercent));
  }
  updatePageZoomResetButton();
  syncPageZoomRange();
  // A live document's next version keeps its continuous stream: the same pages, their images already shown. It is
  // not rebuilt (renderPageStream refreshes its overlays), so nothing is redrawn blank while the document grows.
  const keepStream = !!liveSource(entry) && pageStream?.entry === entry && pageStream.live && pageStream.port.isConnected;
  // The same file opened again (after a visual edit, say): a continuous stream is built anew but keeps its place.
  streamRestore = !keepStream && pageStream?.entry === entry
    ? { scrollTop: pageStream.port.scrollTop, scrollLeft: pageStream.port.scrollLeft, fallbackAspect: pageStream.fallbackAspect }
    : null;
  if (!keepStream) {
    const port = pageViewScrollPane();
    if (port) {
      port.scrollLeft = 0;
      port.scrollTop = 0;
    }
    pageStream = null; // another document state: a continuous stream is built anew, at its current page
  }

  stopEditing({ render: false });
  // A live document still being written traces itself (see tokenLens), from the start of its rendering, while the
  // Tokens switch is on (see tokensShown()). Its next version keeps the effects on throughout: switched off and on
  // again, the veils' fades would start and flash.
  const live = isStreamingEntry(entry) && tokensShown();
  els.pagePane?.classList.toggle("token-lens", tokensShown());
  if (live) {
    tokenLens.playing = false;
    cancelAnimationFrame(tokenLens.frame);
  } else {
    stopTokenReplay();
  }
  tokenLens.cursor = -Infinity;
  tokenLens.live = live;
  tokenLens.effects = live;
  setDocLabel(entry.label);
  setDocumentOpen(true, { markupOnly: state.markupOnly });
  setPageViewVisible(state.hasPageView);
  syncReadingLayoutButtons();
  renderPage(state.currentPage);
  syncLiveStreamRoom();
  if (tokenLens.live) updateTokenReplay();
  else syncLiveEffects();
  streamRestore = null;
  if (pageStream) Object.assign(pageStream, { entry, live: !!liveSource(entry) });
  updateFileView();
  syncValidationForActiveDocument();
  syncEditUi();
  resumeRawView();
}

function setDocLabel(label) {
  if (!els.docLabel) return;
  if (label) {
    els.docLabel.textContent = label;
    els.docLabel.hidden = false;
  } else {
    els.docLabel.textContent = "";
    els.docLabel.hidden = true;
  }
}

// --- Editing: raw source -> Apply (re-parse, refresh views) -> Save (write file) ---

/** @type {HTMLTextAreaElement | null} */
let markupEditor = null;
const LIVE_EDIT_DELAY_MS = 150;
const LIVE_VALIDATION_DELAY_MS = 500;
const DRAFT_PROBLEM_DELAY_MS = 1000;
const RAW_UNDO_GROUP_MS = 1000;
const EDITOR_CARET_SYNC_MS = 120;
const EDITOR_FLASH_MS = 1000;
let liveEditTimer = null;
let liveEditRun = null;
let liveValidationTimer;
let draftProblemTimer;
let editorCaretTimer;
let editorFlashTimer;
/** Until when what is typed in the source editor belongs to the undo step already open. */
let rawUndoGroupUntil = 0;

function editableEntry() {
  if (!editingOn) return null; // every editing control goes through here
  const entry = fileCatalog[activeFileIndex];
  return entry && state && !entry.playing && (entry.kind === "markup" || entry.kind === "archive") ? entry : null;
}

function setEditError(message) {
  if (!els.editError) return;
  els.editError.textContent = message ?? "";
  els.editError.hidden = !message;
}

document.addEventListener("keydown", (e) => {
  if (e.key !== "e" || e.defaultPrevented || e.repeat || !hotkeysEnabled) return;
  if (isTypingTarget(document.activeElement) || hasShortcutModifier(e)) return;
  if (!state) return;
  e.preventDefault();
  if (markupEditor) focusEditor();
  else els.viewRawBtn?.click(); // as the Raw button: the tokens go with the formatted view
});

function syncEditUi() {
  const entry = editableEntry();
  const editing = !!markupEditor;
  // Raw is there for any document: the source to edit when it can be edited, to read when it cannot.
  if (els.markupViewToggle) els.markupViewToggle.hidden = !state;
  els.viewVisualBtn?.setAttribute("aria-pressed", String(!editing && !tokenLens.active));
  els.viewTokensBtn?.setAttribute("aria-pressed", String(!editing && tokenLens.active));
  els.viewRawBtn?.setAttribute("aria-pressed", String(editing));
  // Tokens that cannot be switched off (`always`): no Visual without them.
  if (els.viewVisualBtn) els.viewVisualBtn.hidden = isAvailable("tokens") && !isSwitchable("tokens") && startsOn("tokens");
  if (els.viewVisualBtn) els.viewVisualBtn.title = entry ? "Edit visually" : "Show the formatted DocLang";
  if (els.viewRawBtn) els.viewRawBtn.title = entry ? "Edit the raw DocLang source (E)" : "Show the raw DocLang source (E)";
  if (els.viewTokensBtn) {
    els.viewTokensBtn.title = state?.hostTokens
      ? "The formatted DocLang with the tokens the model generated"
      : "The formatted DocLang with its tokens, using an indicative DocLang-aware tokenizer based on Granite-Docling";
  }
  syncHistoryButtons();
  syncAddButtons();
  els.filePane?.querySelectorAll(".file-view-item")[activeFileIndex]?.classList.toggle("is-dirty", !!entry?.dirty);
  if (!editing) setEditError(null);
}

/** The history/commit buttons keep their place in both modes and only toggle enabled, so a click never lands on a moved button. */
function syncHistoryButtons() {
  const entry = editableEntry();
  const unapplied = hasUnappliedEditorText();
  for (const [btn, enabled] of [
    [els.undoBtn, entry?.undoStack?.length || unapplied],
    [els.redoBtn, entry?.redoStack?.length && !unapplied], // new text ends the redo history
    [els.revertBtn, entry?.dirty || pendingTextEdit || unapplied],
    [els.saveBtn, entry?.dirty || pendingTextEdit || unapplied],
  ]) {
    if (!btn) continue;
    btn.hidden = !entry;
    btn.disabled = !enabled;
  }
}

function hasUnappliedEditorText() {
  // Without a document (released while another opens) there is nothing the text would apply to.
  return !!markupEditor && !markupEditor.readOnly && !!state && markupEditor.value !== editorTextOf(state.markupXml);
}

function setEditingOn(on) {
  if (on === editingOn || !isSwitchable("editing")) return;
  const entry = fileCatalog[activeFileIndex];
  if (!on && markupEditor && !confirmDiscardEditor()) {
    if (els.editingToggle) els.editingToggle.checked = true;
    return;
  }
  if (!on && entry?.dirty && !confirm("This file has unsaved changes. With editing off, Save and Discard are hidden until you turn editing back on.\n\nTurn editing off?")) {
    if (els.editingToggle) els.editingToggle.checked = true;
    return;
  }
  cancelLiveEdit();
  markupEditor = null;
  els.markupPane?.classList.remove("editing");
  editingOn = on;
  if (els.editingToggle) els.editingToggle.checked = on;
  if (!state) return syncEditUi();
  // Rebuild the views, so drag grips and handles come or go, and keep the selection and where the panes are. A
  // continuous pane keeps its stream while the document is the same: it is built anew here.
  const keep = selectedElementId;
  const panes = [els.markupPane, els.renderedPane].filter(Boolean);
  const scrolls = panes.map((pane) => pane.scrollTop);
  for (const pane of panes) pane.streamState = null;
  renderPage(state.currentPage);
  if (keep && state.idToElement?.has(keep)) selectElement(keep);
  panes.forEach((pane, i) => { pane.scrollTop = scrolls[i]; });
  syncEditUi();
  resumeRawView(); // a Raw view stays one: editable now, or read-only
}

/** The demo switch only decides the next launch: it loads or closes nothing now. */
function initDemoToggle() {
  const toggle = document.getElementById("toggle-demo");
  if (!toggle) return;
  toggle.checked = startsOn("demo");
  toggle.addEventListener("change", () => saveFeatureChoice("demo", toggle.checked));
}

function initEditingToggle() {
  document.addEventListener("selectionchange", onEditorSelectionChange);
  if (els.editingToggle) els.editingToggle.checked = editingOn;
  els.editingToggle?.addEventListener("change", () => {
    setEditingOn(els.editingToggle.checked);
    saveFeatureChoice("editing", editingOn); // as it ended up: turning editing off can be cancelled
  });
}

function loadMarkupViewMode() {
  // The URL's is how it starts (tokens: see resolveFeatures()); the user's own choice, once made, wins.
  if (urlMarkupView() === "raw") markupViewMode = "raw";
  try {
    const stored = localStorage.getItem(MARKUP_VIEW_MODE_STORAGE_KEY);
    if (stored === "raw" || stored === "visual") markupViewMode = stored;
  } catch {
    /* ignore unavailable storage */
  }
}

function setMarkupViewMode(mode) {
  markupViewMode = mode;
  try {
    localStorage.setItem(MARKUP_VIEW_MODE_STORAGE_KEY, mode);
  } catch {
    /* ignore quota / private mode */
  }
}

function openRawView() {
  setMarkupViewMode("raw");
  if (markupEditor) focusEditor();
  else startEditing();
}

/** Back to the formatted DocLang from a Raw view there is nothing to apply from (read-only). */
function closeRawView() {
  setMarkupViewMode("visual");
  stopEditing({ render: true });
}

/** A document opens in the view of choice; the keyboard stays with the viewer's shortcuts until asked for. */
function resumeRawView() {
  if (markupViewMode === "raw") startEditing({ focus: false });
}

function focusEditor() {
  markupEditor.focus({ preventScroll: true });
  scrollEditorToCaret();
}

/**
 * The text of the Raw view: the source, and of a document still being written, what is written of it (the markup
 * shown elsewhere has what is still open closed; what is written is a prefix of it, so their offsets agree).
 */
function rawViewText() {
  const source = liveSource(fileCatalog[activeFileIndex]);
  return source?.open != null ? source.writtenXml : state.markupXml;
}

/** The Raw view: the source in an editor, read-only for a document that cannot be edited (editing off, say). */
function startEditing({ focus = true } = {}) {
  if (markupEditor || !state || !els.markupPane) return;
  cancelDrawing(); // what was being drawn is a visual edit
  markupEditor = document.createElement("textarea");
  markupEditor.className = "markup-editor";
  markupEditor.spellcheck = false;
  markupEditor.readOnly = !editableEntry();
  markupEditor.value = rawViewText();
  markupEditor.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      e.preventDefault();
      setMarkupViewMode("visual");
      stopEditing({ render: true });
    } else if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
      e.preventDefault();
      applyEdit();
    } else if (e.key.toLowerCase() === "z" && (e.metaKey || e.ctrlKey)) {
      // One history: the same steps as the buttons, not the textarea's own.
      e.preventDefault();
      if (e.shiftKey) redoLastEdit();
      else undoLastEdit();
    }
  });
  markupEditor.addEventListener("input", () => {
    syncEditorCurrentLine();
    syncHistoryButtons();
    scheduleLiveEdit();
  });
  markupEditor.addEventListener("scroll", syncEditorCurrentLine);
  markupEditor.addEventListener("focus", syncEditorCurrentLine);
  markupEditor.addEventListener("blur", syncEditorCurrentLine);
  const backdrop = document.createElement("div");
  backdrop.className = "markup-editor-backdrop";
  backdrop.setAttribute("aria-hidden", "true");
  const wrap = document.createElement("div");
  wrap.className = "markup-editor-wrap";
  wrap.append(backdrop, markupEditor);
  els.markupPane.classList.add("editing");
  els.markupPane.replaceChildren(wrap);
  new ResizeObserver(syncEditorCurrentLine).observe(markupEditor);
  if (focus) markupEditor.focus();
  markupEditor.setSelectionRange(0, 0); // setting the value parks the caret (and the scroll) at the end
  markupEditor.scrollTop = 0;
  syncEditorCurrentLine();
  syncEditUi();
  syncSelectionEditUi(); // source editing and visual editing are exclusive: hide the inspector and handles
  rawUndoGroupUntil = 0;
  revealSelectionInEditor();
}

/** Where the selected element is in the editor's text, if that is known: not while the text differs from the document. */
function editorSelectionSpan() {
  if (!selectedElementId || !state || hasUnappliedEditorText() || state.altInactive?.size) return null;
  const el = state.idToElement?.get(selectedElementId);
  const span = el && markupSourceSpans().get(el);
  return span ? { start: editorOffsetOfSource(span.start), end: editorOffsetOfSource(span.end) } : null;
}

/** Appends [from, to) of the editor's text to `parent`, marking what is in `element`, and the caret if it is at `caret`. */
function appendEditorBackdropText(parent, value, from, to, element, caret = -1) {
  const inside = (at) => Math.min(Math.max(at, from), to);
  const cuts = [from, to];
  if (element) cuts.push(inside(element.start), inside(element.end));
  if (caret >= 0) cuts.push(caret);
  const points = [...new Set(cuts)].sort((x, y) => x - y);
  const addCaret = (at) => {
    if (at !== caret) return;
    const mark = document.createElement("span");
    mark.className = "markup-editor-caret";
    parent.append(mark);
  };
  for (let i = 0; i < points.length - 1; i += 1) {
    addCaret(points[i]);
    const text = value.slice(points[i], points[i + 1]);
    if (element && points[i] >= element.start && points[i + 1] <= element.end) {
      const mark = document.createElement("span");
      mark.className = "markup-editor-element";
      mark.textContent = text;
      parent.append(mark);
    } else {
      parent.append(text);
    }
  }
  addCaret(points[points.length - 1]);
}

/**
 * What a textarea cannot show itself goes in a copy of its text behind it, wrapped the same way: the line of the caret
 * over all its screen lines, the selected element, and the caret while the editor has no focus.
 */
function syncEditorCurrentLine() {
  const backdrop = markupEditor?.previousElementSibling;
  if (!backdrop) return;
  const { value, selectionStart, selectionEnd } = markupEditor;
  const lineStart = value.lastIndexOf("\n", selectionStart - 1) + 1;
  const newline = value.indexOf("\n", selectionStart);
  const lineEnd = newline < 0 ? value.length : newline;
  const element = editorSelectionSpan();
  const shown = backdrop.shown;
  if (
    shown?.value !== value || shown.caret !== selectionStart ||
    shown.elementStart !== element?.start || shown.elementEnd !== element?.end
  ) {
    backdrop.shown = { value, caret: selectionStart, elementStart: element?.start, elementEnd: element?.end };
    const current = document.createElement("div");
    current.className = "markup-editor-current-line";
    appendEditorBackdropText(current, value, lineStart, lineEnd, element, selectionStart);
    if (lineStart === lineEnd) current.append("\u200b"); // an empty line still has its height
    backdrop.replaceChildren();
    appendEditorBackdropText(backdrop, value, 0, lineStart, element);
    backdrop.append(current);
    if (newline >= 0) {
      appendEditorBackdropText(backdrop, value, newline + 1, value.length, element);
      backdrop.append("\u200b"); // unlike in a textarea, a final newline would not start another line
    }
  }
  backdrop.querySelector(".markup-editor-current-line").classList.toggle("markup-editor-no-current-line", selectionStart !== selectionEnd);
  backdrop.classList.toggle("markup-editor-hide-caret", selectionStart !== selectionEnd || document.activeElement === markupEditor);
  backdrop.style.width = `${markupEditor.clientWidth}px`;
  backdrop.scrollTop = markupEditor.scrollTop;
}

/** Draws the eye to the selected element when it got there from elsewhere. */
function flashEditorSelection() {
  const backdrop = markupEditor?.previousElementSibling;
  if (!backdrop) return;
  backdrop.classList.remove("markup-editor-flash");
  void backdrop.offsetWidth; // restarts the animation
  backdrop.classList.add("markup-editor-flash");
  clearTimeout(editorFlashTimer);
  editorFlashTimer = setTimeout(() => backdrop.classList.remove("markup-editor-flash"), EDITOR_FLASH_MS);
}

/** The editor's text for a source text: a textarea reads every line break as a newline. */
function editorTextOf(xml) {
  return xml.includes("\r") ? xml.replace(/\r\n?/g, "\n") : xml;
}

function editorOffsetOfSource(offset) {
  const xml = state.markupXml;
  return xml.includes("\r") ? editorTextOf(xml.slice(0, offset)).length : offset;
}

function sourceOffsetOfEditor(offset) {
  const xml = state.markupXml;
  if (!xml.includes("\r")) return offset;
  let source = 0;
  for (let i = 0; i < offset && source < xml.length; i += 1) source += xml.startsWith("\r\n", source) ? 2 : 1;
  return source;
}

/** The innermost element at a source offset; right after an element's end, that element rather than what holds it. */
function elementAtSourceOffset(offset) {
  const spans = markupSourceSpans();
  const innermostAt = (at) => {
    let found = null;
    let foundLength = Infinity;
    for (const [node, span] of spans) {
      if (node.nodeType !== Node.ELEMENT_NODE || at < span.start || at >= span.end) continue;
      if (span.end - span.start < foundLength) {
        found = node;
        foundLength = span.end - span.start;
      }
    }
    return found;
  };
  const inside = innermostAt(offset);
  const before = offset > 0 ? innermostAt(offset - 1) : null;
  return before && before !== inside && spans.get(before).end === offset && (!inside || inside.contains(before)) ? before : inside;
}

/** Brings the caret into view; in a long line, as in minimized source, that is not the same as bringing the line into view. */
function scrollEditorToCaret() {
  syncEditorCurrentLine();
  const backdrop = markupEditor?.previousElementSibling;
  const caret = backdrop?.querySelector(".markup-editor-caret");
  if (!caret) return;
  const y = caret.getBoundingClientRect().top - backdrop.getBoundingClientRect().top + backdrop.scrollTop;
  const view = markupEditor.clientHeight;
  const top = markupEditor.scrollTop;
  const lineHeight = parseFloat(getComputedStyle(markupEditor).lineHeight) || 0;
  if (y < top || y + lineHeight > top + view) {
    markupEditor.scrollTop = Math.max(0, y - view / 3);
    syncEditorCurrentLine();
  }
}

/** Shows the selected element in the source editor: the caret goes to its start, unless it is in the element already. */
function revealSelectionInEditor() {
  if (!markupEditor || !selectedElementId || !state || hasUnappliedEditorText() || state.altInactive?.size) return;
  const el = state.idToElement?.get(selectedElementId);
  const span = el && markupSourceSpans().get(el);
  if (!span) return;
  const atCaret = elementAtSourceOffset(sourceOffsetOfEditor(markupEditor.selectionStart));
  const fromElsewhere = !atCaret || !el.contains(atCaret) || document.activeElement !== markupEditor;
  if (!atCaret || !el.contains(atCaret)) {
    const offset = editorOffsetOfSource(span.start);
    markupEditor.setSelectionRange(offset, offset);
  }
  scrollEditorToCaret();
  if (fromElsewhere) flashEditorSelection();
}

/** Selects the element at the editor's caret in the other views, going to its page if needed. */
function selectElementAtEditorCaret() {
  if (!markupEditor || !state || hasUnappliedEditorText() || state.altInactive?.size) return;
  const el = elementAtSourceOffset(sourceOffsetOfEditor(markupEditor.selectionStart));
  const target = el && resolveSelectionElement(el);
  if (!target) return;
  let onPage = target;
  while (onPage && !state.elementPageByEl.has(onPage)) onPage = onPage.parentElement;
  const page = onPage && state.elementPageByEl.get(onPage);
  if (!page) return;
  if (page !== state.currentPage) {
    state.pendingSelectElement = target;
    goToPage(page);
    return;
  }
  const id = findElementIdOnPage(target);
  if (id && id !== selectedElementId) {
    state.pendingSelectElement = null;
    selectElement(id);
  }
}

function onEditorSelectionChange() {
  syncEditorCurrentLine();
  if (!markupEditor || document.activeElement !== markupEditor) return;
  clearTimeout(editorCaretTimer);
  editorCaretTimer = setTimeout(selectElementAtEditorCaret, EDITOR_CARET_SYNC_MS);
}

/** Puts `xml` in the editor, with the caret where it first differs from what was there. */
function setEditorText(xml) {
  const text = editorTextOf(xml);
  const old = markupEditor.value;
  if (text === old) return;
  let at = 0;
  while (at < text.length && text[at] === old[at]) at += 1;
  markupEditor.value = text;
  markupEditor.setSelectionRange(at, at);
  syncEditorCurrentLine();
  scrollEditorToCaret();
}

/** Why `text` cannot be a document, if so. */
function markupTextProblem(text) {
  const doc = new DOMParser().parseFromString(text, "application/xml");
  const parseError = doc.querySelector("parsererror");
  if (parseError) {
    const detail = parseError.querySelector("div")?.textContent ?? parseError.textContent;
    return `Not well-formed XML: ${detail.trim().split("\n")[0]}`;
  }
  return localName(doc.documentElement) === "doclang" ? null : "The root element must be <doclang>.";
}

/** Says, without moving anything in the pane, that the text in the editor is not reflected in the views. */
function setDraftProblem(message) {
  clearTimeout(draftProblemTimer);
  if (!els.draftProblem) return;
  els.draftProblem.textContent = message ?? "";
  els.draftProblem.title = message ?? "";
  els.draftProblem.hidden = !message;
}

function scheduleLiveEdit() {
  clearTimeout(liveEditTimer);
  liveEditTimer = setTimeout(runLiveEdit, LIVE_EDIT_DELAY_MS);
}

function runLiveEdit() {
  liveEditTimer = null;
  const run = (liveEditRun ?? Promise.resolve()).then(applyLiveEdit).finally(() => {
    if (liveEditRun === run) liveEditRun = null;
  });
  liveEditRun = run;
}

/** Brings the document up to date with the editor, as far as its text allows. */
async function flushLiveEdit() {
  if (liveEditTimer !== null) {
    clearTimeout(liveEditTimer);
    runLiveEdit();
  }
  await liveEditRun;
}

function cancelLiveEdit() {
  clearTimeout(liveEditTimer);
  liveEditTimer = null;
  clearTimeout(editorCaretTimer);
  setDraftProblem(null);
}

/** What is typed reaches the views once it is well-formed. A pause starts a new undo step. */
async function applyLiveEdit() {
  if (!markupEditor) return;
  if (!hasUnappliedEditorText()) return setDraftProblem(null);
  const text = markupEditor.value;
  const problem = markupTextProblem(text);
  if (problem) {
    // Most of typing a tag is not well-formed: only say so once the typing has stopped there.
    clearTimeout(draftProblemTimer);
    draftProblemTimer = setTimeout(() => setDraftProblem(problem), DRAFT_PROBLEM_DELAY_MS);
    return;
  }
  setDraftProblem(null);
  const now = Date.now();
  const record = now >= rawUndoGroupUntil;
  rawUndoGroupUntil = now + RAW_UNDO_GROUP_MS;
  if (await commitMarkupText(text, { record })) setEditError(null);
}

/** Rebuilds the views from `text` around the open source editor, reusing the page images and leaving the scroll where it is. */
function rebuildDocumentInPlace(entry, text) {
  const prev = state;
  const next = buildDocumentState(text, prev.pageImages, entry.label, prev.assetUrls, { markupOnly: prev.markupOnly, altChoices: entry.altChoices });
  if (!next) return;
  for (const m of prev.trackMedia?.values() ?? []) {
    if (m.vttUrl?.startsWith("blob:")) URL.revokeObjectURL(m.vttUrl);
  }
  next.currentPage = Math.min(prev.currentPage, next.pageCount);
  stopTokenReplay();
  tokenLens.cursor = -Infinity;
  tokenLens.effects = false;
  const readingScroll = els.renderedPane?.scrollTop ?? 0;
  const oldPort = pageViewScrollPane();
  const pageScroll = oldPort ? [oldPort.scrollLeft, oldPort.scrollTop] : null;
  state = next;
  entry.snapshot = next;
  setPageViewVisible(next.hasPageView);
  syncReadingLayoutButtons();
  renderPage(next.currentPage);
  if (els.renderedPane) els.renderedPane.scrollTop = readingScroll;
  const port = pageViewScrollPane();
  if (port && pageScroll) [port.scrollLeft, port.scrollTop] = pageScroll;
  syncEditUi();
  selectElementAtEditorCaret();
  clearTimeout(liveValidationTimer);
  liveValidationTimer = setTimeout(() => validateActiveDocument({ quiet: true }), LIVE_VALIDATION_DELAY_MS);
}

function stopEditing({ render }) {
  if (!markupEditor) return;
  cancelLiveEdit();
  const keep = selectedElementId;
  markupEditor = null;
  els.markupPane?.classList.remove("editing");
  if (render && state) {
    renderPage(state.currentPage);
    if (keep && state.idToElement?.has(keep)) selectElement(keep);
  }
  syncEditUi();
}

/** True unless open files have unsaved changes the user would rather keep than have them closed. */
function confirmDiscardUnsavedFiles() {
  const dirty = fileCatalog.filter((entry) => entry.dirty);
  if (!dirty.length) return true;
  const which = dirty.length === 1 ? `${dirty[0].label} has` : `${dirty.length} open files have`;
  return confirm(`${which} unsaved changes. Close ${dirty.length === 1 ? "it" : "them"} anyway?`);
}

/** True unless the user keeps unapplied editor text they would otherwise lose. */
function confirmDiscardEditor() {
  if (!hasUnappliedEditorText()) return true;
  return confirm("Discard the unapplied edits in the editor?");
}

/** Takes the editor out while the document is reloaded (switchToFile must not prompt about it); returns what `reopenEditor` needs. */
function parkEditor() {
  if (!markupEditor) return null;
  cancelLiveEdit();
  const { selectionStart, selectionEnd, scrollTop } = markupEditor;
  markupEditor = null;
  els.markupPane?.classList.remove("editing");
  return { selectionStart, selectionEnd, scrollTop };
}

/** Brings a parked editor back where it was. */
function reopenEditor(parked) {
  if (!parked) return;
  startEditing(); // the document may have reopened it already
  markupEditor.focus({ preventScroll: true });
  markupEditor.setSelectionRange(parked.selectionStart, parked.selectionEnd);
  markupEditor.scrollTop = parked.scrollTop;
  syncEditorCurrentLine();
}

/**
 * Makes the editor's text the document's, if it can be one.
 * @param {{ stay?: boolean }} [opts] stay: keep the editor open, for an action that goes on from the text
 * @returns {Promise<boolean>} whether the editor's text is now the document's
 */
async function applyEdit({ stay = false } = {}) {
  if (!markupEditor || !editableEntry()) return false;
  await flushLiveEdit();
  if (!markupEditor) return false;
  if (hasUnappliedEditorText()) {
    const problem = markupTextProblem(markupEditor.value);
    if (problem) {
      setEditError(problem);
      return false;
    }
    if (!(await commitMarkupText(markupEditor.value))) return false;
  }
  setEditError(null);
  if (!stay) {
    setMarkupViewMode("visual");
    stopEditing({ render: true });
  }
  return true;
}

/**
 * Stores `text` as the active document's new source and rebuilds every view from it.
 * @param {string} text
 * @param {{ record?: boolean, reselect?: string | null }} [opts] record: push the previous text on the undo stack
 * @returns {Promise<boolean>} false when the source could not be written
 */
async function commitMarkupText(text, { record = true, reselect = null } = {}) {
  const entry = editableEntry();
  if (!entry) return false;
  const previousText = state.markupXml;
  const bytes = new TextEncoder().encode(text);
  const previousSource = entry.source;
  try {
    entry.source = entry.kind === "archive"
      ? await replaceArchiveDocument(entry.source instanceof File ? await entry.source.arrayBuffer() : entry.source, bytes)
      : bytes.buffer;
  } catch (err) {
    entry.source = previousSource;
    setEditError(`Could not apply: ${err.message}`);
    return false;
  }
  if (!entry.dirty) {
    entry.savedSource = previousSource;
    entry.savedText = previousText;
  }
  // Getting back to the saved text, by undo or redo say, leaves nothing to save.
  entry.dirty = text !== entry.savedText;
  if (!entry.dirty) entry.savedSource = null;
  if (!markupEditor) entry.validation = null; // with the editor open, the last result stays until the next one
  const facet = selectedFacet; // renderPage clears the selection: keep the level the user was editing
  if (record) {
    (entry.undoStack ??= []).push(previousText);
    entry.redoStack = [];
  }
  if (markupEditor) rebuildDocumentInPlace(entry, text);
  else await switchToFile(activeFileIndex);
  if (reselect && state?.idToElement?.has(reselect)) selectElement(reselect, facet);
  return true;
}

function downloadBlob(blob, name) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** Writes the applied bytes back through the file's handle, or downloads them when there is none. */
async function saveActiveFile() {
  await flushPendingEdit();
  if (markupEditor && !(await applyEdit({ stay: true }))) return;
  rawUndoGroupUntil = 0;
  const entry = editableEntry();
  if (!entry?.dirty) return;
  const buffer = entry.source instanceof File ? await entry.source.arrayBuffer() : entry.source;
  const handle = entry.handle;
  try {
    if (handle?.createWritable) {
      const opts = { mode: "readwrite" };
      if ((await handle.queryPermission?.(opts)) !== "granted" && (await handle.requestPermission?.(opts)) !== "granted") {
        throw new Error("Write permission was not granted.");
      }
      const writable = await handle.createWritable();
      try {
        await writable.write(buffer);
      } finally {
        await writable.close();
      }
      entry.fingerprint = fileFingerprint(await handle.getFile());
    } else {
      downloadBlob(new Blob([buffer]), entry.label);
    }
  } catch (err) {
    if (err?.name === "AbortError") return;
    alert(`Failed to save ${entry.label}: ${err.message}`);
    return;
  }
  entry.dirty = false;
  entry.savedSource = null;
  syncEditUi();
}

/** Drops every change, also any text not applied from the source editor, and goes back to the last saved (or opened) bytes. */
async function revertActiveFile() {
  await flushPendingEdit();
  await flushLiveEdit();
  const entry = editableEntry();
  if (!entry?.dirty || !entry.savedSource) {
    if (!hasUnappliedEditorText() || !confirmDiscardEditor()) return;
    setEditorText(state.markupXml);
    setDraftProblem(null);
    setEditError(null);
    syncHistoryButtons();
    return;
  }
  if (!confirm(`Discard the unsaved changes to ${entry.label} and restore its last saved version?`)) return;
  entry.source = entry.savedSource;
  entry.savedSource = null;
  entry.dirty = false;
  entry.undoStack = [];
  entry.redoStack = [];
  entry.validation = null;
  const parked = parkEditor();
  setEditError(null);
  await switchToFile(activeFileIndex);
  reopenEditor(parked);
}

// --- Visual editing: select an element, then change it from the inspector or the page overlay ---

/** Block types that share one content model in the schema, so any of them can become another. */
/** Types that carry text and may nest blocks; they convert freely into each other. */
const TEXT_BLOCK_TYPES = [
  "text", "heading", "footnote", "page_header", "page_footer", "field_region", "field_item", "field_heading", "key", "value", "marker",
];
/** The schema's top_level_cat: the only elements a <group> or <surface> may hold. */
const TOP_LEVEL_TYPES = new Set([
  "text", "heading", "code", "formula", "page_header", "page_footer", "footnote", "list", "group", "surface", "field_region",
  "field_heading", "field_item", "key", "value", "picture", "table", "index", "track",
]);
const CONVERTIBLE_TYPES = [...TEXT_BLOCK_TYPES, "group", "list"];
/** Types whose schema content model allows a <content> wrapper (and so can keep whitespace). */
const CONTENT_WRAPPER_TYPES = new Set(["text", "heading", "field_heading", "footnote", "page_header", "page_footer", "key", "value", "code", "formula", "marker"]);
/** Types that carry text of their own. Containers such as group and list only hold other elements. */
const TEXT_EDITABLE_TYPES = new Set([...TEXT_BLOCK_TYPES, "code", "formula"]);
/** Types that may hold nested block elements (the schema's top_level_cat group). */
const CHILD_CONTAINER_TYPES = new Set(["group", "surface", ...TEXT_BLOCK_TYPES]);
/** Blocks with a bbox of their own that can be added to, drawn or deleted. */
const BBOX_BLOCK_TYPES = new Set([...RENDER_BLOCK_TAGS, "key", "value", "marker"]);
/** Type-specific attributes, as enumerated by the schema. */
const ATTR_SPECS = {
  heading: [{ name: "level", label: "Level", options: ["1", "2", "3", "4", "5", "6"], def: "1" }],
  field_heading: [{ name: "level", label: "Level", options: ["1", "2", "3", "4", "5", "6"], def: "1" }],
  list: [{ name: "class", label: "Kind", options: ["unordered", "ordered"], def: "unordered" }],
  value: [{ name: "class", label: "Kind", options: ["read_only", "fillable"], def: "read_only" }],
};

/** Why `el` cannot become `tag`, or null when it can. */
function retypeBlocker(el, tag) {
  const from = localName(el);
  const parentTag = localName(el.parentElement);
  if (parentTag === "ldiv" && tag !== "marker") return "<ldiv> can only hold a <marker>";
  if (tag === "marker" && from !== "marker" && !isTextBlockBody(el.parentElement)) return "<marker> only goes inside text or a list item";
  if (from === "list") {
    // A list turns into a single block only while it has at most one item.
    if (childElements(el).filter((c) => localName(c) === "ldiv").length > 1) return "the list has several items";
    if (tag === "group" && !onlyBlocks(listItemBody(el))) return "<group> can only hold nested blocks, not text";
    return null;
  }
  if (tag === "list") return null; // the whole body becomes the content of one list item
  if (!CONTENT_WRAPPER_TYPES.has(tag) && contentWrapper(el)) return `<${tag}> cannot hold <content>`;
  if (tag === "group" && !onlyBlocks(bodyNodes(el))) return "<group> can only hold nested blocks, not text";
  return null;
}

function onlyBlocks(nodes) {
  return nodes.every((n) => isWhitespaceText(n) || (n.nodeType === Node.ELEMENT_NODE && TOP_LEVEL_TYPES.has(localName(n))));
}

/** The body of a list's single item (everything after its <ldiv/>). */
function listItemBody(list) {
  const nodes = [...list.childNodes];
  const idx = nodes.findIndex((n) => n.nodeType === Node.ELEMENT_NODE && localName(n) === "ldiv");
  if (idx < 0) return [];
  const head = parseElementHeadAt(nodes, idx + 1);
  return nodes.slice(head ? head.nextIndex : idx + 1);
}
const BBOX_HANDLES = ["nw", "n", "ne", "e", "se", "s", "sw", "w"];
const BBOX_HANDLE_SCREEN_PX = 9;

function serializeDocument() {
  const doc = state.docRoot.ownerDocument;
  let xml = new XMLSerializer().serializeToString(state.altInactive?.size ? withoutAlternativesApplied(doc) : doc);
  const decl = state.markupXml.match(/^\s*<\?xml[^>]*\?>/)?.[0];
  if (decl && !xml.startsWith("<?xml")) xml = `${decl.trim()}\n${xml}`;
  if (/\n\s*$/.test(state.markupXml) && !xml.endsWith("\n")) xml += "\n";
  return xml;
}

/** Applies `mutate` to the selected element's DOM node, then commits the serialized result. */
async function editSelectedElement(mutate) {
  const id = selectedElementId;
  const el = id ? state?.idToElement?.get(id) : null;
  if (!el || !editableEntry()) return;
  mutate(el);
  const text = serializeDocument();
  if (text === state.markupXml) return;
  setEditError(null);
  await commitMarkupText(text, { reselect: id });
}

function isWhitespaceText(node) {
  return node.nodeType === Node.TEXT_NODE && !node.nodeValue.trim();
}

/** Index just past the element's leading head children (layer, location, label, ...). */
function headEndIndex(el) {
  const nodes = [...el.childNodes];
  let end = 0;
  for (let i = 0; i < nodes.length; i += 1) {
    const node = nodes[i];
    if (node.nodeType === Node.ELEMENT_NODE && HEAD_TAGS.has(localName(node))) end = i + 1;
    else if (!isWhitespaceText(node)) break;
  }
  return end;
}

function bodyNodes(el) {
  return [...el.childNodes].slice(headEndIndex(el));
}

// Virtual units (list items and table cells) are a token (<ldiv/>, <fcel/>, ...) followed by sibling nodes:
// an optional head (layer, location x4), then the item's text, up to the next token.

function isVirtualUnit(el) {
  const tag = localName(el);
  const parentTag = el.parentElement ? localName(el.parentElement) : null;
  if (tag === "ldiv") return parentTag === "list";
  return isCellToken(tag) && tag !== "nl" && !CELL_SPAN_TAGS.has(tag) && OTSL_CONTAINER_TAGS.has(parentTag);
}

/** Where a virtual unit's head and body sit among its parent's child nodes. */
function virtualRange(el) {
  const nodes = [...el.parentNode.childNodes];
  const idx = nodes.indexOf(el);
  const head = parseElementHeadAt(nodes, idx + 1);
  const headEnd = head ? head.nextIndex : idx + 1;
  const end = (localName(el) === "ldiv" ? skipUntilListItemBoundary : skipUntilCellBoundary)(nodes, headEnd);
  return { nodes, idx, headEnd, end, locs: head?.locs ?? [] };
}

/** Virtual units that carry text of their own (an empty cell does not). */
function virtualUnitHoldsText(el) {
  const tag = localName(el);
  return tag === "ldiv" || (CELL_CONTENT_TAGS.has(tag) && tag !== "ecel");
}

function bodyNodesOf(el) {
  if (!isVirtualUnit(el)) return bodyNodes(el);
  const r = virtualRange(el);
  return r.nodes.slice(r.headEnd, r.end);
}

/** The element's body as a single <content> wrapper, or null. */
function contentWrapper(el) {
  const body = bodyNodesOf(el).filter((n) => !isWhitespaceText(n) && n.nodeType !== Node.COMMENT_NODE);
  return body.length === 1 && body[0].nodeType === Node.ELEMENT_NODE && localName(body[0]) === "content" ? body[0] : null;
}

/** Plain text of an element, or null when it holds inline elements that a text box would flatten. */
function plainTextOf(el) {
  const wrapper = contentWrapper(el);
  if (wrapper) return childElements(wrapper).length ? null : wrapper.textContent;
  const body = bodyNodesOf(el);
  if (body.some((n) => n.nodeType === Node.ELEMENT_NODE)) return null;
  return body.filter((n) => n.nodeType !== Node.COMMENT_NODE).map((n) => n.nodeValue ?? "").join("").replace(/\s+/g, " ").trim();
}

/** Whitespace beyond single spaces between words only survives inside <content>. */
function needsContentWrapper(text) {
  return text !== text.trim() || /[\n\t\r]| {2}/.test(text);
}

/** Text node for `text`: CDATA when it holds XML-reserved characters, plain otherwise. */
function textNodesFor(doc, text) {
  if (!/[<&]/.test(text)) return [doc.createTextNode(text)];
  return text.split("]]>").flatMap((part, i, parts) => {
    const nodes = [doc.createCDATASection(i < parts.length - 1 ? `${part}]]` : part)];
    if (i < parts.length - 1) nodes.push(doc.createCDATASection(">"));
    return nodes;
  });
}

/**
 * Whether `el` sits in the running text of a text block: whitespace around it then reads as a space (DocLang 0.9),
 * so an edit must neither add any for layout nor remove any that is there.
 */
function isInTextFlow(el) {
  const parent = el?.parentElement;
  if (!parent) return false;
  return isInlineInTextBlock(el) || (WS_RAW_TEXT_TAGS.has(localName(parent)) && !WS_HEAD_TAGS.has(localName(el)));
}

/** Removes the whitespace before `node` when it is only layout, or when whitespace right after it takes its place. */
function dropWhitespaceBefore(node) {
  const prev = node.previousSibling;
  if (!prev || !isWhitespaceText(prev)) return;
  const next = node.nextSibling;
  const counts = isInTextFlow(node) || isInTextFlow(node.parentElement);
  if (!counts || (next && isTextLikeNode(next) && /^\s/.test(next.textContent))) prev.remove();
}

function setPlainText(el, text) {
  const doc = el.ownerDocument;
  const virtual = isVirtualUnit(el);
  const flowEdges = !virtual && isInTextFlow(el) ? textEdgeSpaces(el) : null;
  /** @type {{ parent: Node, ref: Node | null, childIndent: string, closeIndent: string }} */
  let place;
  if (virtual) {
    const r = virtualRange(el);
    const body = r.nodes.slice(r.headEnd, r.end);
    const childIndent = indentBefore(el);
    const lastWs = body.length && isWhitespaceText(body[body.length - 1]) ? body[body.length - 1].nodeValue.match(/\n([ \t]*)$/)?.[1] : null;
    place = {
      parent: el.parentNode,
      ref: r.nodes[r.end] ?? null,
      childIndent,
      closeIndent: r.nodes[r.end] ? childIndent : lastWs ?? childIndent.slice(0, Math.max(0, childIndent.length - 2)),
    };
    for (const node of body) if (node.nodeType !== Node.COMMENT_NODE) node.remove();
  } else {
    const first = [...el.childNodes][0];
    const last = el.lastChild;
    const guess = childIndentOf(el);
    place = {
      parent: el,
      ref: null,
      childIndent: first?.nodeType === Node.TEXT_NODE ? first.nodeValue.match(/\n([ \t]*)$/)?.[1] ?? guess : guess,
      closeIndent: last?.nodeType === Node.TEXT_NODE ? last.nodeValue.match(/\n([ \t]*)$/)?.[1] ?? guess.slice(0, Math.max(0, guess.length - 2)) : guess.slice(0, Math.max(0, guess.length - 2)),
    };
    for (const node of bodyNodes(el)) if (node.nodeType !== Node.COMMENT_NODE) node.remove(); // comments stay
  }
  const wrap = (virtual || CONTENT_WRAPPER_TYPES.has(localName(el))) && needsContentWrapper(text);
  const nodes = textNodesFor(doc, wrap ? text : text.trim());
  let inner = nodes;
  if (wrap) {
    const content = doc.createElementNS(el.namespaceURI, "content");
    content.append(...nodes);
    inner = [content];
  }
  const lead = flowEdges ? (flowEdges.start ? " " : "") : `\n${place.childIndent}`;
  const trail = flowEdges ? (flowEdges.end ? " " : "") : `\n${place.closeIndent}`;
  const framed = [lead && doc.createTextNode(lead), ...inner, trail && doc.createTextNode(trail)].filter(Boolean);
  for (const node of framed) place.parent.insertBefore(node, place.ref);
}

function insertHeadChild(el, child) {
  const ref = firstHeadChild(el, "location");
  if (!ref) {
    el.insertBefore(child, el.firstChild);
    return;
  }
  const ws = ref.previousSibling && isWhitespaceText(ref.previousSibling) ? ref.previousSibling : null;
  el.insertBefore(child, ref);
  if (ws) el.insertBefore(ws.cloneNode(), ref);
}

function setVirtualLayer(el, value) {
  const r = virtualRange(el);
  if (!isLocationBlock(r.locs)) return;
  const parent = el.parentNode;
  const layerEl = r.nodes.slice(r.idx + 1, r.headEnd).find((n) => n.nodeType === Node.ELEMENT_NODE && localName(n) === "layer");
  if (value === "body") {
    if (!layerEl) return;
    const prev = layerEl.previousSibling;
    if (prev && isWhitespaceText(prev)) prev.remove();
    layerEl.remove();
  } else if (layerEl) {
    layerEl.setAttribute("value", value);
  } else {
    const created = el.ownerDocument.createElementNS(el.namespaceURI, "layer");
    created.setAttribute("value", value);
    const ref = r.locs[0];
    const ws = ref.previousSibling && isWhitespaceText(ref.previousSibling) ? ref.previousSibling : null;
    parent.insertBefore(created, ref);
    if (ws) parent.insertBefore(ws.cloneNode(), ref);
  }
}

function setElementLayer(el, value) {
  if (isVirtualUnit(el)) return setVirtualLayer(el, value);
  const layerEl = firstHeadChild(el, "layer");
  if (value === "body") {
    if (!layerEl) return;
    dropWhitespaceBefore(layerEl);
    layerEl.remove();
    return;
  }
  if (layerEl) {
    layerEl.setAttribute("value", value);
    return;
  }
  const created = el.ownerDocument.createElementNS(el.namespaceURI, "layer");
  created.setAttribute("value", value);
  insertHeadChild(el, created);
}

/** Renames an element in place (same attributes and children) and fixes the attributes the new type owns. */
function retypeElement(el, tag) {
  const from = localName(el);
  if (from === tag) return;
  if (from === "list") {
    const ldiv = childElements(el).find((c) => localName(c) === "ldiv");
    if (ldiv) {
      const prev = ldiv.previousSibling;
      if (prev && isWhitespaceText(prev)) prev.remove();
      ldiv.remove();
    }
  } else if (tag === "list") {
    const doc = el.ownerDocument;
    const ref = el.childNodes[headEndIndex(el)] ?? null;
    el.insertBefore(doc.createTextNode(`\n${childIndentOf(el)}`), ref);
    el.insertBefore(doc.createElementNS(el.namespaceURI, "ldiv"), ref);
  }
  const next = el.ownerDocument.createElementNS(el.namespaceURI, tag);
  for (const attr of [...el.attributes]) next.setAttribute(attr.name, attr.value);
  while (el.firstChild) next.appendChild(el.firstChild);
  el.replaceWith(next);
  const owned = new Set((ATTR_SPECS[tag] ?? []).map((a) => a.name));
  for (const spec of Object.values(ATTR_SPECS).flat()) {
    if (!owned.has(spec.name)) next.removeAttribute(spec.name);
  }
  if (tag === "heading" && !next.hasAttribute("level")) next.setAttribute("level", "1");
}

/** Writes `values` (x and y in turn, in the units of `box`: resW, resH) into `locs`, each in its own resolution. */
function writeLocationValues(locs, values, box) {
  const res = state.defaultResolution;
  locs.forEach((loc, i) => {
    const axis = i % 2 === 0 ? box.resW : box.resH;
    const own = locationResolution(loc, i % 2 === 0 ? res.width : res.height);
    loc.setAttribute("value", String(Math.round(own === axis ? values[i] : (values[i] * own) / axis)));
  });
}

/** Makes the element's location block the upright box x0 y0 x1 y1 (a quadrilateral's last four locations go). */
function setElementLocations(el, [x0, y0, x1, y1], box) {
  const locs = elementHeadLocations(el);
  for (const loc of locs.splice(4)) {
    dropWhitespaceBefore(loc);
    loc.remove();
  }
  writeLocationValues(locs, [x0, y0, x1, y1], box);
}

/** Makes the element's location block the quadrilateral `quad` (four [x, y] corners, clockwise from the start). */
function setElementQuad(el, quad, box) {
  // Upright (to within a unit of rounding) with its content starting at the top-left: that is just a box.
  const [[x0, y0], [x1, y1], [x2, y2], [x3, y3]] = quad;
  const near = (a, b) => Math.abs(a - b) <= 1;
  if (near(y0, y1) && near(x1, x2) && near(y2, y3) && near(x3, x0) && x0 < x1 && y0 < y3) {
    setElementLocations(el, [Math.min(x0, x3), Math.min(y0, y1), Math.max(x1, x2), Math.max(y2, y3)], box);
    return;
  }
  const locs = elementHeadLocations(el);
  if (locs.length === 4) {
    // An upright box becomes a quadrilateral: four more locations after its last, spaced like it.
    const last = locs[3];
    const prev = last.previousSibling;
    const ws = prev && isWhitespaceText(prev) ? prev.nodeValue : null;
    const ref = last.nextSibling;
    for (let k = 0; k < 4; k += 1) {
      const loc = last.ownerDocument.createElementNS(last.namespaceURI, "location");
      const axisFirst = locs[k % 2];
      if (axisFirst.hasAttribute("resolution")) loc.setAttribute("resolution", axisFirst.getAttribute("resolution"));
      if (ws) last.parentNode.insertBefore(last.ownerDocument.createTextNode(ws), ref);
      last.parentNode.insertBefore(loc, ref);
      locs.push(loc);
    }
  }
  writeLocationValues(locs, quad.flat(), box);
}

/** The corners of an upright box, clockwise from its top-left, as a quadrilateral. */
function boxCorners({ x0, y0, x1, y1 }) {
  return [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
}

/**
 * Whether a quadrilateral (in the units of `box`) is strictly convex with its corners clockwise on the page, as
 * DocLang requires: every turn from one edge to the next is to the right (y pointing down).
 */
function isConvexClockwise(quad, box) {
  const p = quad.map(([x, y]) => [x / box.resW, y / box.resH]);
  for (let a = 0; a < 4; a += 1) {
    const b = (a + 1) % 4;
    const c = (b + 1) % 4;
    const turn = (p[b][0] - p[a][0]) * (p[c][1] - p[b][1]) - (p[b][1] - p[a][1]) * (p[c][0] - p[b][0]);
    if (!(turn > 0)) return false;
  }
  return true;
}

/** Moves the document one step along the undo (`from`) or redo stack, pushing the current text onto the other. */
async function stepHistory(from, to) {
  await flushPendingEdit();
  if (markupEditor) {
    await flushLiveEdit();
    rawUndoGroupUntil = 0;
    if (hasUnappliedEditorText()) {
      // Text that is not well-formed is no step of the history: undoing goes back to the last that was.
      if (from === "undoStack") {
        setEditorText(state.markupXml);
        setDraftProblem(null);
        setEditError(null);
        syncHistoryButtons();
      }
      return;
    }
  }
  const entry = editableEntry();
  const target = entry?.[from]?.pop();
  if (target == null) return;
  const current = state.markupXml;
  const ok = await commitMarkupText(target, { record: false, reselect: markupEditor ? null : selectedElementId });
  if (ok && markupEditor) {
    setEditorText(target);
    selectElementAtEditorCaret();
  }
  if (!ok) {
    entry[from].push(target);
    return;
  }
  (entry[to] ??= []).push(current);
  syncEditUi();
}

function undoLastEdit() {
  return stepHistory("undoStack", "redoStack");
}

function redoLastEdit() {
  return stepHistory("redoStack", "undoStack");
}

// ⌘O / Ctrl+O opens a file, as Open does, instead of the browser opening one as a page. Ctrl+O on a Mac is left
// alone: there it inserts a line break in text.
document.addEventListener("keydown", (e) => {
  if (e.key.toLowerCase() !== "o" || e.shiftKey || e.altKey || e.defaultPrevented) return;
  if (!(IS_APPLE_PLATFORM ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey)) return;
  e.preventDefault();
  document.getElementById("input-archive")?.click();
});

document.addEventListener("keydown", (e) => {
  if (e.key.toLowerCase() !== "z" || !(e.metaKey || e.ctrlKey) || e.defaultPrevented) return;
  if (isTypingTarget(document.activeElement) || markupEditor) return;
  const entry = editableEntry();
  const stack = e.shiftKey ? entry?.redoStack : entry?.undoStack;
  if (!stack?.length) return;
  e.preventDefault();
  if (e.shiftKey) redoLastEdit();
  else undoLastEdit();
});

/** @type {(() => Promise<void>) | null} text typed in the inspector but not yet committed */
let pendingTextEdit = null;
/** @type {Promise<void> | null} */
let pendingTextEditRun = null;

/** Commits any uncommitted inspector text and waits for it (also for a commit that is already running). */
async function flushPendingEdit() {
  const run = pendingTextEdit;
  pendingTextEdit = null;
  if (run) {
    pendingTextEditRun = run().finally(() => {
      pendingTextEditRun = null;
      syncEditUi();
    });
  }
  await pendingTextEditRun;
}

function syncSelectionEditUi() {
  wireOverlayEditing();
  syncAddButtons();
  renderInspector();
  syncBboxHandles();
}

function inspectorField(label, control) {
  const wrap = document.createElement("label");
  wrap.className = "inspector-field";
  const name = document.createElement("span");
  name.textContent = label;
  wrap.append(name, control);
  return wrap;
}

function inspectorSelect(options, value, onChange, blocker = () => null) {
  const select = document.createElement("select");
  for (const opt of options) {
    const o = document.createElement("option");
    o.value = opt;
    o.textContent = opt;
    const why = blocker(opt);
    if (why) {
      o.disabled = true;
      o.title = why;
    }
    select.appendChild(o);
  }
  select.value = value;
  select.addEventListener("change", () => onChange(select.value));
  return select;
}

function inspectorButton(label, title, onClick) {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "pane-action-btn";
  btn.textContent = label;
  btn.title = title;
  btn.addEventListener("click", onClick);
  return btn;
}

function renderInspector() {
  const host = els.inspector;
  if (!host) return;
  const el = selectedElementId && !markupEditor && editableEntry() ? state.idToElement?.get(selectedElementId) : null;
  if (!el) {
    host.hidden = true;
    host.replaceChildren();
    return;
  }
  const tag = localName(el);
  const virtual = isVirtualUnit(el);
  const ownHead = virtual ? isLocationBlock(elementHeadLocations(el)) : isLocationBlock(headLocations(el)) || firstHeadChild(el, "layer") != null;
  const itemFacet = isListItem(el) && selectedFacet === "item";
  const parts = [];

  const head = document.createElement("div");
  head.className = "inspector-head";
  const title = document.createElement("div");
  title.className = "inspector-title";
  const level = !isListItem(el) ? "" : itemFacet ? " list item" : " item text";
  title.textContent = `<${tag}>${level} ${selectedElementId}${!itemFacet && threadIdOf(el) ? ` · thread ${threadIdOf(el)}` : ""}`;
  const close = document.createElement("button");
  close.type = "button";
  close.className = "inspector-close";
  close.textContent = "×";
  close.title = "Close (Esc)";
  close.setAttribute("aria-label", "Close");
  close.addEventListener("click", clearSelection);
  head.append(title, close);
  parts.push(head);

  if (CONVERTIBLE_TYPES.includes(tag)) {
    parts.push(inspectorField("Type", inspectorSelect(CONVERTIBLE_TYPES, tag, (v) => {
      editSelectedElement((node) => retypeElement(node, v));
    }, (t) => retypeBlocker(el, t))));
  }
  for (const spec of ATTR_SPECS[tag] ?? []) {
    parts.push(inspectorField(spec.label, inspectorSelect(spec.options, el.getAttribute(spec.name) ?? spec.def, (v) => {
      editSelectedElement((node) => node.setAttribute(spec.name, v));
    })));
  }
  if (ownHead && !itemFacet) {
    parts.push(inspectorField("Layer", inspectorSelect([...ELEMENT_LAYERS], elementLayer(el), (v) => {
      editSelectedElement((node) => setElementLayer(node, v));
    })));
  }
  if (itemFacet) {
    const marker = markerOf(el);
    const input = document.createElement("input");
    input.type = "text";
    input.className = "inspector-marker";
    input.spellcheck = false;
    input.placeholder = "none";
    input.size = 8; // a usable width even if the stylesheet is stale
    const none = document.createElement("button");
    none.type = "button";
    none.className = "pane-action-btn";
    none.textContent = "None";
    none.title = "No marker: leave it unspecified (<ldiv/>)";
    none.disabled = !marker;
    if (marker && childElements(marker).length) {
      input.value = plainTextOf(marker)?.trim() ?? "";
      if (!input.value) input.placeholder = "nested elements";
      input.disabled = true;
      none.disabled = true;
      input.title = "This marker has elements of its own: select the marker to edit it";
    } else {
      input.value = marker?.textContent.trim() ?? "";
      input.addEventListener("input", () => {
        pendingTextEdit = () => editSelectedElement((node) => setMarker(node, input.value));
        none.disabled = !input.value.trim();
        syncEditUi();
      });
      input.addEventListener("change", flushPendingEdit);
      none.addEventListener("click", () => {
        input.value = "";
        pendingTextEdit = null;
        editSelectedElement((node) => setMarker(node, ""));
      });
    }
    const row = document.createElement("div");
    row.className = "inspector-marker-row";
    row.append(input, none);
    parts.push(inspectorField("Marker", row));
  }
  const note = (message) => {
    const div = document.createElement("div");
    div.className = "inspector-note";
    div.textContent = message;
    parts.push(div);
  };
  const holdsText = !itemFacet && (virtual ? virtualUnitHoldsText(el) : TEXT_EDITABLE_TYPES.has(tag));
  const text = holdsText ? plainTextOf(el) : null;
  if (text != null) {
    const area = document.createElement("textarea");
    area.className = "inspector-text";
    area.rows = Math.min(8, Math.max(2, Math.ceil(text.length / 48)));
    area.value = text;
    area.spellcheck = false;
    // Typing arms Save/Discard right away; the edit itself is committed on blur (or when Save needs it).
    area.addEventListener("input", () => {
      pendingTextEdit = () => editSelectedElement((node) => setPlainText(node, area.value));
      syncEditUi();
    });
    area.addEventListener("change", flushPendingEdit);
    parts.push(inspectorField("Text", area));
    if (!virtual && !CONTENT_WRAPPER_TYPES.has(tag)) note(`Whitespace is not preserved in <${tag}>.`);
  } else if (holdsText) {
    note("Has nested or inline elements: select a child, or use the source, to edit the text.");
  } else if (itemFacet) {
    note("This is the item itself. Select its text (the <text> under the <ldiv/>) to edit the content, bbox, layer or thread.");
  } else if (BBOX_BLOCK_TYPES.has(tag) || virtual) {
    note(`<${tag}> holds no text of its own.`);
  } else {
    note("No editable properties yet.");
  }
  const actions = document.createElement("div");
  actions.className = "inspector-actions";
  if (!itemFacet && state.hasPageView && (BBOX_BLOCK_TYPES.has(tag) || virtual) && !isLocationBlock(elementHeadLocations(el))) {
    actions.appendChild(inspectorButton("+ BBOX", "Draw a bounding box for this element on the page", () => {
      startDrawing(`Draw the box for <${tag}>`, (coords) => editSelectedElement((node) => addBboxToElement(node, coords)));
    }));
  }
  if (!itemFacet && (BBOX_BLOCK_TYPES.has(tag) || virtual) && isLocationBlock(elementHeadLocations(el))) {
    actions.appendChild(inspectorButton("− BBOX", "Drop the bounding box but keep the element (undoable)", () => {
      editSelectedElement(removeBboxFromElement);
    }));
  }
  const ownBox = !itemFacet && state.hasPageView && isLocationBlock(elementHeadLocations(el))
    ? state.currentBoxes?.find((b) => b.elementId === selectedElementId)
    : null;
  if (ownBox?.quad) {
    actions.appendChild(inspectorButton("STRAIGHTEN", "Make the quadrilateral its upright bounding box (undoable)", () => {
      editSelectedElement((node) => setElementLocations(node, [ownBox.x0, ownBox.y0, ownBox.x1, ownBox.y1], ownBox));
    }));
  }
  if (isAvailable("editing.ocr") && text != null && state.hasPageView && isLocationBlock(elementHeadLocations(el))) {
    const ocr = inspectorButton("READ FROM PAGE", "Read the text under this bbox with an in-browser vision model (Granite-Docling) and put it in the text box", () => ocrSelectedElement(ocr));
    actions.appendChild(ocr);
  }
  const threadId = itemFacet ? null : threadIdOf(el);
  if (threadId) {
    actions.appendChild(inspectorButton("− THREAD", `Dissolve thread ${threadId}: every fragment loses it (cross-references to it are kept)`, () => {
      editSelectedElement((node) => dissolveThread(threadIdOf(node)));
    }));
    actions.appendChild(inspectorButton("UNASSIGN THREAD", `Take this element out of thread ${threadId} (the other fragments keep it)`, () => {
      editSelectedElement(unassignFromThread);
    }));
  }
  if (tag === "ldiv" ? itemFacet || !isListItem(el) : DELETABLE_TYPES.has(tag)) {
    actions.appendChild(inspectorButton("DELETE", itemFacet ? "Delete the whole list item, including its text (undoable)" : "Delete the whole element, including its text and children (undoable)", () => {
      editSelectedElement(deleteElementAndTidy);
    }));
  }
  if (canDissolveParent(el)) {
    const parentTag = localName(el.parentElement);
    const what = ["list", "table", "index"].includes(parentTag)
      ? `its ${parentTag === "list" ? "items" : "cells"} become plain blocks`
      : "its content moves up one level";
    actions.appendChild(inspectorButton("− PARENT", `Dissolve the parent <${parentTag}>: ${what} (undoable)`, dissolveParentOfSelected));
  }
  if (actions.childElementCount) parts.push(actions);
  host.replaceChildren(...parts);
  host.hidden = false;
  if (Date.now() < focusInspectorTextUntil) host.querySelector("textarea")?.focus();
}


// --- Adding and removing elements ---

const DELETABLE_TYPES = new Set([...BBOX_BLOCK_TYPES].filter((t) => t !== "tabular"));

/** Whitespace used for an element's children, guessed from the surrounding markup. */
function childIndentOf(el) {
  const first = el.firstChild;
  const own = first?.nodeType === Node.TEXT_NODE ? first.nodeValue.match(/^\s*\n([ \t]*)$/)?.[1] : null;
  if (own != null) return own;
  const prev = el.previousSibling;
  const base = prev?.nodeType === Node.TEXT_NODE ? prev.nodeValue.match(/\n([ \t]*)$/)?.[1] ?? "" : "";
  return `${base}  `;
}

function locationNodes(doc, ns, coords, indent) {
  return coords.flatMap((v) => {
    const loc = doc.createElementNS(ns, "location");
    loc.setAttribute("value", String(v));
    return indent == null ? [loc] : [doc.createTextNode(`\n${indent}`), loc];
  });
}

/** Gives an element without a bbox its four <location> head children. */
function addBboxToElement(el, coords) {
  if (isVirtualUnit(el)) {
    const parent = el.parentNode;
    const ref = el.nextSibling;
    for (const node of locationNodes(el.ownerDocument, el.namespaceURI, coords, indentBefore(el))) parent.insertBefore(node, ref);
    return;
  }
  const indent = isInTextFlow(el) ? null : childIndentOf(el);
  const wasEmpty = !el.firstChild;
  const ref = el.childNodes[headEndIndex(el)] ?? null;
  for (const node of locationNodes(el.ownerDocument, el.namespaceURI, coords, indent)) el.insertBefore(node, ref);
  if (wasEmpty && indent != null) el.appendChild(el.ownerDocument.createTextNode(`\n${indent.slice(0, Math.max(0, indent.length - 2))}`));
}

function removeBboxFromElement(el) {
  if (isVirtualUnit(el)) {
    // A head without its four locations is no longer a head: whatever remains would read as body content.
    const r = virtualRange(el);
    for (const node of r.nodes.slice(r.idx + 1, r.headEnd)) node.remove();
    return;
  }
  for (const loc of elementHeadLocations(el)) {
    dropWhitespaceBefore(loc);
    loc.remove();
  }
}

function removeElementNode(el) {
  if (isVirtualUnit(el)) {
    const r = virtualRange(el);
    const doomed = r.nodes.slice(r.idx, r.end);
    const before = r.nodes[r.idx - 1];
    // Last item: keep the trailing whitespace (it closes the list) and drop the one before the token instead.
    if (!r.nodes[r.end] && doomed.length > 1 && isWhitespaceText(doomed[doomed.length - 1])) {
      doomed.pop();
      if (before && isWhitespaceText(before)) doomed.push(before);
    }
    for (const node of doomed) node.remove();
    return;
  }
  dropWhitespaceBefore(el);
  el.remove();
}

function selectedElement() {
  return selectedElementId ? state?.idToElement?.get(selectedElementId) ?? null : null;
}

/** Nearest element at or above `el` whose parent can hold sibling blocks (the root or a container). */
function blockSibling(el) {
  let node = el;
  while (node.parentElement && node.parentElement !== state.docRoot && !CHILD_CONTAINER_TYPES.has(localName(node.parentElement))) {
    node = node.parentElement;
  }
  return node;
}

/** True when `el` sits where a wrapper group is allowed (the root or a container). */
function canWrap(el) {
  const parent = el.parentElement;
  if (localName(el) === "marker") return false;
  return DELETABLE_TYPES.has(localName(el)) && !!parent && (parent === state.docRoot || CHILD_CONTAINER_TYPES.has(localName(parent)));
}

/** A list item: the <ldiv/> token together with everything that follows it up to the next item. */
function isListItem(el) {
  return localName(el) === "ldiv" && isVirtualUnit(el);
}

const ADD_KINDS = ["parent", "prev", "next", "child"];

function addButton(kind) {
  return { parent: els.addParentBtn, prev: els.addPrevBtn, next: els.addNextBtn, child: els.addChildBtn }[kind];
}

function syncAddButtons() {
  const show = !!editableEntry();
  const raw = !!markupEditor; // they draw on the page and edit visually: unavailable in Raw, but they keep their place
  const selected = selectedElement();
  const enabled = {
    parent: !!selected && canWrap(selected),
    prev: !!selected,
    next: true,
    child: !!selected && (CHILD_CONTAINER_TYPES.has(localName(selected)) || localName(selected) === "list" || isListItem(selected)),
  };
  if (els.addThreadBtn) {
    els.addThreadBtn.hidden = !show || !state.hasPageView;
    els.addThreadBtn.disabled = raw;
    els.addThreadBtn.classList.toggle("active", drawing?.kind === "thread");
  }
  if (els.pageEditBar) {
    els.pageEditBar.hidden = !show;
    els.pageEditBar.title = raw ? "Switch to Visual to add elements and threads" : "";
  }
  for (const kind of ADD_KINDS) {
    const btn = addButton(kind);
    if (!btn) continue;
    btn.hidden = !show;
    btn.disabled = raw || (!enabled[kind] && drawing?.kind !== kind);
    btn.classList.toggle("active", drawing?.kind === kind);
  }
}

function toggleAddElement(kind) {
  const was = drawing?.kind;
  cancelDrawing();
  if (was === kind) return;
  const selectedTag = selectedElement() ? localName(selectedElement()) : null;
  const asItem = selectedTag === "list" || selectedTag === "ldiv";
  const noun = asItem && (kind !== "child" || selectedTag === "list") ? "list item" : "element";
  const label = {
    parent: `Draw the box for the new wrapper around <${selectedTag}>`,
    prev: `Draw the box for the new ${noun} before the selection`,
    next: `Draw the box for the new ${noun} after the selection`,
    child: `Draw the box for the new ${noun} inside <${selectedTag}>`,
  }[kind];
  if (!state.hasPageView) {
    addElement(null, kind); // nothing to draw on: the element is created without a bbox
    return;
  }
  startDrawing(label, (coords) => addElement(coords, kind), kind, { skippable: true });
}

/** One list item in the flat form: <ldiv/> and, when drawn, a head with the bbox. The text is left empty. */
function listItemNodes(doc, ns, coords, indent) {
  const nodes = [doc.createElementNS(ns, "ldiv")];
  if (coords) nodes.push(...locationNodes(doc, ns, coords, indent));
  return nodes;
}

/** A block element of type `tag` with the given bbox, and no text. */
function newBlock(doc, ns, tag, coords, indent) {
  const created = doc.createElementNS(ns, tag);
  if (tag === "heading") created.setAttribute("level", "1");
  if (coords) {
    for (const node of locationNodes(doc, ns, coords, indent == null ? null : `${indent}  `)) created.appendChild(node);
  }
  if (created.firstChild && indent != null) created.appendChild(doc.createTextNode(`\n${indent}`));
  return created;
}

/** Adds two spaces to every line break of the element's markup, except inside whitespace-preserving <content>. */
function indentMarkup(el, extra = "  ") {
  for (const node of [...el.childNodes]) {
    if (node.nodeType === Node.TEXT_NODE) {
      node.nodeValue = node.nodeValue.replace(/\n([ \t]*)/g, `\n$1${extra}`);
    } else if (node.nodeType === Node.ELEMENT_NODE && localName(node) !== "content") {
      indentMarkup(node, extra);
    }
  }
}

/** Indentation of the line `el` starts on, read from the text before it (which may also hold the previous line's text). */
function indentBefore(el) {
  const prev = el?.previousSibling;
  return prev?.nodeType === Node.TEXT_NODE ? prev.nodeValue.match(/\n([ \t]*)$/)?.[1] ?? "  " : "  ";
}

/**
 * Makes the whitespace that ends `container` a node of its own and returns it (adding one when missing).
 * A parsed document merges it into the preceding text, so it has to be split off before inserting in front of it.
 */
function closingWhitespace(container, fallbackIndent) {
  const doc = container.ownerDocument;
  const last = container.lastChild;
  if (last?.nodeType === Node.TEXT_NODE) {
    const trailing = last.nodeValue.match(/\n[ \t]*$/)?.[0];
    if (trailing) {
      if (trailing.length === last.nodeValue.length) return last;
      last.nodeValue = last.nodeValue.slice(0, -trailing.length);
      return container.appendChild(doc.createTextNode(trailing));
    }
  }
  return container.appendChild(doc.createTextNode(`\n${fallbackIndent}`));
}

/** Where a new node goes after a list item's content: before its trailing whitespace, so that stays the separator. */
function itemInsertPoint(ldiv) {
  const r = virtualRange(ldiv);
  const last = r.nodes[r.end - 1];
  if (r.end - 1 > r.idx && last?.nodeType === Node.TEXT_NODE) {
    const trailing = last.nodeValue.match(/\n[ \t]*$/)?.[0];
    if (trailing) {
      if (trailing.length === last.nodeValue.length) return last;
      last.nodeValue = last.nodeValue.slice(0, -trailing.length);
      const ws = last.ownerDocument.createTextNode(trailing);
      last.parentNode.insertBefore(ws, last.nextSibling);
      return ws;
    }
  }
  return r.nodes[r.end] ?? null;
}

/**
 * Adds a new block with the drawn bbox relative to the selected element: `prev`/`next` as a sibling,
 * `child` as its last child, `parent` as a wrapper. New blocks are `<text>` (change the type in the inspector). On a list `child`
 * adds an item, and on a list item `prev`/`next` add items while `child` nests a new block inside it.
 * Without a selection `next` appends to the page.
 */
async function addElement(coords, kind) {
  if (!state || !editableEntry()) return;
  const root = state.docRoot;
  const doc = root.ownerDocument;
  const ns = root.namespaceURI;
  const pageIdx = state.currentPage - 1;
  const segment = state.segments[pageIdx] ?? [];
  const selected = selectedElement();
  const selectedIsItem = !!selected && localName(selected) === "ldiv" && isVirtualUnit(selected);
  /** Id of the new element once the page is re-parsed: ids follow document order within the page. */
  const idOf = (created, replaced = null, topIndex = 0) => {
    if (created.parentElement !== root && !replaced) return assignElementIds(segment).get(created);
    const list = replaced
      ? segment.map((n) => (n === replaced ? created : n))
      : [...segment.slice(0, topIndex), created, ...segment.slice(topIndex)];
    return assignElementIds(list).get(created);
  };
  let id;

  if (kind === "child" && selected && localName(selected) === "list") {
    const indent = childIndentOf(selected);
    const closing = closingWhitespace(selected, indent.slice(0, Math.max(0, indent.length - 2)));
    const nodes = listItemNodes(doc, ns, coords, indent);
    selected.insertBefore(doc.createTextNode(`\n${indent}`), closing);
    for (const node of nodes) selected.insertBefore(node, closing);
    id = idOf(nodes[0]);
  } else if (kind === "child" && selectedIsItem) {
    const indent = indentBefore(selected);
    const created = newBlock(doc, ns, "text", coords, indent);
    const point = itemInsertPoint(selected);
    selected.parentNode.insertBefore(doc.createTextNode(`\n${indent}`), point);
    selected.parentNode.insertBefore(created, point);
    id = idOf(created);
  } else if (kind === "child" && selected && isInTextFlow(selected)) {
    const created = newBlock(doc, ns, "text", coords, null);
    selected.appendChild(created);
    id = idOf(created);
  } else if (kind === "child" && selected) {
    const indent = childIndentOf(selected);
    const created = newBlock(doc, ns, "text", coords, indent);
    const closing = closingWhitespace(selected, indent.slice(0, Math.max(0, indent.length - 2)));
    selected.insertBefore(created, closing);
    selected.insertBefore(doc.createTextNode(`\n${indent}`), created);
    id = idOf(created);
  } else if (kind === "parent" && selected) {
    const indent = indentBefore(selected);
    const group = newBlock(doc, ns, "group", coords, indent);
    if (!group.lastChild || !isWhitespaceText(group.lastChild)) group.appendChild(doc.createTextNode(`\n${indent}`));
    const parent = selected.parentNode;
    parent.insertBefore(group, selected);
    group.insertBefore(selected, group.lastChild);
    group.insertBefore(doc.createTextNode(`\n${indent}  `), selected);
    indentMarkup(selected);
    id = idOf(group, selected);
  } else if ((kind === "prev" || kind === "next") && selectedIsItem) {
    const indent = indentBefore(selected);
    const parent = selected.parentNode;
    const nodes = listItemNodes(doc, ns, coords, indent);
    if (kind === "prev") {
      for (const node of nodes) parent.insertBefore(node, selected);
      parent.insertBefore(doc.createTextNode(`\n${indent}`), selected);
    } else {
      const point = itemInsertPoint(selected);
      parent.insertBefore(doc.createTextNode(`\n${indent}`), point);
      for (const node of nodes) parent.insertBefore(node, point);
    }
    id = idOf(nodes[0]);
  } else if ((kind === "prev" || kind === "next") && selected) {
    const anchor = blockSibling(selected);
    const parent = anchor.parentNode;
    const inFlow = isInTextFlow(anchor);
    const indent = indentBefore(anchor);
    const created = newBlock(doc, ns, "text", coords, inFlow ? null : indent);
    if (inFlow) {
      parent.insertBefore(created, kind === "prev" ? anchor : anchor.nextSibling);
    } else if (kind === "prev") {
      parent.insertBefore(created, anchor);
      parent.insertBefore(doc.createTextNode(`\n${indent}`), anchor);
    } else {
      const ref = anchor.nextSibling;
      parent.insertBefore(created, ref);
      parent.insertBefore(doc.createTextNode(`\n${indent}`), created);
      if (!ref) parent.appendChild(doc.createTextNode(`\n${parent === root ? "" : indent.slice(0, Math.max(0, indent.length - 2))}`));
    }
    id = idOf(created, null, segment.indexOf(anchor) + (kind === "next" ? 1 : 0));
  } else {
    const last = segment[segment.length - 1] ?? null;
    const indent = indentBefore(last);
    const created = newBlock(doc, ns, "text", coords, indent);
    const ref = last
      ? last.nextSibling
      : childElements(root).filter((el) => localName(el) === "page_break")[pageIdx] ?? null;
    root.insertBefore(created, ref);
    root.insertBefore(doc.createTextNode(`\n${indent}`), created);
    if (!ref) root.appendChild(doc.createTextNode("\n"));
    id = idOf(created, null, segment.length);
  }
  focusInspectorTextUntil = Date.now() + 2000; // the views re-render a few times while the page image reloads
  selectedFacet = "text";
  await commitMarkupText(serializeDocument(), { reselect: id });
}

// --- Drawing a rectangle on the page (new bbox or new element) ---

/** @type {{ label: string, kind: string | null, onDone: (coords: number[]) => void } | null} */
let drawing = null;
let focusInspectorTextUntil = 0;

function startDrawing(label, onDone, kind = null, { skippable = false, hint: hintText = null } = {}) {
  if (!state?.hasPageView || !editableEntry()) return;
  cancelDrawing();
  drawing = { label, onDone, kind };
  els.pagePane?.classList.add("drawing");
  const hint = document.createElement("div");
  hint.className = "draw-hint";
  hint.append(hintText ?? `${label}: drag on the page. Esc to cancel.`);
  if (skippable) {
    const skip = document.createElement("button");
    skip.type = "button";
    skip.textContent = "No bbox";
    skip.title = "Create the element without a bounding box";
    skip.addEventListener("click", () => {
      const done = drawing?.onDone;
      cancelDrawing();
      done?.(null);
    });
    hint.append(skip);
  }
  els.pagePane?.parentElement?.appendChild(hint);
  wireOverlayEditing();
  syncEditUi();
}

function cancelDrawing() {
  if (!drawing) return;
  drawing = null;
  els.pagePane?.classList.remove("drawing");
  els.pagePane?.parentElement?.querySelector(".draw-hint")?.remove();
  els.pagePane?.querySelector(".draw-rect, .draw-line")?.remove();
  markPendingThread();
  syncEditUi();
}

document.addEventListener("keydown", (e) => {
  if (e.key !== "Escape" || !drawing) return;
  e.preventDefault();
  e.stopPropagation();
  cancelDrawing();
}, true);

function beginDraw(e) {
  const svg = e.currentTarget;
  const img = livePageImg();
  const start = imageCoordsFromEvent(svg, e);
  if (e.button !== 0 || !img || !start) return;
  e.preventDefault();
  e.stopPropagation();
  svg.setPointerCapture(e.pointerId);
  const rect = document.createElementNS("http://www.w3.org/2000/svg", "rect");
  rect.setAttribute("class", "draw-rect");
  svg.appendChild(rect);
  const res = state.defaultResolution;
  const units = (p) => [
    Math.min(Math.max(Math.round((p.x / img.naturalWidth) * res.width), 0), res.width),
    Math.min(Math.max(Math.round((p.y / img.naturalHeight) * res.height), 0), res.height),
  ];
  const [sx, sy] = units(start);
  let coords = null;
  const onMove = (ev) => {
    const p = imageCoordsFromEvent(svg, ev);
    if (!p) return;
    const [ex, ey] = units(p);
    coords = [Math.min(sx, ex), Math.min(sy, ey), Math.max(sx, ex), Math.max(sy, ey)];
    const px = boxPixelRect({ x0: coords[0], y0: coords[1], x1: coords[2], y1: coords[3], resW: res.width, resH: res.height }, img);
    rect.setAttribute("x", String(px.x));
    rect.setAttribute("y", String(px.y));
    rect.setAttribute("width", String(px.w));
    rect.setAttribute("height", String(px.h));
  };
  const onUp = () => {
    svg.removeEventListener("pointermove", onMove);
    svg.removeEventListener("pointerup", onUp);
    svg.removeEventListener("pointercancel", onUp);
    rect.remove();
    pagePanSuppressClick = true;
    setTimeout(() => { pagePanSuppressClick = false; }, 0);
    if (!coords || coords[2] - coords[0] < 2 || coords[3] - coords[1] < 2) return; // too small: keep drawing
    const done = drawing?.onDone;
    cancelDrawing();
    done?.(coords);
  };
  svg.addEventListener("pointermove", onMove);
  svg.addEventListener("pointerup", onUp);
  svg.addEventListener("pointercancel", onUp);
}

function wireOverlayEditing() {
  const svg = liveOverlaySvg();
  if (!svg || svg.dataset.editWired || !editableEntry()) return;
  svg.dataset.editWired = "1";
  svg.addEventListener("pointerdown", onOverlayPointerDown);
}


// --- Threads: connect two bboxes so they continue one another (across columns or pages) ---

/** Head children that come after <thread> in the schema's element_head order. */
const AFTER_THREAD_TAGS = new Set(["xref", "href", "layer", "location", "caption", "description", "summary", "custom"]);

/** The element's head children, wherever they sit (inside it, or after the token for a virtual unit). */
function headElementsOf(el) {
  if (isVirtualUnit(el)) {
    const r = virtualRange(el);
    return isLocationBlock(r.locs) ? r.nodes.slice(r.idx + 1, r.headEnd).filter((n) => n.nodeType === Node.ELEMENT_NODE) : [];
  }
  return [...el.childNodes].slice(0, headEndIndex(el)).filter((n) => n.nodeType === Node.ELEMENT_NODE);
}

function threadIdOf(el) {
  const t = headElementsOf(el).find((n) => localName(n) === "thread");
  return t?.getAttribute("thread_id") ?? null;
}

/** Next unused thread id across the whole document (threads and the cross-references that point at them). */
function nextThreadId() {
  let max = 0;
  for (const node of state.docRoot.getElementsByTagName("*")) {
    if (!["thread", "xref"].includes(localName(node))) continue;
    const n = parseInt(node.getAttribute("thread_id") ?? "", 10);
    if (Number.isFinite(n)) max = Math.max(max, n);
  }
  return max + 1;
}

function addThreadTo(el, id) {
  const doc = el.ownerDocument;
  const thread = doc.createElementNS(el.namespaceURI, "thread");
  thread.setAttribute("thread_id", String(id));
  const ref = headElementsOf(el).find((n) => AFTER_THREAD_TAGS.has(localName(n))) ?? null;
  const parent = ref ? ref.parentNode : el;
  if (ref) {
    const ws = ref.previousSibling && isWhitespaceText(ref.previousSibling) ? ref.previousSibling : null;
    parent.insertBefore(thread, ref);
    if (ws) parent.insertBefore(ws.cloneNode(), ref);
  } else {
    const first = el.firstChild;
    if (!isInTextFlow(el)) el.insertBefore(doc.createTextNode(`\n${childIndentOf(el)}`), first);
    el.insertBefore(thread, first);
  }
}

/** Threads `a` and `b` per the rules: a fresh id if neither has one, the existing id if only one has, else nothing. */
async function connectThread(a, b) {
  const unthreadable = [a, b].find((el) => isVirtualUnit(el) && !headElementsOf(el).length);
  if (unthreadable) {
    setEditError("A list item or cell needs a bbox before it can be threaded.");
    return;
  }
  const ta = threadIdOf(a);
  const tb = threadIdOf(b);
  if (ta && tb) {
    setEditError(ta === tb ? `Already in thread ${ta}.` : "Both already belong to a thread: nothing to do.");
    return;
  }
  const id = ta ?? tb ?? nextThreadId();
  const keep = state.elementIds.get(b) ?? null; // ids are per page: only meaningful when b is on this page
  if (!ta) addThreadTo(a, id);
  if (!tb) addThreadTo(b, id);
  cancelDrawing();
  await commitMarkupText(serializeDocument(), { reselect: keep });
}

function toggleThread() {
  const was = drawing?.kind;
  cancelDrawing();
  if (was === "thread") return;
  startDrawing("Thread", null, "thread", {
    hint: "Thread: drag from one bbox to another, or click one bbox, then (after changing page if needed) another. Esc to cancel.",
  });
}

function markerOf(ldiv) {
  return childElements(ldiv).find((c) => localName(c) === "marker") ?? null;
}

/** Sets, changes or clears the marker (bullet, number, ...) held by an <ldiv>. */
function setMarker(ldiv, text) {
  const value = text.trim();
  const marker = markerOf(ldiv);
  if (!value) {
    if (marker && !childElements(marker).length) marker.remove();
    return;
  }
  const doc = ldiv.ownerDocument;
  const target = marker ?? ldiv.appendChild(doc.createElementNS(ldiv.namespaceURI, "marker"));
  target.replaceChildren(...textNodesFor(doc, value));
}

function removeNode(node) {
  dropWhitespaceBefore(node);
  node.remove();
}

/** Thread ids carried by an element or anything nested inside it. */
function threadIdsIn(el) {
  const own = isVirtualUnit(el) ? headElementsOf(el) : [...el.getElementsByTagName("thread")];
  return [...new Set(own.filter((n) => localName(n) === "thread").map((n) => n.getAttribute("thread_id")).filter(Boolean))];
}

/**
 * Tidies the threads an edit touched: a lone fragment that nothing cross-references loses its thread. A lone
 * fragment that is the target of an xref stays (a valid anchor), and xrefs are never removed, even when their
 * thread is gone: the schema allows them to dangle.
 */
function cleanupThreads(ids) {
  const all = (tag) => [...state.docRoot.getElementsByTagName(tag)];
  for (const id of ids) {
    const members = all("thread").filter((t) => t.getAttribute("thread_id") === id);
    const referenced = all("xref").some((x) => x.getAttribute("thread_id") === id);
    if (members.length === 1 && !referenced) removeNode(members[0]);
  }
}

/** Takes just this element out of its thread; the other fragments keep it. */
function unassignFromThread(el) {
  const ids = threadIdsIn(el);
  const t = headElementsOf(el).find((n) => localName(n) === "thread");
  if (t) removeNode(t);
  cleanupThreads(ids);
}

/** Deletes an element and tidies the threads it was part of. */
function deleteElementAndTidy(el) {
  const ids = threadIdsIn(el);
  removeElementNode(el);
  cleanupThreads(ids);
}

/** Removes the thread `id` from every fragment (cross-references to it are left alone). */
function dissolveThread(id) {
  for (const t of [...state.docRoot.getElementsByTagName("thread")]) {
    if (t.getAttribute("thread_id") === id) removeNode(t);
  }
  cleanupThreads([id]);
}

function elementAtImagePoint(img, point) {
  const hit = hitTestBoxes(state.currentBoxes, img, point.x, point.y);
  return hit ? state.idToElement.get(hit.elementId) ?? null : null;
}

function setDrawHint(text) {
  const hint = els.pagePane?.parentElement?.querySelector(".draw-hint");
  if (hint) hint.firstChild.textContent = text;
}

/** Marks the first end of a click-click thread on the page, when it is on this one. */
function markPendingThread() {
  els.pagePane?.querySelectorAll(".bbox.thread-pending").forEach((r) => r.classList.remove("thread-pending"));
  const pending = drawing?.pending;
  const id = pending ? state?.elementIds?.get(pending) : null;
  if (id) livePageView()?.querySelector(`.bbox[data-element-id="${id}"]`)?.classList.add("thread-pending");
}

function pickThreadEnd(el) {
  if (!drawing || !el) return;
  if (!drawing.pending) {
    drawing.pending = el;
    setDrawHint(`Thread: now click the bbox it continues in (you can change page first). Esc to cancel.`);
    markPendingThread();
    return;
  }
  const first = drawing.pending;
  if (first === el) return;
  drawing.pending = null;
  setDrawHint("Thread: drag from one bbox to another, or click one bbox, then (after changing page if needed) another. Esc to cancel.");
  connectThread(first, el);
}

function beginThreadDrag(e) {
  const svg = e.currentTarget;
  const img = livePageImg();
  const start = imageCoordsFromEvent(svg, e);
  if (e.button !== 0 || !img || !start) return;
  e.preventDefault();
  e.stopPropagation();
  svg.setPointerCapture(e.pointerId);
  const from = elementAtImagePoint(img, start);
  const line = document.createElementNS("http://www.w3.org/2000/svg", "line");
  line.setAttribute("class", "draw-line");
  line.setAttribute("x1", String(start.x));
  line.setAttribute("y1", String(start.y));
  line.setAttribute("x2", String(start.x));
  line.setAttribute("y2", String(start.y));
  svg.appendChild(line);
  const origin = { x: e.clientX, y: e.clientY };
  let moved = false;
  const onMove = (ev) => {
    const p = imageCoordsFromEvent(svg, ev);
    if (!p) return;
    moved = moved || Math.hypot(ev.clientX - origin.x, ev.clientY - origin.y) > 6;
    line.setAttribute("x2", String(p.x));
    line.setAttribute("y2", String(p.y));
  };
  const onUp = (ev) => {
    svg.removeEventListener("pointermove", onMove);
    svg.removeEventListener("pointerup", onUp);
    svg.removeEventListener("pointercancel", onUp);
    line.remove();
    pagePanSuppressClick = true;
    setTimeout(() => { pagePanSuppressClick = false; }, 0);
    if (!moved) {
      pickThreadEnd(from);
      return;
    }
    const end = imageCoordsFromEvent(svg, ev);
    const to = end ? elementAtImagePoint(img, end) : null;
    if (from && to && from !== to) {
      if (drawing) drawing.pending = null;
      connectThread(from, to);
    }
  };
  svg.addEventListener("pointermove", onMove);
  svg.addEventListener("pointerup", onUp);
  svg.addEventListener("pointercancel", onUp);
}


// --- Dissolving a parent: its content moves up one level ---

/** Parents that can be dissolved: containers of blocks, lists and tables (whose items and cells become blocks), and pictures. */
const DISSOLVABLE_PARENTS = new Set([...CHILD_CONTAINER_TYPES, "list", "table", "index", "picture"]);

function canDissolveParent(el) {
  const parent = el.parentElement;
  return !!parent && parent !== state.docRoot && DISSOLVABLE_PARENTS.has(localName(parent));
}

/** Removes up to two leading spaces from every line of an element's markup, except inside whitespace-preserving <content>. */
function dedentMarkup(el) {
  for (const node of [...el.childNodes]) {
    if (node.nodeType === Node.TEXT_NODE) node.nodeValue = node.nodeValue.replace(/\n {2}/g, "\n");
    else if (node.nodeType === Node.ELEMENT_NODE && localName(node) !== "content") dedentMarkup(node);
  }
}

const INHERITED_HEAD = new Set(["label", "thread", "xref", "href", "layer", "location"]);

/**
 * The blocks a unit stands for once it is no longer a list item or cell: blocks in its body move up as they are,
 * a <caption>-less run of text becomes a <text> that takes over the unit's head (layer, bbox, thread). A picture's
 * <src> is dropped and its <tabular> becomes a <table>. `unit` is { head: Element[], body: Node[] }.
 */
function blocksFromUnit(unit, doc, ns, indent) {
  const blocks = [];
  let head = unit.head.filter((h) => INHERITED_HEAD.has(localName(h)));
  let run = [];
  const flush = () => {
    if (run.some((n) => !isWhitespaceText(n))) {
      const text = doc.createElementNS(ns, "text");
      for (const h of head) {
        text.appendChild(doc.createTextNode(`\n${indent}  `));
        text.appendChild(h);
      }
      head = [];
      const first = run[0];
      const last = run[run.length - 1];
      if (first.nodeType === Node.TEXT_NODE) first.nodeValue = first.nodeValue.replace(/^\s+/, "");
      if (last.nodeType === Node.TEXT_NODE) last.nodeValue = last.nodeValue.replace(/\s+$/, "");
      text.appendChild(doc.createTextNode(`\n${indent}  `));
      for (const n of run) text.appendChild(n);
      text.appendChild(doc.createTextNode(`\n${indent}`));
      blocks.push(text);
    }
    run = [];
  };
  for (const n of unit.body) {
    const tag = n.nodeType === Node.ELEMENT_NODE ? localName(n) : null;
    if (tag === "src") continue;
    if (tag === "tabular") {
      flush();
      const table = doc.createElementNS(ns, "table");
      while (n.firstChild) table.appendChild(n.firstChild);
      dedentMarkup(table);
      blocks.push(table);
    } else if (tag && TOP_LEVEL_TYPES.has(tag)) {
      flush();
      dedentMarkup(n);
      blocks.push(n);
    } else {
      run.push(n);
    }
  }
  flush();
  return blocks;
}

/**
 * Replaces the parent of `el` by its content. Blocks inside it move up as they are. Text that sat directly in
 * the parent, in the parent itself or in a list item or table cell (a virtual <text>), becomes a <text> element
 * that takes over the head (layer, bbox, thread) it had. A caption in the parent's head becomes a <text> of its
 * own, a picture's chart data (<tabular>) becomes a <table>. The <ldiv/> and cell tokens, markers, the image
 * reference (<src>) and the rest of the parent's head (its bbox, description, summary) disappear.
 * Returns the node to select afterwards.
 */
function unwrapParent(el) {
  const parent = el.parentElement;
  const grand = parent.parentNode;
  const doc = parent.ownerDocument;
  const ns = parent.namespaceURI;
  const parentTag = localName(parent);
  const indent = indentBefore(parent);
  const nodes = [...parent.childNodes];
  const headEnd = headEndIndex(parent);
  const headIds = threadIdsIn(parent).filter((id) => headElementsOf(parent).some((n) => localName(n) === "thread" && n.getAttribute("thread_id") === id));

  const isToken = (n) => n.nodeType === Node.ELEMENT_NODE && (parentTag === "list" ? localName(n) === "ldiv" : isCellToken(localName(n)));
  const virtual = ["list", "table", "index"].includes(parentTag);

  // Units: a token with its head and body, or (without tokens) the parent's own head and body.
  /** @type {{ token: Element | null, head: Element[], body: Node[] }[]} */
  const units = [];
  if (virtual) {
    let i = headEnd;
    while (i < nodes.length) {
      if (!isToken(nodes[i])) {
        i += 1;
        continue;
      }
      const head = parseElementHeadAt(nodes, i + 1);
      const bodyStart = head ? head.nextIndex : i + 1;
      let end = bodyStart;
      while (end < nodes.length && !isToken(nodes[end])) end += 1;
      units.push({
        token: nodes[i],
        head: head ? nodes.slice(i + 1, head.nextIndex).filter((n) => n.nodeType === Node.ELEMENT_NODE) : [],
        body: nodes.slice(bodyStart, end),
      });
      i = end;
    }
  } else {
    units.push({
      token: null,
      head: nodes.slice(0, headEnd).filter((n) => n.nodeType === Node.ELEMENT_NODE),
      body: nodes.slice(headEnd),
    });
  }

  const out = [];
  const firstOf = new Map();
  // Captions of the parent become texts of their own, ahead of its content (as in the source).
  for (const caption of headElementsOf(parent).filter((n) => localName(n) === "caption")) {
    const text = doc.createElementNS(ns, "text");
    while (caption.firstChild) text.appendChild(caption.firstChild);
    dedentMarkup(text);
    out.push(text);
  }
  const note = (unit, node) => {
    out.push(node);
    if (!firstOf.has(unit)) firstOf.set(unit, node);
  };
  for (const unit of units) {
    for (const node of blocksFromUnit(unit, doc, ns, indent)) note(unit, node);
  }

  const ref = parent;
  out.forEach((node, i) => {
    if (i) grand.insertBefore(doc.createTextNode(`\n${indent}`), ref);
    grand.insertBefore(node, ref);
  });
  if (!out.length) {
    const prev = parent.previousSibling;
    if (prev && isWhitespaceText(prev)) prev.remove();
  }
  parent.remove();
  cleanupThreads(headIds);
  return (virtual && units.find((u) => u.token === el) && firstOf.get(units.find((u) => u.token === el))) || (out.includes(el) ? el : out[0] ?? null);
}

/** Id (on the current page) of a node that now sits somewhere on it, after the document was restructured. */
function idOnCurrentPage(node) {
  const root = state.docRoot;
  const segments = state.markupOnly
    ? [childElements(root).filter((e) => localName(e) !== "head")]
    : splitIntoSegments(root);
  return node ? assignElementIds(segments[state.currentPage - 1] ?? []).get(node) ?? null : null;
}

async function dissolveParentOfSelected() {
  const el = selectedElement();
  if (!el || !canDissolveParent(el)) return;
  const target = unwrapParent(el);
  const id = idOnCurrentPage(target);
  selectedFacet = "text";
  await commitMarkupText(serializeDocument(), { reselect: id });
}


// --- Reading order: drag an element in the source to a new place among its siblings ---

/** Parents that hold blocks in reading order: the document, containers and pictures. */
function holdsBlocks(parent) {
  return !!parent && (parent === state.docRoot || CHILD_CONTAINER_TYPES.has(localName(parent)) || localName(parent) === "picture");
}

/** What can be dragged: blocks sitting in the document, a container or a picture, and list items and table cells. */
function isMovable(el) {
  if (isVirtualUnit(el)) return true;
  return TOP_LEVEL_TYPES.has(localName(el)) && holdsBlocks(el.parentElement);
}

/**
 * True when `moved` may go `pos` (before / after / into) `target`. Blocks and units convert as they cross a
 * boundary: a unit dropped among blocks becomes a <text>, a block dropped among units becomes a wrapped item or cell.
 */
function canMoveTo(moved, target, pos) {
  if (!moved || !target || moved === target || xmlContains(target, moved)) return false;
  const movedUnit = isVirtualUnit(moved);
  const targetUnit = isVirtualUnit(target);
  const targetTag = localName(target);
  if (pos === "into") {
    if (targetTag === "list") return true;
    return !targetUnit && holdsBlocks(target) && target !== state.docRoot;
  }
  if (targetUnit) return !movedUnit || (localName(moved) === "ldiv") === (targetTag === "ldiv");
  return TOP_LEVEL_TYPES.has(targetTag) && holdsBlocks(target.parentElement);
}

/** Adds or removes `delta` spaces of indentation after every line break inside `node`, except in <content>. */
function shiftIndent(node, delta) {
  if (!delta) return;
  if (node.nodeType === Node.TEXT_NODE) {
    node.nodeValue = node.nodeValue.replace(/\n( *)/g, (m, spaces) => `\n${delta > 0 ? spaces + " ".repeat(delta) : spaces.slice(0, Math.max(0, spaces.length + delta))}`);
  } else if (node.nodeType === Node.ELEMENT_NODE && localName(node) !== "content") {
    for (const child of node.childNodes) shiftIndent(child, delta);
  }
}

/** Inserts `nodes` (blocks, or a unit's nodes) before/after `target` among its siblings, each on its own line. */
function insertBeside(target, pos, nodes) {
  const doc = target.ownerDocument;
  const parent = target.parentNode;
  const indent = indentBefore(target);
  if (isInTextFlow(target)) {
    const ref = pos === "before" ? target : target.nextSibling;
    for (const n of nodes) parent.insertBefore(n, ref);
    return indent;
  }
  if (pos === "before") {
    for (const n of nodes) {
      parent.insertBefore(n, target);
      parent.insertBefore(doc.createTextNode(`\n${indent}`), target);
    }
    return indent;
  }
  const unit = isVirtualUnit(target);
  const at = unit ? itemInsertPoint(target) : target.nextSibling;
  for (const n of nodes) {
    parent.insertBefore(doc.createTextNode(`\n${indent}`), at);
    parent.insertBefore(n, at);
  }
  if (!unit && !at) parent.appendChild(doc.createTextNode(`\n${parent === state.docRoot ? "" : indent.slice(0, Math.max(0, indent.length - 2))}`));
  return indent;
}

/** Appends `nodes` as the last children of `container`, each on its own line. */
function insertInto(container, nodes) {
  const doc = container.ownerDocument;
  const indent = childIndentOf(container);
  if (isInTextFlow(container)) {
    for (const n of nodes) container.appendChild(n);
    return indent;
  }
  const closing = closingWhitespace(container, indent.slice(0, Math.max(0, indent.length - 2)));
  for (const n of nodes) {
    container.insertBefore(doc.createTextNode(`\n${indent}`), closing);
    container.insertBefore(n, closing);
  }
  return indent;
}

/** Takes a block out of the document and re-indents it for a place `toIndent` deep (call after choosing the place). */
function detachBlock(el) {
  const fromIndent = indentBefore(el).length;
  removeNode(el);
  return fromIndent;
}

/** Takes a list item or table cell out of its list or table: its pieces, with the separators repaired. */
function detachUnit(token) {
  const isBoundary = localName(token) === "ldiv" ? (n) => localName(n) === "ldiv" : (n) => isCellToken(localName(n));
  const fromIndent = indentBefore(token).length;
  const point = itemInsertPoint(token); // splits off the unit's trailing whitespace, which stays behind as the separator
  const r = virtualRange(token);
  const nodes = [];
  for (let n = token; n && n !== point; n = n.nextSibling) {
    if (n !== token && n.nodeType === Node.ELEMENT_NODE && isBoundary(n)) break;
    nodes.push(n);
  }
  const head = isLocationBlock(r.locs) ? r.nodes.slice(r.idx + 1, r.headEnd).filter((n) => n.nodeType === Node.ELEMENT_NODE) : [];
  const body = nodes.slice(r.headEnd - r.idx);
  const before = token.previousSibling;
  for (const n of nodes) n.remove();
  if (before && isWhitespaceText(before)) {
    before.remove();
  } else if (before?.nodeType === Node.TEXT_NODE && point?.nodeType === Node.TEXT_NODE && point.parentNode) {
    // The previous unit's text ends in the whitespace that preceded this one: let the trailing one replace it.
    before.nodeValue = before.nodeValue.replace(/\n[ \t]*$/, point.nodeValue);
    point.remove();
  }
  return { nodes, head, body, fromIndent };
}

function shiftAll(nodes, delta) {
  for (const n of nodes) shiftIndent(n, delta);
}

/** A new empty list item or cell token of the kind `like` (an <ldiv/>, or a full cell for table targets). */
function newUnitToken(like) {
  return like.ownerDocument.createElementNS(like.namespaceURI, localName(like) === "ldiv" ? "ldiv" : "fcel");
}

/**
 * Moves `moved` before/after/into `target`, converting where the two differ in kind: a block among list items or
 * cells becomes a wrapped item or cell; a unit among blocks becomes a <text> (its token and marker dropped).
 */
function moveElement(moved, target, pos) {
  const doc = moved.ownerDocument;
  const ns = moved.namespaceURI;
  if (isVirtualUnit(moved)) {
    const { nodes, head, body, fromIndent } = detachUnit(moved);
    const intoList = pos === "into" && localName(target) === "list";
    const asUnit = intoList || (pos !== "into" && isVirtualUnit(target));
    if (asUnit) {
      if (intoList) {
        const indent = childIndentOf(target);
        shiftAll(nodes, indent.length - fromIndent);
        const closing = closingWhitespace(target, indent.slice(0, Math.max(0, indent.length - 2)));
        target.insertBefore(doc.createTextNode(`\n${indent}`), closing);
        for (const n of nodes) target.insertBefore(n, closing);
      } else if (pos === "before") {
        const indent = indentBefore(target);
        shiftAll(nodes, indent.length - fromIndent);
        for (const n of nodes) target.parentNode.insertBefore(n, target);
        target.parentNode.insertBefore(doc.createTextNode(`\n${indent}`), target);
      } else {
        const indent = indentBefore(target);
        shiftAll(nodes, indent.length - fromIndent);
        const at = itemInsertPoint(target);
        target.parentNode.insertBefore(doc.createTextNode(`\n${indent}`), at);
        for (const n of nodes) target.parentNode.insertBefore(n, at);
      }
      return moved;
    }
    const indent = pos === "into" ? childIndentOf(target) : indentBefore(target);
    const blocks = blocksFromUnit({ head, body }, doc, ns, indent);
    if (pos === "into") insertInto(target, blocks);
    else insertBeside(target, pos, blocks);
    return blocks[0] ?? null;
  }
  const fromIndent = detachBlock(moved);
  if (pos === "into" && localName(target) === "list") {
    const indent = childIndentOf(target);
    shiftIndent(moved, indent.length - fromIndent);
    insertInto(target, [doc.createElementNS(ns, "ldiv"), moved]);
    return moved;
  }
  if (pos === "into") {
    shiftIndent(moved, childIndentOf(target).length - fromIndent);
    insertInto(target, [moved]);
    return moved;
  }
  if (isVirtualUnit(target)) {
    // The block becomes the content of a new item or cell next to the target.
    const indent = indentBefore(target);
    shiftIndent(moved, indent.length - fromIndent);
    const token = newUnitToken(target);
    const parent = target.parentNode;
    if (pos === "before") {
      parent.insertBefore(token, target);
      parent.insertBefore(doc.createTextNode(`\n${indent}`), target);
      parent.insertBefore(moved, target);
      parent.insertBefore(doc.createTextNode(`\n${indent}`), target);
    } else {
      const at = itemInsertPoint(target);
      for (const n of [doc.createTextNode(`\n${indent}`), token, doc.createTextNode(`\n${indent}`), moved]) parent.insertBefore(n, at);
    }
    return moved;
  }
  shiftIndent(moved, indentBefore(target).length - fromIndent);
  insertBeside(target, pos, [moved]);
  return moved;
}

async function moveElementTo(moved, target, pos) {
  if (!canMoveTo(moved, target, pos)) return;
  const stillUnit = isVirtualUnit(moved) && (pos === "into" ? localName(target) === "list" : isVirtualUnit(target));
  const focus = moveElement(moved, target, pos);
  selectedFacet = stillUnit && localName(moved) === "ldiv" ? "item" : "text";
  await commitMarkupText(serializeDocument(), { reselect: focus ? idOnCurrentPage(focus) : null });
}

/**
 * Scrolls the source pane while a drag is held near (or beyond) its top or bottom edge, however long that takes, so
 * an element can be carried across a long document. Returns a function that stops it.
 */
function startDragAutoscroll() {
  const pane = els.markupPane;
  if (!pane) return () => {};
  const EDGE = 64;
  let pointer = null;
  let frame = 0;
  const track = (e) => {
    pointer = { x: e.clientX, y: e.clientY };
  };
  const tick = () => {
    if (pointer) {
      const rect = pane.getBoundingClientRect();
      // Beyond the pane (e.g. over the header above it) counts as the fastest speed in that direction.
      const inColumn = pointer.x >= rect.left - 40 && pointer.x <= rect.right + 40;
      if (inColumn) {
        const intoTop = rect.top + EDGE - pointer.y;
        const intoBottom = pointer.y - (rect.bottom - EDGE);
        if (intoTop > 0) pane.scrollTop -= 4 + Math.min(1, intoTop / EDGE) * 28;
        else if (intoBottom > 0) pane.scrollTop += 4 + Math.min(1, intoBottom / EDGE) * 28;
      }
    }
    frame = requestAnimationFrame(tick);
  };
  document.addEventListener("dragover", track, true);
  frame = requestAnimationFrame(tick);
  return () => {
    document.removeEventListener("dragover", track, true);
    cancelAnimationFrame(frame);
  };
}

/** Makes the source's movable rows draggable and handles dropping them before, after or into other rows. */
function wireMarkupDrag(root) {
  // Rows are dragged by an explicit grip on their first line, so that dragging never competes with selecting text.
  // The ghost <text> shown under a list item or cell stands for the same unit as its token: either grip moves it.
  for (const row of root.querySelectorAll(".markup-el[data-element-id]")) {
    const el = state.idToElement?.get(row.getAttribute("data-element-id"));
    const line = row.querySelector(":scope > .markup-line");
    if (!el || !line || !isMovable(el)) continue;
    const handle = document.createElement("span");
    handle.className = "markup-drag-handle";
    handle.textContent = "⋮⋮";
    handle.title = "Drag to change the reading order";
    handle.setAttribute("aria-hidden", "true");
    line.appendChild(handle);
  }
  root.classList.add("has-grips"); // reserves a lane at the left of every line
  const lockRows = () => {
    root.querySelectorAll('.markup-el[draggable="true"]').forEach((row) => {
      row.draggable = false;
    });
  };
  root.addEventListener("mousedown", (e) => {
    const handle = e.target.closest?.(".markup-drag-handle");
    if (!handle || e.button !== 0 || markupEditor) return;
    lockRows();
    handle.closest(".markup-el").draggable = true;
    document.addEventListener("mouseup", lockRows, { once: true });
  });
  /** @type {Element | null} */
  let moved = null;
  let stopAutoscroll = () => {};
  const clear = () => {
    lockRows();
    stopAutoscroll();
    stopAutoscroll = () => {};
    root.querySelectorAll(".drop-before, .drop-after, .drop-into, .dragging").forEach((n) => n.classList.remove("drop-before", "drop-after", "drop-into", "dragging"));
  };
  /**
   * Where the pointer would drop. Starting from the innermost row under it (rows that are not valid targets, such as a
   * marker or a location, defer to the element around them). For an element that can take children:
   * - the top quarter of its opening tag is before it, the lower half of its closing tag is after it,
   *   and everywhere else on it, including its body, is into it;
   * - an element with nothing unfolded splits its single line in thirds instead.
   * For one that cannot, the upper half is before it and the lower half after it.
   */
  const place = (e) => {
    if (!moved) return null;
    let row = e.target.closest?.(".markup-el[data-element-id]") ?? null;
    while (row) {
      const target = state.idToElement?.get(row.getAttribute("data-element-id"));
      if (target) {
        const ghost = row.classList.contains("markup-el-virtual-text");
        const open = row.querySelector(":scope > .markup-line")?.getBoundingClientRect();
        const close = row.querySelector(":scope > .markup-fold-body > .markup-line")?.getBoundingClientRect();
        const whole = row.getBoundingClientRect();
        const canInto = !ghost && canMoveTo(moved, target, "into");
        const y = e.clientY;
        let pos = "after";
        if (!ghost && open) {
          const unfolded = !!close && !row.classList.contains("markup-collapsed");
          if (canInto && unfolded) {
            pos = y < open.top + open.height * 0.25 ? "before" : close && y >= close.top + close.height * 0.5 ? "after" : "into";
          } else if (canInto) {
            const f = (y - open.top) / open.height;
            pos = f < 0.3 ? "before" : f < 0.7 ? "into" : "after";
          } else {
            pos = y < whole.top + whole.height / 2 ? "before" : "after";
          }
        }
        if (canMoveTo(moved, target, pos)) return { row, target, pos };
      }
      row = row.parentElement?.closest(".markup-el[data-element-id]") ?? null;
    }
    return null;
  };
  root.addEventListener("dragstart", (e) => {
    const row = e.target.closest?.('.markup-el[draggable="true"]');
    moved = row ? state.idToElement?.get(row.getAttribute("data-element-id")) ?? null : null;
    if (!moved || markupEditor) {
      e.preventDefault();
      return;
    }
    e.dataTransfer.effectAllowed = "move";
    e.dataTransfer.setData("text/plain", row.getAttribute("data-element-id"));
    e.stopPropagation();
    row.classList.add("dragging");
    stopAutoscroll();
    stopAutoscroll = startDragAutoscroll();
  });
  root.addEventListener("dragover", (e) => {
    const spot = place(e);
    root.querySelectorAll(".drop-before, .drop-after, .drop-into").forEach((n) => n.classList.remove("drop-before", "drop-after", "drop-into"));
    if (!spot) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
    spot.row.classList.add(`drop-${spot.pos}`);
  });
  root.addEventListener("drop", (e) => {
    const spot = place(e);
    const dragged = moved;
    clear();
    moved = null;
    if (!spot || !dragged) return;
    e.preventDefault();
    moveElementTo(dragged, spot.target, spot.pos);
  });
  root.addEventListener("dragend", () => {
    clear();
    moved = null;
  });
}

// --- Bbox editing on the page overlay (no free move: it is too easy to do by accident) ---
//
// An upright box is resized by its sides and corners, as before; dragging a corner with Alt (Option) held frees that
// corner and makes the box a quadrilateral. A quadrilateral's corners each move on their own, but never so that it
// stops being strictly convex and clockwise; its corners may leave the page. Either is turned around its centre by the
// round handle off its top edge (Shift snaps to 15°), which makes a box a quadrilateral too.

const HANDLE_CURSORS = { nw: "nwse-resize", se: "nwse-resize", ne: "nesw-resize", sw: "nesw-resize", n: "ns-resize", s: "ns-resize", e: "ew-resize", w: "ew-resize" };
const BOX_CORNER_INDEX = { nw: 0, ne: 1, se: 2, sw: 3 };
const SVG_NS = "http://www.w3.org/2000/svg";

function syncBboxHandles() {
  const svg = liveOverlaySvg();
  svg?.querySelector(".bbox-handles")?.remove();
  if (!svg || !selectedElementId || markupEditor || !editableEntry()) return;
  const el = state.idToElement?.get(selectedElementId);
  const box = state.currentBoxes?.find((b) => b.elementId === selectedElementId);
  const img = livePageImg();
  if (!el || !box || !img || !isLocationBlock(elementHeadLocations(el))) return;
  if (isListItem(el) && selectedFacet === "item") return; // the bbox belongs to the item's text
  const group = document.createElementNS(SVG_NS, "g");
  group.setAttribute("class", "bbox-handles");
  svg.appendChild(group);
  drawBboxHandles(group, box, img);
}

/** Image pixels per screen pixel times `px`: a size that stays the same on screen, whatever the zoom. */
function screenSize(img, px) {
  return px * (img.naturalWidth / (img.getBoundingClientRect().width || img.naturalWidth));
}

function quadToPixels(quad, box, img) {
  return quad.map(([x, y]) => [(x / box.resW) * img.naturalWidth, (y / box.resH) * img.naturalHeight]);
}

function quadFromPixels(pts, box, img) {
  return pts.map(([x, y]) => [Math.round((x / img.naturalWidth) * box.resW), Math.round((y / img.naturalHeight) * box.resH)]);
}

/**
 * Where the rotate handle sits: off the middle of the top edge (first to second corner), away from the inside;
 * off the bottom edge instead when that would leave the page (the overlay clips it), else just inside the top edge.
 */
function rotateHandlePos(pts, size, img) {
  const off = size * 3;
  const fits = ([x, y]) => x >= size && y >= size && x <= img.naturalWidth - size && y <= img.naturalHeight - size;
  const offEdge = ([ax, ay], [bx, by], sign) => {
    const len = Math.hypot(bx - ax, by - ay) || 1;
    const mid = [(ax + bx) / 2, (ay + by) / 2];
    return { mid, pos: [mid[0] + sign * ((by - ay) / len) * off, mid[1] - sign * ((bx - ax) / len) * off] };
  };
  const candidates = [offEdge(pts[0], pts[1], 1), offEdge(pts[2], pts[3], 1), offEdge(pts[0], pts[1], -1)];
  return candidates.find((c) => fits(c.pos)) ?? candidates[0];
}

/** Gives a handle a hover hint, shown by the viewer's own tooltip (see initQuickHints). */
function withHint(node, text) {
  node.dataset.hint = text;
  return node;
}

function drawBboxHandles(group, box, img) {
  group.replaceChildren();
  const size = screenSize(img, BBOX_HANDLE_SCREEN_PX);
  const quad = box.quad ?? boxCorners(box);
  const pts = quadToPixels(quad, box, img);
  const { mid, pos } = rotateHandlePos(pts, size, img);
  const stem = document.createElementNS(SVG_NS, "line");
  stem.setAttribute("class", "bbox-handle-stem");
  stem.setAttribute("x1", String(mid[0]));
  stem.setAttribute("y1", String(mid[1]));
  stem.setAttribute("x2", String(pos[0]));
  stem.setAttribute("y2", String(pos[1]));
  group.appendChild(stem);
  if (box.quad) {
    const outline = document.createElementNS(SVG_NS, "polygon");
    outline.setAttribute("class", "bbox-handle-outline");
    outline.setAttribute("points", pts.map((p) => p.join(",")).join(" "));
    group.appendChild(outline);
    pts.forEach(([x, y], i) => {
      const c = document.createElementNS(SVG_NS, "rect");
      c.setAttribute("class", `bbox-handle${i === 0 ? " bbox-handle-start" : ""}`);
      c.setAttribute("data-handle", `c${i}`);
      c.setAttribute("x", String(x - size / 2));
      c.setAttribute("y", String(y - size / 2));
      c.setAttribute("width", String(size));
      c.setAttribute("height", String(size));
      c.style.cursor = "move";
      group.appendChild(withHint(c, i === 0 ? "Drag to move this corner, where the content starts" : "Drag to move this corner"));
    });
  } else {
    const { x, y, w, h } = boxPixelRect(box, img);
    const at = {
      nw: [x, y], n: [x + w / 2, y], ne: [x + w, y], e: [x + w, y + h / 2],
      se: [x + w, y + h], s: [x + w / 2, y + h], sw: [x, y + h], w: [x, y + h / 2],
    };
    for (const name of BBOX_HANDLES) {
      const r = document.createElementNS(SVG_NS, "rect");
      r.setAttribute("class", "bbox-handle");
      r.setAttribute("data-handle", name);
      r.setAttribute("x", String(at[name][0] - size / 2));
      r.setAttribute("y", String(at[name][1] - size / 2));
      r.setAttribute("width", String(size));
      r.setAttribute("height", String(size));
      r.style.cursor = HANDLE_CURSORS[name];
      group.appendChild(withHint(r, name.length === 2 ? "Drag to resize · Alt/⌥-drag to move this corner on its own" : "Drag to resize"));
    }
  }
  const rot = document.createElementNS(SVG_NS, "circle");
  rot.setAttribute("class", "bbox-handle bbox-handle-rotate");
  rot.setAttribute("data-handle", "rotate");
  rot.setAttribute("cx", String(pos[0]));
  rot.setAttribute("cy", String(pos[1]));
  rot.setAttribute("r", String(size / 2));
  group.appendChild(withHint(rot, "Drag to rotate · Shift snaps to 15°"));
}

function onOverlayPointerDown(e) {
  if (drawing) {
    if (drawing.kind === "thread") beginThreadDrag(e);
    else beginDraw(e);
    return;
  }
  if (e.button !== 0 || !selectedElementId || markupEditor) return;
  const svg = e.currentTarget;
  const img = livePageImg();
  const box = state.currentBoxes?.find((b) => b.elementId === selectedElementId);
  if (!img || !box) return;
  const mode = e.target.closest?.(".bbox-handle")?.getAttribute("data-handle");
  const start = imageCoordsFromEvent(svg, e);
  if (!mode || !start) return;
  e.preventDefault();
  e.stopPropagation();
  svg.setPointerCapture(e.pointerId);

  // A corner dragged with Alt, or a turn, makes an upright box a quadrilateral.
  const cornerOfBox = BOX_CORNER_INDEX[mode];
  const asQuad = Boolean(box.quad) || mode === "rotate" || (e.altKey && cornerOfBox != null);
  if (asQuad) beginQuadDrag(svg, img, box, mode.startsWith("c") ? Number(mode.slice(1)) : cornerOfBox ?? "rotate", start);
  else beginBoxResize(svg, img, box, mode, start);
}

/** Hides the element's own outline (and start tick) on the overlay while the handles draw it where it goes. */
function hideOwnOutline(svg) {
  const own = [...svg.querySelectorAll(`.bbox[data-element-id="${selectedElementId}"]`)];
  for (const n of own) n.style.visibility = "hidden";
  return own;
}

function endOverlayDrag(svg, onMove, onUp) {
  svg.removeEventListener("pointermove", onMove);
  svg.removeEventListener("pointerup", onUp);
  svg.removeEventListener("pointercancel", onUp);
  pagePanSuppressClick = true; // the click that follows a drag must not re-select
  setTimeout(() => { pagePanSuppressClick = false; }, 0);
}

function beginBoxResize(svg, img, box, mode, start) {
  const orig = { x0: box.x0, y0: box.y0, x1: box.x1, y1: box.y1 };
  const rect = svg.querySelector(`rect.bbox[data-element-id="${selectedElementId}"]`);
  const group = svg.querySelector(".bbox-handles");
  const live = { ...box };
  let moved = false;

  const onMove = (ev) => {
    const p = imageCoordsFromEvent(svg, ev);
    if (!p) return;
    const du = Math.round(((p.x - start.x) / img.naturalWidth) * box.resW);
    const dv = Math.round(((p.y - start.y) / img.naturalHeight) * box.resH);
    let { x0, y0, x1, y1 } = orig;
    if (mode.includes("w")) x0 = Math.min(Math.max(x0 + du, 0), x1 - 1);
    if (mode.includes("e")) x1 = Math.max(Math.min(x1 + du, box.resW), x0 + 1);
    if (mode.includes("n")) y0 = Math.min(Math.max(y0 + dv, 0), y1 - 1);
    if (mode.includes("s")) y1 = Math.max(Math.min(y1 + dv, box.resH), y0 + 1);
    Object.assign(live, { x0, y0, x1, y1 });
    moved = x0 !== orig.x0 || y0 !== orig.y0 || x1 !== orig.x1 || y1 !== orig.y1;
    const px = boxPixelRect(live, img);
    if (rect) {
      rect.setAttribute("x", String(px.x));
      rect.setAttribute("y", String(px.y));
      rect.setAttribute("width", String(Math.max(px.w, 1)));
      rect.setAttribute("height", String(Math.max(px.h, 1)));
    }
    if (group) drawBboxHandles(group, live, img);
  };
  const onUp = () => {
    endOverlayDrag(svg, onMove, onUp);
    if (moved) editSelectedElement((el) => setElementLocations(el, [live.x0, live.y0, live.x1, live.y1], box));
  };
  svg.addEventListener("pointermove", onMove);
  svg.addEventListener("pointerup", onUp);
  svg.addEventListener("pointercancel", onUp);
}

/** Drags one corner (`what` its index) or turns the whole (`what` "rotate"), keeping it strictly convex and clockwise. */
function beginQuadDrag(svg, img, box, what, start) {
  const origQuad = box.quad ?? boxCorners(box);
  const origPts = quadToPixels(origQuad, box, img);
  const centre = [origPts.reduce((a, p) => a + p[0], 0) / 4, origPts.reduce((a, p) => a + p[1], 0) / 4];
  const startAngle = Math.atan2(start.y - centre[1], start.x - centre[0]);
  const edgeAngle = Math.atan2(origPts[1][1] - origPts[0][1], origPts[1][0] - origPts[0][0]);
  const group = svg.querySelector(".bbox-handles");
  const own = hideOwnOutline(svg);
  const live = { ...box, quad: origQuad };
  let moved = false;
  if (what === "rotate") svg.classList.add("is-rotating"); // the turning cursor stays for the whole drag

  const onMove = (ev) => {
    const p = imageCoordsFromEvent(svg, ev);
    if (!p) return;
    let pts;
    if (what === "rotate") {
      let turn = Math.atan2(p.y - centre[1], p.x - centre[0]) - startAngle;
      if (ev.shiftKey) {
        // Snap where the top edge (first to second corner) ends up, not the turn itself, to 15° steps.
        const step = Math.PI / 12;
        turn = Math.round((edgeAngle + turn) / step) * step - edgeAngle;
      }
      const [cos, sin] = [Math.cos(turn), Math.sin(turn)];
      pts = origPts.map(([x, y]) => [
        centre[0] + (x - centre[0]) * cos - (y - centre[1]) * sin,
        centre[1] + (x - centre[0]) * sin + (y - centre[1]) * cos,
      ]);
    } else {
      pts = origPts.map((pt, i) => (i === what ? [pt[0] + p.x - start.x, pt[1] + p.y - start.y] : pt));
    }
    const quad = quadFromPixels(pts, box, img);
    if (!isConvexClockwise(quad, box)) return; // stays where it last was valid
    live.quad = quad;
    moved = quad.some((c, i) => c[0] !== origQuad[i][0] || c[1] !== origQuad[i][1]);
    if (group) drawBboxHandles(group, live, img);
  };
  const onUp = () => {
    endOverlayDrag(svg, onMove, onUp);
    svg.classList.remove("is-rotating");
    if (moved) editSelectedElement((el) => setElementQuad(el, live.quad, box));
    else for (const n of own) n.style.visibility = "";
  };
  svg.addEventListener("pointermove", onMove);
  svg.addEventListener("pointerup", onUp);
  svg.addEventListener("pointercancel", onUp);
}

// --- OCR of a bbox with Granite-Docling, in the browser (WebGPU), via ocr-worker.mjs ---

const OCR_DOWNLOAD_NOTE = "Reading text from the page runs the Granite-Docling vision model (258M parameters) in your browser on WebGPU.\n\nThe first use downloads about 1.2 GB of model weights from Hugging Face (cached afterwards). Nothing from your document leaves the browser.\n\nContinue?";

/** @type {Worker | null} */
let ocrWorker = null;
let ocrSeq = 0;
let ocrModelUsed = false;
let ocrBusy = false;
/** @type {Map<number, { resolve: (text: string) => void, reject: (err: Error) => void, onProgress: (percent: number | null) => void }>} */
const ocrPending = new Map();

function ocrRequest(pixels, width, height, prompt, onProgress) {
  if (!ocrWorker) {
    ocrWorker = new Worker("ocr-worker.mjs", { type: "module" });
    ocrWorker.addEventListener("message", (e) => {
      const { id, type, ...rest } = e.data;
      const pending = ocrPending.get(id);
      if (!pending) return;
      if (type === "progress" || type === "reading") {
        pending.onProgress(type === "reading" ? null : rest.percent);
        return;
      }
      ocrPending.delete(id);
      if (type === "result") pending.resolve(rest.text);
      else pending.reject(new Error(rest.message));
    });
    ocrWorker.addEventListener("error", (e) => {
      e.preventDefault();
      for (const pending of ocrPending.values()) pending.reject(new Error("The OCR worker failed to start."));
      ocrPending.clear();
      ocrWorker?.terminate();
      ocrWorker = null;
    });
  }
  const id = ++ocrSeq;
  return new Promise((resolve, reject) => {
    ocrPending.set(id, { resolve, reject, onProgress });
    ocrWorker.postMessage({ id, pixels, width, height, prompt }, [pixels]);
  });
}

/**
 * True when the model weights are already in the browser's cache (Transformers.js keeps what it downloads in the
 * Cache API under "transformers-cache"), so nothing needs to be downloaded and the warning can be skipped.
 */
async function ocrModelCached() {
  try {
    if (!("caches" in window) || !(await caches.has("transformers-cache"))) return false;
    const urls = (await (await caches.open("transformers-cache")).keys()).map((request) => request.url);
    return ["vision_encoder", "decoder_model_merged"].every((part) =>
      urls.some((url) => url.includes("granite-docling-258M-ONNX") && url.includes(part) && url.includes("onnx_data")));
  } catch {
    return false; // when in doubt, ask
  }
}

/**
 * The page image as pixels, at most `maxSide` on its longer side (the model is trained on page-sized input), with
 * everything outside the bbox painted white: the model keeps the page's proportions and the box's position, but
 * cannot read anything else, so it stays within the selection even when it ignores the location in its prompt.
 */
function maskedPagePixels(img, box, maxSide = 1536) {
  const scale = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(img.naturalWidth * scale);
  canvas.height = Math.round(img.naturalHeight * scale);
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  const { x, y, w, h } = boxPixelRect(box, img);
  const pad = Math.min(8, Math.max(2, Math.round(h * 0.1))); // a sliver of margin so glyphs at the edge are not cut
  const sx = Math.max(0, Math.floor(x - pad));
  const sy = Math.max(0, Math.floor(y - pad));
  const sw = Math.min(img.naturalWidth - sx, Math.ceil(w + 2 * pad));
  const sh = Math.min(img.naturalHeight - sy, Math.ceil(h + 2 * pad));
  ctx.drawImage(img, sx, sy, sw, sh, sx * scale, sy * scale, sw * scale, sh * scale);
  return { pixels: ctx.getImageData(0, 0, canvas.width, canvas.height).data.buffer, width: canvas.width, height: canvas.height };
}

/** The model's instruction to read one region: locations on its 500 x 500 grid, as <loc_N> tokens. */
function ocrRegionPrompt(box) {
  const loc = (v, res) => `<loc_${Math.min(500, Math.max(0, Math.round((v / res) * 500)))}>`;
  return `OCR the text in a specific location: ${loc(box.x0, box.resW)}${loc(box.y0, box.resH)}${loc(box.x1, box.resW)}${loc(box.y1, box.resH)}`;
}

/** DocTags output (`<text><loc_1>…<loc_4>Hello</text>`) as plain text; line breaks are kept only when asked. */
function docTagsToText(raw, keepLines) {
  const text = raw
    .replace(/<\|[^|>]*\|>/g, "")
    .replace(/<loc_\d+>/g, "")
    .replace(/<[a-z_0-9]*$/, "") // a tag cut off by the token limit
    .replace(/<\/[a-z_0-9]+>/g, "\n")
    .replace(/<[a-z_0-9]+>/g, "")
    .trim();
  return keepLines ? text.replace(/\n{2,}/g, "\n") : text.replace(/\s+/g, " ");
}

/** Reads the text under the selected element's bbox and applies it to the element (undoable, saved with the rest). */
async function ocrSelectedElement(button) {
  const el = selectedElement();
  const box = el ? state.currentBoxes?.find((b) => b.elementId === selectedElementId) : null;
  const img = livePageImg();
  const id = selectedElementId;
  if (!el || !box || !img || ocrBusy) return;
  if (!navigator.gpu) {
    setEditError("Reading text from the page needs WebGPU, which this browser does not offer.");
    return;
  }
  if (!ocrModelUsed && !(await ocrModelCached()) && !confirm(OCR_DOWNLOAD_NOTE)) return;
  ocrBusy = true;
  const label = button.textContent;
  button.disabled = true;
  button.textContent = "Loading model…";
  setEditError(null);
  try {
    const { pixels, width, height } = maskedPagePixels(img, box);
    const raw = await ocrRequest(pixels, width, height, ocrRegionPrompt(box), (percent) => {
      button.textContent = percent == null ? "Reading…" : `Loading model ${percent}%`;
    });
    ocrModelUsed = true;
    const text = docTagsToText(raw, localName(el) === "code");
    if (!text) {
      setEditError("The model found no text in this box.");
    } else if (state?.idToElement?.get(id) !== el) {
      setEditError("The document changed while the text was being read: the result was dropped.");
    } else {
      // The user may have selected something else meanwhile: apply to the element that was read, keep their selection.
      setPlainText(el, text);
      const serialized = serializeDocument();
      if (serialized !== state.markupXml) await commitMarkupText(serialized, { reselect: selectedElementId });
    }
  } catch (err) {
    setEditError(`Could not read the text: ${err.message}`);
  } finally {
    ocrBusy = false;
    if (button.isConnected) {
      button.disabled = false;
      button.textContent = label;
    }
  }
}

// --- XSD validation (libxml2 compiled to WASM, run in validator-worker.mjs) ---

const DOCLANG_NS_CLARK = `{${DOCLANG_NS}}`;
/** @type {Worker | null} */
let validatorWorker = null;
let validatorRequestSeq = 0;
/** @type {Map<number, (result: object) => void>} */
const validatorPending = new Map();

function failPendingValidations(message) {
  for (const resolve of validatorPending.values()) resolve({ ok: false, error: message });
  validatorPending.clear();
}

/** @returns {Promise<{ ok: true, issues: object[], schemaVersion: string | null } | { ok: false, error: string }>} */
function requestValidation(markup) {
  if (!validatorWorker) {
    // A unique URL: even a hard reload can leave a cached worker script running, and that one its cached schema list.
    validatorWorker = new Worker(`validator-worker.mjs?t=${Date.now()}`, { type: "module" });
    validatorWorker.addEventListener("message", (e) => {
      const { id, ...result } = e.data;
      validatorPending.get(id)?.(result);
      validatorPending.delete(id);
    });
    validatorWorker.addEventListener("error", (e) => {
      e.preventDefault();
      validatorWorker?.terminate();
      validatorWorker = null;
      failPendingValidations(e.message || "The validator could not be loaded.");
    });
  }
  const id = ++validatorRequestSeq;
  return new Promise((resolve) => {
    validatorPending.set(id, resolve);
    validatorWorker.postMessage({ id, markup });
  });
}

/** Archive parts beyond what the markup defines (spec, Annex B): page images past its pages, media past its tracks. */
function archiveIssues(docState) {
  const issues = [];
  const report = (part, limit, unit) => issues.push({
    kind: "archive",
    message: `${part} is out of bounds: the markup defines ${limit} ${unit}${limit === 1 ? "" : "s"}`,
    line: null,
    col: null,
    xpath: null,
  });
  for (const page of [...docState.pageImages.keys()].sort((a, b) => a - b)) {
    if (page > docState.pageCount) report(`pages/${page}.*`, docState.pageCount, "page");
  }
  let trackCount = 0;
  walkElements(childElements(docState.docRoot), (el) => {
    if (localName(el) === "track") trackCount += 1;
  });
  for (const path of docState.assetUrls.keys()) {
    const ordinal = path.match(/^(?:audio|video)\/(\d+)\./)?.[1];
    if (ordinal && Number(ordinal) > trackCount) report(path, trackCount, "track");
  }
  return issues;
}

/** @param {{ quiet?: boolean }} [opts] quiet: the last result stays up until this one is in */
async function validateActiveDocument({ quiet = false } = {}) {
  const entry = fileCatalog[activeFileIndex];
  if (!entry || !state || entry.playing) return;
  if (quiet) {
    entry.validationPanelOpen ??= !els.validationPanel?.hidden; // the badge tells: the panel must not open while typing
  } else {
    entry.validation = { status: "running" };
    renderValidationUi(entry);
  }
  const fromArchive = archiveIssues(state);
  const xml = state.markupXml;
  const result = await requestValidation(xml);
  if (fileCatalog[activeFileIndex] === entry && state?.markupXml !== xml) return; // the text has moved on: a later run reports
  const issues = result.ok ? [...result.issues, ...fromArchive] : [];
  entry.validation = result.ok
    ? { status: issues.length ? "invalid" : "valid", issues, schemaVersion: result.schemaVersion, versionAssumed: !!result.versionAssumed }
    : { status: "error", error: result.error };
  if (fileCatalog[activeFileIndex] === entry) renderValidationUi(entry);
}

async function onValidateClick() {
  const entry = fileCatalog[activeFileIndex];
  if (!entry) return;
  const status = validationShown(entry).status;
  if (status === "running" || status === "paused") return;
  if (status === "idle" || status === "error") {
    await validateActiveDocument();
    if (fileCatalog[activeFileIndex] === entry) setValidationPanelOpen(true);
    return;
  }
  setValidationPanelOpen(els.validationPanel?.hidden ?? false);
}

/** Called whenever the active document changes; each document is validated once, on first open. */
function syncValidationForActiveDocument() {
  const entry = fileCatalog[activeFileIndex];
  if (!entry || !state) {
    setValidationPanelOpen(false);
    renderValidationUi(null);
    return;
  }
  renderValidationUi(entry);
  // A live document is validated once its host says it is complete, not at every step of being written.
  const live = liveSource(entry);
  if (!entry.validation && (!live || live.complete)) validateActiveDocument();
}

/** Opens/closes the results panel at the user's request; remembered per file. */
function setValidationPanelOpen(open) {
  const entry = fileCatalog[activeFileIndex];
  if (entry) entry.validationPanelOpen = open;
  applyValidationPanelOpen(open);
}

function applyValidationPanelOpen(open) {
  if (!els.validationPanel || !els.validateBtn) return;
  els.validationPanel.hidden = !open;
  els.validateBtn.setAttribute("aria-expanded", String(open));
}

const VALIDATE_BTN_LABELS = {
  idle: "Validate XSD",
  running: "Validating…",
  valid: "XSD",
  error: "Validation failed",
  malformed: "Not well-formed",
  paused: "Validation paused",
};

/** The validation result shown for a file: its own, or, while the stream demo plays into it, none (paused). */
function validationShown(entry) {
  const playing = entry?.playing;
  if (playing) return playing.malformed ? { status: "malformed", error: playing.malformed } : { status: "paused" };
  return entry?.validation ?? { status: "idle" };
}

function renderValidationUi(entry) {
  const btn = els.validateBtn;
  if (!btn) return;
  const v = validationShown(entry);
  btn.dataset.status = v.status;
  btn.disabled = v.status === "running" || v.status === "paused";
  // "XSD <version>", plus the issue count when there are issues; the colour says valid or not.
  // A document that declares no version is validated against the latest: "(assumed)" tells the two apart.
  const xsd = `XSD${v.schemaVersion ? ` ${v.schemaVersion}` : ""}${v.versionAssumed ? " (assumed)" : ""}`;
  const schema = `DocLang XSD${v.schemaVersion ? ` ${v.schemaVersion}` : ""}${v.versionAssumed ? " (no version declared, so the latest was assumed)" : ""}`;
  const countOf = (n, what) => `${n} ${what}${n === 1 ? "" : "s"}`;
  const archiveCount = v.issues?.filter((issue) => issue.kind === "archive").length ?? 0;
  const xsdCount = (v.issues?.length ?? 0) - archiveCount;
  const issueCounts = [xsdCount && countOf(xsdCount, "issue"), archiveCount && countOf(archiveCount, "archive issue")].filter(Boolean);
  btn.textContent = v.status === "valid" ? xsd
    : v.status === "invalid" ? [xsd, ...issueCounts].join(" · ")
    : VALIDATE_BTN_LABELS[v.status];
  btn.title = v.status === "malformed"
    ? `${v.error}. Shown: the last version that was well-formed`
    : v.status === "paused"
    ? "Validation is paused while the stream demo plays"
    : v.status === "idle" || v.status === "error"
    ? "Validate against the DocLang XSD"
    : v.status === "valid"
      ? `Valid against ${schema}. Click for details`
      : "Show validation results";

  if (!els.validationSummary || !els.validationIssues) return;
  if (v.status === "valid") {
    els.validationSummary.textContent = `Valid against ${schema}`;
  } else if (v.status === "invalid") {
    const againstSchema = xsdCount ? `${countOf(xsdCount, "issue")} against ${schema}` : `Valid against ${schema}`;
    els.validationSummary.textContent = archiveCount ? `${againstSchema}; ${countOf(archiveCount, "archive issue")}` : againstSchema;
  } else if (v.status === "error") {
    els.validationSummary.textContent = `Could not validate: ${v.error}`;
  } else if (v.status === "malformed") {
    els.validationSummary.textContent = `${v.error}. Shown: the last version that was well-formed`;
  } else {
    els.validationSummary.textContent = "";
  }
  els.validationIssues.replaceChildren(...(v.status === "invalid" ? v.issues.map(buildValidationIssueItem) : []));
  els.validationPanel?.setAttribute("data-status", v.status);
  // Issues are shown expanded unless the user closed them for this file.
  const hasResult = ["valid", "invalid", "error", "malformed"].includes(v.status);
  applyValidationPanelOpen(hasResult && (entry.validationPanelOpen ?? v.status === "invalid"));
}

function buildValidationIssueItem(issue) {
  const li = document.createElement("li");
  const target = issue.xpath ? resolveNodePath(state?.docRoot?.ownerDocument, issue.xpath) : null;
  const navigable = target && pageHostElement(target);
  const row = document.createElement(navigable ? "button" : "div");
  row.className = "validation-issue";
  if (navigable) {
    row.type = "button";
    row.title = "Show in document";
    row.addEventListener("click", () => revealElement(target));
  }
  const loc = document.createElement("span");
  loc.className = "validation-issue-loc";
  loc.textContent = issue.line ? `Line ${issue.line}` : issue.kind === "archive" ? "Archive" : issue.kind === "policy" || issue.kind === "version" ? "Document" : "—";
  const msg = document.createElement("span");
  msg.className = "validation-issue-msg";
  msg.textContent = issue.message.replaceAll(DOCLANG_NS_CLARK, "");
  row.append(loc, msg);
  li.appendChild(row);
  return li;
}

/**
 * Resolves a libxml2 node path (xmlGetNodePath, e.g. "/*\/*[5]/*[2]" or "/*\/p:foo") against a DOM.
 * Steps use XPath positional semantics; unresolvable steps stop at the deepest ancestor found.
 * @returns {Element | null}
 */
function resolveNodePath(doc, path) {
  if (!doc) return null;
  /** @type {Document | Element} */
  let node = doc;
  for (const step of path.split("/").slice(1)) {
    const m = /^([^[\]@()]+)(?:\[(\d+)\])?$/.exec(step);
    if (!m) break;
    const [, name, index] = m;
    const candidates = [...node.children].filter((el) => name === "*" || el.nodeName === name);
    const next = candidates[(index ? Number(index) : 1) - 1];
    if (!next) break;
    node = next;
  }
  return node.nodeType === Node.ELEMENT_NODE ? node : null;
}

/** Nearest ancestor-or-self that is rendered on some page (content in <head> is not). */
function pageHostElement(el) {
  let cur = el;
  while (cur && !state?.elementPageByEl.has(cur)) cur = cur.parentElement;
  return cur;
}

function revealElement(el) {
  const target = pageHostElement(el);
  if (!target) return;
  const page = state.elementPageByEl.get(target);
  if (page !== state.currentPage) {
    // Page view re-applies this once its image (and overlay) is ready.
    if (state.hasPageView) state.pendingSelectElement = target;
    goToPage(page);
  }
  const id = findElementIdOnPage(target);
  if (id) selectElement(id);
}

function setDocumentOpen(open, { markupOnly = false } = {}) {
  document.body.classList.toggle("viewer-loaded", open);
  document.body.classList.toggle("markup-only", open && markupOnly);
  if (els.pageNav) els.pageNav.hidden = !open || markupOnly;
  if (els.layoutNav) els.layoutNav.hidden = !open;
  updateBboxNavButtons();
  syncToolbarPaneCheckboxes();
  applyPaneLayout();
  syncTokenLensControls();
}

function applyReadingLayerClasses(root) {
  root.classList.toggle("show-reading-furniture", showReadingFurniture);
  root.classList.toggle("show-reading-background", showReadingBackground);
  root.classList.toggle("show-reading-bboxes", showReadingBboxes);
}

function syncReadingLayerVisibility() {
  for (const root of els.renderedPane?.querySelectorAll(".rendered-doc, .paged-canvas") ?? []) applyReadingLayerClasses(root);
}

function closeAllSettings() {
  setPageSettingsOpen(false);
  setReadingSettingsOpen(false);
}

function resetPageZoom() {
  pageZoomPercent = PAGE_ZOOM_DEFAULT;
  if (els.pageZoom) {
    els.pageZoom.value = String(PAGE_ZOOM_DEFAULT);
    els.pageZoom.setAttribute("aria-valuenow", String(PAGE_ZOOM_DEFAULT));
  }
  updatePageZoomResetButton();
  const port = pageViewScrollPane();
  // The continuous stream keeps its place (the layout keeps the centre of the view where it is).
  if (port && !pageStream) {
    port.scrollLeft = 0;
    port.scrollTop = 0;
  }
  refreshPageViewLayout();
}

function updatePageZoomResetButton() {
  if (!els.pageZoomReset) return;
  els.pageZoomReset.textContent = `${pageZoomPercent}%`;
  els.pageZoomReset.disabled = pageZoomPercent === PAGE_ZOOM_DEFAULT;
}

function resetViewer() {
  setDemoLoading(false);
  stopEditing({ render: false });
  stopTokenReplay();
  tokenLayer = null;
  clearFileCatalog();
  filePaneUserToggled = false;
  selectedElementId = null;
  pagePanDrag = null;
  pagePanSuppressClick = false;
  resetPageZoom();
  setDocLabel(null);
  setDocumentOpen(false);
  document.body.classList.remove("has-page-view");
  closeAllSettings();
  setToolbarOptionsOpen(false);
  syncValidationForActiveDocument();
  if (els.markupPane) els.markupPane.innerHTML = "";
  if (els.renderedPane) els.renderedPane.innerHTML = "";
  if (els.pagePane) els.pagePane.innerHTML = "";
  pageStream = null;
  setPageIndicator(1, 1);
  if (els.btnFirst) els.btnFirst.disabled = true;
  if (els.btnPrev) els.btnPrev.disabled = true;
  if (els.btnNext) els.btnNext.disabled = true;
  if (els.filePane) els.filePane.replaceChildren();
  updateFileView();
  applyPaneLayout();
}

function setPageViewVisible(visible) {
  document.body.classList.toggle("has-page-view", visible);
  syncPagePaneControls();
  syncToolbarPaneCheckboxes();
  if (!visible) setPageSettingsOpen(false);
  applyPaneLayout();
  syncLayoutSubtoggles();
}

function syncTokenLensControls() {
  const open = isAvailable("tokens") && !!state && document.body.classList.contains("viewer-loaded");
  if (els.tokenBar) els.tokenBar.hidden = !open || !tokensShown();
  if (els.tokenNav) els.tokenNav.hidden = !open || !tokensShown();
  // Heatmap, counts and reveal draw on page images.
  syncTokenBar();
}

function syncPagePaneControls() {
  const pageVisible = isPaneVisible("page");
  if (els.settingsToggle) els.settingsToggle.hidden = !pageVisible;
  if (els.pageZoomLabel) els.pageZoomLabel.hidden = !pageVisible;
  if (pageVisible) syncPageZoomRange();
  if (els.pagePane) els.pagePane.tabIndex = pageVisible ? 0 : -1;
}

function setPageSettingsOpen(open) {
  pageSettingsOpen = open;
  if (els.pageSettingsLayer) els.pageSettingsLayer.hidden = !open;
  if (els.settingsToggle) els.settingsToggle.setAttribute("aria-expanded", String(open));
}

function setReadingSettingsOpen(open) {
  readingSettingsOpen = open;
  if (els.readingSettingsLayer) els.readingSettingsLayer.hidden = !open;
  if (els.readingSettingsToggle) els.readingSettingsToggle.setAttribute("aria-expanded", String(open));
}

function syncLayoutSubtoggles() {
  const layoutEnabled = Boolean(state?.hasPageView && showAllBboxes);
  for (const label of [
    els.showLayoutBadgesLabel,
    els.layoutLayersLabel,
    els.layoutTypesLabel,
    ...(els.layoutTypesFields?.querySelectorAll("label.settings-option") ?? []),
    els.showLayoutBodyLabel,
    els.showLayoutFurnitureLabel,
    els.showLayoutBackgroundLabel,
    els.showFragmentLinksLabel,
    els.showCaptionLinksLabel,
    els.showXrefLinksLabel,
    els.showKeyValueLinksLabel,
    els.showReadingOrderLabel,
  ]) {
    if (!label) continue;
    label.classList.toggle("settings-option-disabled", !layoutEnabled);
    const input = label.querySelector("input");
    if (input) input.disabled = !layoutEnabled;
  }

  collapseDisabledArrowFields();
}

function paneDef(key) {
  const defs = {
    file: { key: "file", el: els.paneFile, canShow: () => fileCatalog.length > 0 },
    page: { key: "page", el: els.panePageView, canShow: () => Boolean(state?.hasPageView) },
    markup: { key: "markup", el: els.paneMarkup, canShow: () => Boolean(state) },
    reading: { key: "reading", el: els.paneReading, canShow: () => Boolean(state) },
  };
  return defs[key];
}

function isPaneAvailable(key) {
  const def = paneDef(key);
  return def?.canShow() ?? false;
}

function isPaneVisible(key) {
  if (!isPaneAvailable(key)) return false;
  return Boolean(userPaneVisible[key]);
}

function visiblePaneKeys() {
  return PANE_KEYS.filter((key) => isPaneVisible(key));
}

/** The narrowest a content pane gets side by side, whether by dragging a splitter or by narrowing the window. */
function paneMinWidthPx() {
  return cssLengthPx("--pane-min-width", 160);
}

function filePaneFitWidthPx() {
  return cssLengthPx("--file-pane-fit-width", 108);
}

/** A length custom property of the root, in pixels. */
function cssLengthPx(name, fallback) {
  const probe = document.createElement("div");
  probe.style.cssText = `position:absolute;visibility:hidden;width:var(${name});`;
  document.documentElement.appendChild(probe);
  const px = probe.getBoundingClientRect().width;
  probe.remove();
  return Math.ceil(px) || fallback;
}

/** Files on the left or right: as wide as its thumbnails need, or narrower with the names only. */
function resolvedFilePaneWidthPx() {
  return fileNamesOnly() ? cssLengthPx("--file-pane-names-width", 120) : filePaneFitWidthPx();
}

function contentPaneFrWeights(keys) {
  const contentKeys = keys.filter((key) => key !== "file");
  const weights = contentKeys.map((key) => paneRatios[paneRatioIndex(key)]);
  const sum = weights.reduce((a, b) => a + b, 0) || contentKeys.length;
  return weights.map((weight) => weight / sum);
}

function paneRatioIndex(key) {
  return PANE_KEYS.indexOf(key);
}

function normalizePaneRatios() {
  const sum = paneRatios.reduce((a, b) => a + b, 0);
  if (sum <= 0) {
    paneRatios = [...DEFAULT_PANE_RATIOS];
    return;
  }
  paneRatios = paneRatios.map((r) => r / sum);
}

function visiblePaneRatios(keys) {
  const weights = keys.map((key) => paneRatios[paneRatioIndex(key)]);
  const sum = weights.reduce((a, b) => a + b, 0) || keys.length;
  return weights.map((w) => w / sum);
}

/**
 * A host picks what the viewer shows by URL, e.g. `?panes=markup,preview&preview=paged&markup=tokens`: the panes (from
 * files, original, markup, preview), for this visit only (the stored layout is left as it is), and how the Preview and
 * the DocLang pane start (paged or flowing; visual, raw or tokens), until the user picks: their choice wins.
 */
function urlPaneKeys() {
  const raw = new URLSearchParams(location.search).get("panes");
  const keys = raw?.split(",").map((name) => name.trim()).filter((name) => Object.hasOwn(URL_PANE_NAMES, name)).map((name) => URL_PANE_NAMES[name]) ?? [];
  return keys.length ? keys : null;
}

function urlReadingLayoutMode() {
  const name = new URLSearchParams(location.search).get("preview");
  return name && Object.hasOwn(URL_READING_NAMES, name) ? URL_READING_NAMES[name] : null;
}

/** `?markup=visual|raw|tokens`: the DocLang pane's view to start in, until the user picks one. */
function urlMarkupView() {
  const name = new URLSearchParams(location.search).get("markup");
  return ["visual", "raw", "tokens"].includes(name) ? name : null;
}

/** `?header=hide`: the page embedding the viewer brings its own chrome, so the viewer's header goes. */
function applyUrlHeader() {
  if (new URLSearchParams(location.search).get("header") === "hide") document.body.classList.add("header-hidden");
}

function loadLayoutPrefs() {
  loadStoredLayoutPrefs();
  const keys = urlPaneKeys();
  if (keys) {
    for (const key of PANE_KEYS) userPaneVisible[key] = keys.includes(key);
    filePaneUserToggled = true;
  }
}

function loadStoredLayoutPrefs() {
  try {
    const raw = localStorage.getItem(LAYOUT_STORAGE_KEY);
    if (!raw) return;
    const data = JSON.parse(raw);
    if (data?.visible && typeof data.visible === "object") {
      for (const key of PANE_KEYS) {
        if (typeof data.visible[key] === "boolean") userPaneVisible[key] = data.visible[key];
      }
      if (typeof data.visible.file === "boolean") filePaneUserToggled = true;
    }
    if (Array.isArray(data?.ratios)) {
      const valid = data.ratios.every((n) => typeof n === "number" && n > 0);
      if (valid && data.ratios.length === 4) {
        paneRatios = [...data.ratios];
        normalizePaneRatios();
      } else if (valid && data.ratios.length === 3) {
        paneRatios = [1, ...data.ratios];
        normalizePaneRatios();
      }
    }
    if (FILE_PANE_PLACEMENTS.includes(data?.filePanePlacement)) filePanePlacement = data.filePanePlacement;
    for (const orientation of ["row", "column"]) {
      if (typeof data?.fileNamesOnly?.[orientation] === "boolean") fileNamesOnlyBy[orientation] = data.fileNamesOnly[orientation];
    }
  } catch {
    /* ignore invalid stored layout */
  }
}

function saveLayoutPrefs() {
  if (urlPaneKeys()) return;
  try {
    localStorage.setItem(
      LAYOUT_STORAGE_KEY,
      JSON.stringify({ visible: userPaneVisible, ratios: paneRatios, filePanePlacement, fileNamesOnly: fileNamesOnlyBy }),
    );
  } catch {
    /* ignore quota / private mode */
  }
}

function loadOverlayPrefs() {
  try {
    const raw = localStorage.getItem(OVERLAY_PREFS_STORAGE_KEY);
    if (!raw) return;
    const data = JSON.parse(raw);
    if (!data || typeof data !== "object") return;
    for (const [key, acc] of Object.entries(OVERLAY_PREF_ACCESSORS)) {
      if (typeof data[key] === "boolean") acc.set(data[key]);
    }
    if (Array.isArray(data.hiddenTypes)) {
      hiddenOverlayTypes = new Set(data.hiddenTypes.filter((t) => OVERLAY_TYPE_FILTERS.includes(t)));
    }
  } catch {
    /* ignore invalid stored overlay prefs */
  }
}

function persistOverlayPrefs() {
  try {
    const data = {};
    for (const [key, acc] of Object.entries(OVERLAY_PREF_ACCESSORS)) data[key] = acc.get();
    data.hiddenTypes = [...hiddenOverlayTypes];
    localStorage.setItem(OVERLAY_PREFS_STORAGE_KEY, JSON.stringify(data));
  } catch {
    /* ignore quota / private mode */
  }
}

/** Push restored overlay-pref flags onto their checkboxes so the panel matches. */
function syncOverlayPrefControls() {
  for (const acc of Object.values(OVERLAY_PREF_ACCESSORS)) {
    const el = acc.el();
    if (el) el.checked = acc.get();
  }
  for (const input of els.layoutTypesFields?.querySelectorAll("input[data-overlay-type]") ?? []) {
    input.checked = !hiddenOverlayTypes.has(input.dataset.overlayType);
  }
  syncSelectAllToggles();
}

/** Checkboxes governed by a select-all toggle: everything inside that group's `arrow-fields-<group>` panel. */
function selectAllGroupInputs(group) {
  return [...(document.getElementById(`arrow-fields-${group}`)?.querySelectorAll('input[type="checkbox"]') ?? [])];
}

/** Check or uncheck every member of a select-all group, firing each member's own change handling. */
function setSelectAllGroup(group, checked) {
  for (const input of selectAllGroupInputs(group)) {
    if (input.checked === checked) continue;
    input.checked = checked;
    input.dispatchEvent(new Event("change", { bubbles: true }));
  }
}

/** Reflect each group's members on its select-all toggle: checked (all), unchecked (none) or indeterminate. */
function syncSelectAllToggles() {
  for (const toggle of els.pageSettingsPanel?.querySelectorAll("input[data-select-all]") ?? []) {
    const inputs = selectAllGroupInputs(toggle.dataset.selectAll);
    const checkedCount = inputs.filter((i) => i.checked).length;
    toggle.checked = inputs.length > 0 && checkedCount === inputs.length;
    toggle.indeterminate = checkedCount > 0 && checkedCount < inputs.length;
  }
}

/**
 * Populate the Overlays → Types panel with one checkbox per filterable element type.
 * Container types (picture, table, index) also get an indented "Contents" checkbox
 * (`#show-<type>-contents`) toggling the boxes nested inside them, independent of the
 * container's own box.
 */
function buildOverlayTypeControls(fields) {
  if (!fields) return;
  const makeOption = (className, text, configure) => {
    const label = document.createElement("label");
    label.className = className;
    const input = document.createElement("input");
    input.type = "checkbox";
    configure(input, label);
    const span = document.createElement("span");
    span.textContent = text;
    label.append(input, span);
    return label;
  };
  for (const type of OVERLAY_TYPE_FILTERS) {
    const cell = document.createElement("div");
    cell.className = "overlay-type-cell";
    const name = type.replace(/_/g, " ");
    cell.appendChild(
      makeOption("settings-option settings-option-sub", name.charAt(0).toUpperCase() + name.slice(1), (input) => {
        input.checked = true;
        input.dataset.overlayType = type;
      }),
    );
    if (OVERLAY_TYPES_WITH_CONTENTS.has(type)) {
      cell.appendChild(
        makeOption("settings-option settings-option-sub settings-option-contents", "Contents", (input) => {
          input.id = `show-${type}-contents`;
        }),
      );
    }
    fields.appendChild(cell);
  }
}

/** Overlay type filter key for an element: virtual-text units count as "text", tabular as "table". */
function overlayTypeOf(el) {
  if (isVirtualTextOverlayUnit(el)) return "text";
  const tag = localName(el);
  return tag === "tabular" ? "table" : tag;
}

/** Restore every overlay toggle to its built-in default, then persist and re-render. */
function resetOverlayPrefs() {
  for (const acc of Object.values(OVERLAY_PREF_ACCESSORS)) acc.set(acc.def);
  hiddenOverlayTypes = new Set();
  syncOverlayPrefControls();
  persistOverlayPrefs();
  syncLayoutSubtoggles();
  if (state) renderPage(state.currentPage);
}

function initTheme() {
  try {
    const stored = localStorage.getItem(THEME_STORAGE_KEY);
    if (THEMES.includes(stored)) themePref = stored;
  } catch {
    /* storage not accessible */
  }
  els.themeToggle?.addEventListener("click", (e) => {
    const choice = e.target.closest("[data-theme-choice]")?.dataset.themeChoice;
    if (!THEMES.includes(choice) || choice === themePref) return;
    themePref = choice;
    try {
      localStorage.setItem(THEME_STORAGE_KEY, themePref);
    } catch {
      /* ignore quota / private mode */
    }
    applyTheme();
  });
  systemDarkQuery.addEventListener("change", () => {
    if (themePref === "system") applyTheme();
  });
  applyTheme();
}

/** Sets the resolved theme on the root and refreshes what was coloured from the theme in JS. */
function applyTheme() {
  for (const btn of els.themeToggle?.querySelectorAll("[data-theme-choice]") ?? []) {
    btn.setAttribute("aria-pressed", String(btn.dataset.themeChoice === themePref));
  }
  const theme = hostTheme ?? (themePref === "system" ? (systemDarkQuery.matches ? "dark" : "light") : themePref);
  if (document.documentElement.dataset.theme === theme) return;
  document.documentElement.dataset.theme = theme;
  populateArrowStyleControls();
  refreshArrowMarkers();
  const bboxColor = els.readingBboxFields?.querySelector('[data-reading-bbox="color"]');
  if (bboxColor && !readingBboxStyle.color) {
    bboxColor.value = toHexColor(getComputedStyle(document.documentElement).getPropertyValue("--accent"));
  }
}

function loadHotkeysPref() {
  try {
    hotkeysEnabled = localStorage.getItem(HOTKEYS_STORAGE_KEY) !== "false"; // on unless switched off
  } catch {
    /* ignore invalid stored hotkeys pref */
  }
  if (els.toggleHotkeys) els.toggleHotkeys.checked = hotkeysEnabled;
}

function persistHotkeysPref() {
  try {
    localStorage.setItem(HOTKEYS_STORAGE_KEY, String(hotkeysEnabled));
  } catch {
    /* ignore quota / private mode */
  }
}

function loadReadingLayoutMode() {
  // The URL's is how it starts; the user's own choice, once made, wins (an embedding page sets the URL at every load).
  readingLayoutMode = urlReadingLayoutMode() ?? readingLayoutMode;
  try {
    const stored = localStorage.getItem(READING_LAYOUT_MODE_STORAGE_KEY);
    if (stored === "paged" || stored === "pageless") readingLayoutMode = stored;
  } catch {
    /* ignore invalid stored reading-layout-mode pref */
  }
}

function persistReadingLayoutMode() {
  try {
    localStorage.setItem(READING_LAYOUT_MODE_STORAGE_KEY, readingLayoutMode);
  } catch {
    /* ignore quota / private mode */
  }
}

// Paged layout is drawn over the page image, so it needs one; the stored
// preference is kept and applies again to the next document that has images.
function effectiveReadingLayoutMode() {
  return readingLayoutMode === "paged" && state?.hasPageView !== false ? "paged" : "pageless";
}

function syncReadingLayoutButtons() {
  const paged = effectiveReadingLayoutMode() === "paged";
  if (els.readingLayoutPagedBtn) els.readingLayoutPagedBtn.disabled = state?.hasPageView === false;
  if (els.readingLayoutPagelessBtn) els.readingLayoutPagelessBtn.setAttribute("aria-pressed", String(!paged));
  if (els.readingLayoutPagedBtn) els.readingLayoutPagedBtn.setAttribute("aria-pressed", String(paged));
  // Only the Paged layout draws boxes; the choice is kept for when it is back.
  if (els.showReadingBboxes) els.showReadingBboxes.disabled = !paged;
  els.showReadingBboxesLabel?.classList.toggle("settings-option-disabled", !paged);
  // Crops come out of the page image: without one the option has nothing to do, and is kept for the next document.
  if (els.cropPictures) els.cropPictures.disabled = state?.hasPageView === false;
  els.cropPicturesLabel?.classList.toggle("settings-option-disabled", state?.hasPageView === false);
}

function setReadingLayoutMode(mode) {
  if (mode === "paged" && state?.hasPageView === false) return;
  if (mode === readingLayoutMode) return;
  readingLayoutMode = mode;
  persistReadingLayoutMode();
  syncReadingLayoutButtons();
  if (state?.currentSegment) {
    renderReadingPane(state.currentSegment, state.elementIds, state.currentBoxes, state.defaultResolution);
  }
}

function resetPaneLayout() {
  filePaneUserToggled = false;
  userPaneVisible = {
    file: defaultFilePaneVisible(),
    page: true,
    markup: true,
    reading: true,
  };
  paneRatios = [...DEFAULT_PANE_RATIOS];
  normalizePaneRatios();
  filePanePlacement = "top";
  fileNamesOnlyBy = { ...DEFAULT_FILE_NAMES_ONLY };
  setReadingSettingsOpen(false);
  syncPagePaneControls();
  syncToolbarPaneCheckboxes();
  saveLayoutPrefs();
  applyPaneLayout();
}

function isLayoutStacked() {
  return Boolean(els.main?.classList.contains("layout-stacked"));
}

/**
 * True when the visible panes fit side by side in the main area: each content pane at its minimum width, Files in a
 * column at its own width, plus the splitters between them. A lone pane always fits.
 */
function panesFitSideBySide() {
  const keys = columnPaneKeys(visiblePaneKeys());
  if (keys.length <= 1) return true;
  const contentCount = keys.filter((key) => key !== "file").length;
  const fileWidth = keys.includes("file") ? resolvedFilePaneWidthPx() : 0;
  const needed = contentCount * paneMinWidthPx() + fileWidth + (keys.length - 1);
  return needed <= els.main.clientWidth;
}

/** Stacks the panes when the main area gets too narrow for them side by side, and back when they fit again. */
function initLayoutStackListener() {
  if (!els.main) return;
  new ResizeObserver(() => {
    if (!document.body.classList.contains("viewer-loaded")) return;
    if (isLayoutStacked() === panesFitSideBySide()) applyPaneLayout();
  }).observe(els.main);
  applyPaneLayout();
}

function setToolbarOptionsOpen(open) {
  toolbarOptionsOpen = open;
  if (els.toolbarOptionsPanel) els.toolbarOptionsPanel.hidden = !open;
  if (els.toolbarOptionsBtn) els.toolbarOptionsBtn.setAttribute("aria-expanded", String(open));
}

function syncToolbarPaneCheckboxes() {
  if (els.toggleFilePane) {
    const available = isPaneAvailable("file");
    els.toggleFilePane.checked = available && userPaneVisible.file;
    els.toggleFilePane.disabled = !available;
  }
  if (els.toggleFilePaneLabel) {
    els.toggleFilePaneLabel.classList.toggle("toolbar-options-item-disabled", !isPaneAvailable("file"));
  }
  if (els.togglePagePane) {
    const available = isPaneAvailable("page");
    els.togglePagePane.checked = available && userPaneVisible.page;
    els.togglePagePane.disabled = !available;
  }
  if (els.togglePagePaneLabel) {
    els.togglePagePaneLabel.classList.toggle("toolbar-options-item-disabled", !isPaneAvailable("page"));
  }
  if (els.toggleMarkupPane) {
    els.toggleMarkupPane.checked = userPaneVisible.markup;
    els.toggleMarkupPane.disabled = !state;
  }
  if (els.toggleReadingPane) {
    els.toggleReadingPane.checked = userPaneVisible.reading;
    els.toggleReadingPane.disabled = !state;
  }
  for (const label of [
    els.toggleFilePaneLabel,
    els.togglePagePaneLabel,
    document.getElementById("toggle-markup-pane-label"),
    document.getElementById("toggle-reading-pane-label"),
  ]) {
    if (!label) continue;
    const input = label.querySelector("input");
    label.classList.toggle("toolbar-options-item-disabled", Boolean(input?.disabled));
  }
  if (els.resetPaneLayoutBtn) els.resetPaneLayoutBtn.disabled = !state;
}

function paneKeysAdjacent(leftKey, rightKey) {
  const leftIdx = PANE_KEYS.indexOf(leftKey);
  const rightIdx = PANE_KEYS.indexOf(rightKey);
  return leftIdx >= 0 && rightIdx === leftIdx + 1;
}

function onlyHiddenPanesBetween(leftKey, rightKey) {
  const leftIdx = PANE_KEYS.indexOf(leftKey);
  const rightIdx = PANE_KEYS.indexOf(rightKey);
  if (leftIdx < 0 || rightIdx <= leftIdx) return false;
  for (let i = leftIdx + 1; i < rightIdx; i++) {
    if (isPaneVisible(PANE_KEYS[i])) return false;
  }
  return true;
}

function shouldShowSplitterBetween(leftKey, rightKey) {
  if (!isPaneVisible(leftKey) || !isPaneVisible(rightKey)) return false;
  if (paneKeysAdjacent(leftKey, rightKey)) return true;
  return onlyHiddenPanesBetween(leftKey, rightKey);
}

function splitterForLayoutGap(leftKey, rightKey) {
  if (!shouldShowSplitterBetween(leftKey, rightKey)) return null;
  const leftIdx = PANE_KEYS.indexOf(leftKey);
  if (leftIdx < 0) return null;
  return els.splitters[leftIdx] ?? null;
}

function visiblePaneNeighborAfter(key) {
  const idx = PANE_KEYS.indexOf(key);
  if (idx < 0) return null;
  for (let i = idx + 1; i < PANE_KEYS.length; i++) {
    const neighbor = PANE_KEYS[i];
    if (isPaneVisible(neighbor)) return neighbor;
  }
  return null;
}

function visiblePaneNeighborBefore(key) {
  const idx = PANE_KEYS.indexOf(key);
  if (idx < 0) return null;
  for (let i = idx - 1; i >= 0; i--) {
    const neighbor = PANE_KEYS[i];
    if (isPaneVisible(neighbor)) return neighbor;
  }
  return null;
}

function resolvedPhysicalSplitterKeys(physicalSplitterIndex) {
  if (physicalSplitterIndex === 0 && filePanePlacement === "right") {
    const keys = visiblePaneKeys();
    const contentKeys = keys.filter((key) => key !== "file");
    return keys.includes("file") && contentKeys.length ? { leftKey: contentKeys[contentKeys.length - 1], rightKey: "file" } : null;
  }
  const leftPhysical = PANE_KEYS[physicalSplitterIndex];
  const rightPhysical = PANE_KEYS[physicalSplitterIndex + 1];
  if (!leftPhysical || !rightPhysical) return null;

  const leftKey = isPaneVisible(leftPhysical) ? leftPhysical : visiblePaneNeighborBefore(rightPhysical);
  const rightKey = isPaneVisible(rightPhysical) ? rightPhysical : visiblePaneNeighborAfter(leftPhysical);
  if (!leftKey || !rightKey || leftKey === rightKey) return null;
  if (!shouldShowSplitterBetween(leftKey, rightKey)) return null;

  const canonical = splitterForLayoutGap(leftKey, rightKey);
  if (!canonical || canonical !== els.splitters[physicalSplitterIndex]) return null;
  return { leftKey, rightKey };
}

function resetPaneGridStyles() {
  for (const key of PANE_KEYS) {
    const el = paneDef(key)?.el;
    if (el) {
      el.style.gridColumn = "";
      el.style.gridRow = "";
    }
  }
  for (const splitter of els.splitters) {
    if (!splitter) continue;
    splitter.style.gridColumn = "";
    splitter.style.gridRow = "";
    splitter.hidden = true;
    if (splitter.classList.contains("is-row")) {
      splitter.classList.remove("is-row");
      splitter.setAttribute("aria-orientation", "vertical");
      splitter.setAttribute("aria-label", splitter.dataset.columnLabel ?? "");
      splitter.removeAttribute("title");
    }
  }
}

function setUserPaneVisible(key, visible) {
  userPaneVisible[key] = visible;
  if (key === "file") filePaneUserToggled = true;
  if (key === "page") syncPagePaneControls();
  if (key === "reading" && !visible) setReadingSettingsOpen(false);
  syncToolbarPaneCheckboxes();
  saveLayoutPrefs();
  applyPaneLayout();
}

/** True when the Files pane takes a row of its own (above or below) rather than a column. */
function filePaneInRow(keys) {
  return (filePanePlacement === "top" || filePanePlacement === "bottom") && keys.includes("file") && keys.some((key) => key !== "file");
}

/**
 * The splitter between two panes laid out side by side, or null. With Files on the right, the splitter that otherwise
 * follows Files sits before it.
 */
function splitterBetween(leftKey, rightKey) {
  if (filePanePlacement === "right" && (leftKey === "file" || rightKey === "file")) {
    return rightKey === "file" && isPaneVisible(leftKey) && isPaneVisible("file") ? els.splitters[0] ?? null : null;
  }
  return splitterForLayoutGap(leftKey, rightKey);
}

/** The visible panes laid out side by side: without Files when it takes a row of its own. */
function columnPaneKeys(keys) {
  return filePaneInRow(keys) ? keys.filter((key) => key !== "file") : keys;
}

function syncFilePlacementButtons() {
  for (const btn of els.filePlacementToggle?.querySelectorAll("[data-file-placement]") ?? []) {
    btn.setAttribute("aria-pressed", String(btn.dataset.filePlacement === filePanePlacement));
  }
}

function setFilePanePlacement(placement) {
  if (!FILE_PANE_PLACEMENTS.includes(placement) || placement === filePanePlacement) return;
  filePanePlacement = placement;
  syncFilePlacementButtons();
  saveLayoutPrefs();
  applyPaneLayout();
}

function applyPaneLayout() {
  if (!els.main) return;
  syncFilePlacementButtons();

  const stacked = document.body.classList.contains("viewer-loaded") && !panesFitSideBySide();
  els.main.classList.toggle("layout-stacked", stacked);

  for (const key of PANE_KEYS) {
    const def = paneDef(key);
    if (!def?.el) continue;
    def.el.hidden = !isPaneVisible(key);
    def.el.classList.remove("pane-layout-last");
  }

  if (!document.body.classList.contains("viewer-loaded")) {
    resetPaneGridStyles();
    els.main.style.gridTemplateColumns = "";
    els.main.style.gridTemplateRows = "";
    return;
  }

  let keys = visiblePaneKeys();
  if (!keys.length) {
    userPaneVisible.markup = true;
    keys = visiblePaneKeys();
  }
  const fileRow = filePaneInRow(keys) ? filePanePlacement : null;
  els.main.classList.toggle("files-top", fileRow === "top");
  els.main.classList.toggle("files-bottom", fileRow === "bottom");
  els.main.classList.toggle("files-names-only", fileNamesOnly() && keys.includes("file"));
  // A column beside the other panes (not stacked): with the names only, they turn to read along it, facing the centre.
  const fileSide = !fileRow && !stacked && keys.includes("file") && keys.length > 1;
  els.main.classList.toggle("files-side", fileSide);
  els.main.classList.toggle("files-right", fileSide && filePanePlacement === "right");
  if (fileRow === "bottom") keys = [...keys.filter((key) => key !== "file"), "file"];

  const lastKey = keys[keys.length - 1];
  paneDef(lastKey)?.el?.classList.add("pane-layout-last");

  resetPaneGridStyles();

  if (stacked) {
    els.main.style.gridTemplateColumns = "1fr";
    // Each pane a share of the height, whatever it holds: sized by its content, a pane would follow what is fitted to
    // its size (the Paged Preview's page), which follows the pane, round and round. The files keep their own height.
    const rows = [];
    for (const key of keys) {
      const def = paneDef(key);
      if (!def?.el) continue;
      rows.push(key === "file" ? "auto" : "minmax(0, 1fr)");
      def.el.style.gridRow = String(rows.length);
    }
    els.main.style.gridTemplateRows = rows.join(" ");
    refreshPageViewLayout();
    if (els.readingSettingsToggle) {
      els.readingSettingsToggle.hidden = !state || !isPaneVisible("reading");
    }
    return;
  }

  const fileEl = paneDef("file")?.el;
  if (fileRow) keys = columnPaneKeys(keys);
  else if (filePanePlacement === "right" && keys.includes("file")) keys = [...keys.filter((key) => key !== "file"), "file"];
  const contentFr = contentPaneFrWeights(keys);
  const cols = [];
  let contentFrIndex = 0;
  keys.forEach((key, index) => {
    if (key === "file") {
      cols.push(`${resolvedFilePaneWidthPx()}px`);
    } else {
      // Never below the minimum: as the window narrows, a pane stops there and the others give way, until none can.
      // Weights scaled up: once a pane stops, the others' weights summing below 1 would leave part of the room empty.
      cols.push(`minmax(min(var(--pane-min-width), 100%), ${(contentFr[contentFrIndex++] * 1000).toFixed(3)}fr)`);
    }
    if (index < keys.length - 1 && splitterBetween(keys[index], keys[index + 1])) {
      cols.push("1px");
    }
  });
  els.main.style.gridTemplateColumns = cols.join(" ");
  // Files in a row of its own, with its splitter in a row between it and the panes side by side.
  els.main.style.gridTemplateRows = fileRow === "top" ? "auto 1px minmax(0, 1fr)" : fileRow === "bottom" ? "minmax(0, 1fr) 1px auto" : "minmax(0, 1fr)";
  const columnsRow = fileRow === "top" ? "3" : "1";
  if (fileRow && fileEl) {
    fileEl.style.gridColumn = "1 / -1";
    fileEl.style.gridRow = fileRow === "top" ? "1" : "3";
    const splitter = els.splitters[0];
    if (splitter) {
      splitter.hidden = false;
      splitter.dataset.columnLabel ??= splitter.getAttribute("aria-label") ?? "";
      splitter.classList.add("is-row");
      splitter.setAttribute("aria-orientation", "horizontal");
      splitter.setAttribute("aria-label", "Show or hide the file thumbnails");
      splitter.title = "Drag to show or hide the file thumbnails";
      splitter.style.gridColumn = "1 / -1";
      splitter.style.gridRow = "2";
    }
  }

  let col = 1;
  keys.forEach((key, index) => {
    const def = paneDef(key);
    if (!def?.el) return;
    def.el.style.gridColumn = String(col);
    def.el.style.gridRow = columnsRow;
    col += 1;
    if (index < keys.length - 1) {
      const splitter = splitterBetween(keys[index], keys[index + 1]);
      if (splitter) {
        splitter.hidden = false;
        splitter.style.gridColumn = String(col);
        splitter.style.gridRow = columnsRow;
        col += 1;
      }
    }
  });

  refreshPageViewLayout();
  if (els.readingSettingsToggle) {
    els.readingSettingsToggle.hidden = !state || !isPaneVisible("reading");
  }
}

function initToolbarOptions() {
  if (!els.toolbarOptionsBtn || !els.toolbarOptionsPanel) return;

  els.toolbarOptionsBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    setToolbarOptionsOpen(!toolbarOptionsOpen);
  });
  els.toolbarOptionsClose?.addEventListener("click", () => setToolbarOptionsOpen(false));

  document.addEventListener("click", (e) => {
    if (!toolbarOptionsOpen) return;
    if (e.target instanceof Node && els.toolbarOptionsPanel.contains(e.target)) return;
    if (e.target instanceof Node && els.toolbarOptionsBtn.contains(e.target)) return;
    setToolbarOptionsOpen(false);
  });

  const onToggle = (key, input) => {
    input?.addEventListener("change", () => {
      if (!state) return;
      const nextKeys = PANE_KEYS.filter((k) => (k === key ? input.checked : userPaneVisible[k] && isPaneAvailable(k)));
      if (!nextKeys.length) {
        input.checked = true;
        return;
      }
      setUserPaneVisible(key, input.checked);
    });
  };

  onToggle("file", els.toggleFilePane);
  onToggle("page", els.togglePagePane);
  onToggle("markup", els.toggleMarkupPane);
  onToggle("reading", els.toggleReadingPane);
  document.getElementById("btn-reset-all-settings")?.addEventListener("click", resetAllSettings);
  els.filePlacementToggle?.addEventListener("click", (e) => {
    setFilePanePlacement(e.target.closest("[data-file-placement]")?.dataset.filePlacement);
  });
  els.resetPaneLayoutBtn?.addEventListener("click", () => {
    if (!state) return;
    resetPaneLayout();
  });
  els.toggleHotkeys?.addEventListener("change", () => {
    hotkeysEnabled = els.toggleHotkeys.checked;
    persistHotkeysPref();
  });
  els.hotkeysInfoBtn?.addEventListener("click", (e) => {
    e.stopPropagation();
    setHelpOverlayOpen(true);
  });
  syncToolbarPaneCheckboxes();
}

const SETTINGS_STORAGE_PREFIX = "doclang-viewer-";

/** Clears every saved setting (all panes, all deployments on this site) and reloads with the defaults. */
function resetAllSettings() {
  const ok = confirm(
    "Reset all settings?\n\nThis clears the saved settings of every pane, for every deployment of the viewer on this site, "
      + "and reloads the page. Open files will be closed.",
  );
  if (!ok) return;
  clearSavedSettings();
  location.reload();
}

/** Every saved setting, of all panes and all deployments on this site. */
function clearSavedSettings() {
  try {
    for (const key of Object.keys(localStorage)) {
      if (key.startsWith(SETTINGS_STORAGE_PREFIX)) localStorage.removeItem(key);
    }
  } catch {
    /* storage not accessible: nothing saved to clear */
  }
}

function initPaneSplitters() {
  for (const [index, splitter] of els.splitters.entries()) {
    if (!splitter) continue;
    splitter.addEventListener("pointerdown", (e) => startPaneDrag(e, index));
  }
  window.addEventListener("pointermove", onPaneDragMove);
  window.addEventListener("pointerup", endPaneDrag);
  window.addEventListener("pointercancel", endPaneDrag);
}

function startPaneDrag(e, physicalSplitterIndex) {
  if (e.button !== 0 || isLayoutStacked() || !document.body.classList.contains("viewer-loaded")) return;
  if (physicalSplitterIndex === 0 && e.currentTarget.classList.contains("is-row")) {
    startFileSnapDrag(e, "y", filePanePlacement === "top" ? 1 : -1);
    return;
  }

  const resolved = resolvedPhysicalSplitterKeys(physicalSplitterIndex);
  if (!resolved) return;

  const { leftKey, rightKey } = resolved;
  if (leftKey === "file" || rightKey === "file") {
    startFileSnapDrag(e, "x", leftKey === "file" ? 1 : -1);
    return;
  }

  normalizePaneRatios();
  const leftIndex = paneRatioIndex(leftKey);
  const rightIndex = paneRatioIndex(rightKey);
  const dragState = {
    physicalSplitterIndex,
    leftKey,
    rightKey,
    startX: e.clientX,
    leftStart: paneRatios[leftIndex],
    rightStart: paneRatios[rightIndex],
    pointerId: e.pointerId,
  };
  paneDrag = dragState;

  e.preventDefault();
  e.currentTarget.setPointerCapture(e.pointerId);
  e.currentTarget.classList.add("is-dragging");
  document.body.classList.add("pane-drag-active");
}

function contentPaneAvailableWidthPx() {
  if (!els.main) return 1;
  const rect = els.main.getBoundingClientRect();
  const keys = columnPaneKeys(visiblePaneKeys());
  let reserved = 0;
  if (keys.includes("file")) reserved += resolvedFilePaneWidthPx();
  for (let i = 0; i < keys.length - 1; i++) {
    if (shouldShowSplitterBetween(keys[i], keys[i + 1])) reserved += 1;
  }
  return Math.max(rect.width - reserved, 1);
}

/**
 * Dragging the splitter of Files (on any side) does not size it freely: it snaps between thumbnails with names, and the
 * names only, once dragged half a thumbnail's size. `grows` is the direction (+1/-1) in which Files grows along `axis`.
 */
function startFileSnapDrag(e, axis, grows) {
  const physicalSplitterIndex = els.splitters.indexOf(e.currentTarget);
  paneDrag = { physicalSplitterIndex, fileSnap: true, axis, grows, start: axis === "y" ? e.clientY : e.clientX, startNamesOnly: fileNamesOnly(), pointerId: e.pointerId };
  e.preventDefault();
  e.currentTarget.setPointerCapture(e.pointerId);
  e.currentTarget.classList.add("is-dragging");
  document.body.classList.add("pane-drag-active");
  if (axis === "y") document.body.classList.add("pane-drag-row");
}

function onFileSnapDragMove(e) {
  const grow = ((paneDrag.axis === "y" ? e.clientY : e.clientX) - paneDrag.start) * paneDrag.grows;
  const snapAt = (document.querySelector(".file-view-thumb")?.offsetHeight || 60) / 2;
  const namesOnly = paneDrag.startNamesOnly ? grow < snapAt : grow < -snapAt;
  if (namesOnly === fileNamesOnly()) return;
  fileNamesOnlyBy[fileOrientation()] = namesOnly;
  applyPaneLayout();
}

function onPaneDragMove(e) {
  if (!paneDrag || e.pointerId !== paneDrag.pointerId || !els.main) return;
  if (paneDrag.fileSnap) {
    onFileSnapDragMove(e);
    return;
  }

  const keys = visiblePaneKeys();
  const contentFr = contentPaneFrWeights(keys);
  const contentKeys = keys.filter((key) => key !== "file");
  const leftContentIndex = contentKeys.indexOf(paneDrag.leftKey);
  if (leftContentIndex < 0 || leftContentIndex + 1 >= contentFr.length) return;

  const pairFrTotal = contentFr[leftContentIndex] + contentFr[leftContentIndex + 1];
  if (!(pairFrTotal > 0)) return;

  const pairPixels = Math.max(contentPaneAvailableWidthPx() * pairFrTotal, 1);
  const deltaRatio = (e.clientX - paneDrag.startX) / pairPixels;

  const leftIndex = paneRatioIndex(paneDrag.leftKey);
  const rightIndex = paneRatioIndex(paneDrag.rightKey);
  const pairStoredTotal = paneDrag.leftStart + paneDrag.rightStart;
  if (!(pairStoredTotal > 0) || leftIndex < 0 || rightIndex < 0) return;

  let nextLeft = paneDrag.leftStart + deltaRatio * pairStoredTotal;
  // The same minimum width as narrowing the window stops at, as a share of the pair.
  const minShare = Math.min((paneMinWidthPx() / pairPixels) * pairStoredTotal, pairStoredTotal / 2);
  nextLeft = Math.min(Math.max(nextLeft, minShare), pairStoredTotal - minShare);
  paneRatios[leftIndex] = nextLeft;
  paneRatios[rightIndex] = pairStoredTotal - nextLeft;
  applyPaneLayout();
}

function endPaneDrag(e) {
  if (!paneDrag || e.pointerId !== paneDrag.pointerId) return;
  const splitter = els.splitters[paneDrag.physicalSplitterIndex];
  splitter?.classList.remove("is-dragging");
  if (splitter?.hasPointerCapture(e.pointerId)) splitter.releasePointerCapture(e.pointerId);
  paneDrag = null;
  document.body.classList.remove("pane-drag-active", "pane-drag-row");
  normalizePaneRatios();
  saveLayoutPrefs();
}

function goToPage(n) {
  if (!state) return;
  setPageSettingsOpen(false);
  const page = Math.min(Math.max(1, n), state.pageCount);
  state.currentPage = page;
  if (isContinuousLayout()) {
    // Scroll first: showing a selection the page brings (pending) may scroll on from there.
    if (pageStream && isContinuousPageLayout()) scrollStreamToPage(page);
    followCurrentPage(null, page);
  }
  renderPage(page);
}

function resetPageNumberInput() {
  if (!els.pageNumberInput) return;
  els.pageNumberInput.value = state ? String(state.currentPage) : "1";
}

function commitPageNumberInput() {
  if (!state || !els.pageNumberInput) return;
  const n = Number.parseInt(els.pageNumberInput.value.trim(), 10);
  if (!Number.isFinite(n)) {
    resetPageNumberInput();
    return;
  }
  goToPage(n);
}

/**
 * The Preview header's note that the current page flows in the Paged Preview: nothing on it has a place on the
 * page (buildPagedView()). Hidden for a placed page, and in Flowing.
 */
function syncPagedFlowNote() {
  const note = document.getElementById("paged-flow-note");
  if (!note) return;
  const pane = els.renderedPane;
  const root = pane && (isReadingStreamLayout() ? pageBlockFor(pane, state?.currentPage) : livePaneRoot(pane));
  const canvas = root?.querySelector(".paged-canvas");
  note.hidden = !(effectiveReadingLayoutMode() === "paged" && canvas?.dataset.flowFallback === "true");
}

function setPageIndicator(pageNum, pageCount) {
  if (!els.pageIndicator) return;
  if (els.pageCountIndicator) els.pageCountIndicator.textContent = `\u00A0of ${pageCount}`;
  if (els.pageNumberInput) {
    const digits = Math.max(1, String(pageCount).length);
    els.pageNumberInput.style.setProperty("--page-num-digits", String(digits));
    els.pageNumberInput.disabled = !state;
    if (document.activeElement !== els.pageNumberInput) {
      els.pageNumberInput.value = String(pageNum);
    }
  }
}

function renderPage(pageNum) {
  if (!state) return;
  if (drawing?.kind !== "thread") cancelDrawing(); // threading survives page changes: its two ends may be on different pages
  const { segments, pageImages, pageCount, defaultResolution } = state;
  const idx = pageNum - 1;
  const segment = segments[idx] ?? [];
  selectedElementId = null;

  setPageIndicator(pageNum, pageCount);
  if (els.btnFirst) els.btnFirst.disabled = pageNum <= 1;
  if (els.btnPrev) els.btnPrev.disabled = pageNum <= 1;
  if (els.btnNext) els.btnNext.disabled = pageNum >= pageCount;
  updateBboxNavButtons();

  if (!els.markupPane || !els.renderedPane || !els.pagePane) return;

  const continuous = isContinuousLayout();
  if (!markupEditor && !continuous) els.markupPane.innerHTML = "";
  const elementIds = assignElementIds(segment);
  state.elementIds = elementIds;
  state.idToElement = invertElementIds(elementIds);
  const boxes = collectBoundingBoxes(segment, defaultResolution, elementIds);
  state.currentSegment = segment;
  state.currentBoxes = boxes;

  if (markupEditor) {
    // The editor holds the whole document and stays put while paging; the selection is gone.
    syncEditorCurrentLine();
  } else if (continuous) {
    if (!isPaneStreamCurrent(els.markupPane)) buildMarkupStream(pageNum);
    markLivePageBlocks(pageNum); // before the tokens: they go on the current page's source
    syncMarkupTokens();
  } else if (segmentHasMarkup(segment) || isLiveWritingSegment(segment)) {
    els.markupPane.appendChild(buildMarkupView(segment, elementIds));
    syncMarkupTokens();
  } else {
    els.markupPane.innerHTML = `<div class="placeholder">${NO_MARKUP}</div>`;
  }

  if (!isReadingStreamLayout()) renderReadingPane(segment, elementIds, boxes, defaultResolution);
  else if (!isPaneStreamCurrent(els.renderedPane) || els.renderedPane.streamMode !== effectiveReadingLayoutMode()) {
    buildReadingStream(pageNum);
  }
  if (continuous) markLivePageBlocks(pageNum);
  syncPagedFlowNote();

  // Without page images nothing waits for an image to load: select what navigation went to right away.
  if (!state.hasPageView && state.pendingSelectElement) {
    const pending = state.pendingSelectElement;
    state.pendingSelectElement = null;
    const id = findElementIdOnPage(pending);
    if (id) selectElement(id);
  }

  tokenLayer = null;
  tokenLens.currentId = null; // the panes are rebuilt: nothing is highlighted any more
  if (state.hasPageView && isContinuousPageLayout()) {
    renderPageStream(pageNum, segment, elementIds, boxes);
    return;
  }
  pageStream = null;
  els.pagePane.innerHTML = "";
  if (state.hasPageView) {
    const imageUrl = pageImages.get(pageNum);
    if (imageUrl) {
      const port = document.createElement("div");
      port.className = "page-view-port";
      const wrap = document.createElement("div");
      wrap.className = "page-view is-live";
      const img = document.createElement("img");
      img.alt = `Page ${pageNum}`;

      const onImageReady = () => {
        // An image that finishes loading after another page was rendered belongs to a page that is gone: it must
        // not touch the current page's views, overlay data or pending selection.
        if (!img.isConnected || state?.currentPage !== pageNum) return;
        if (img.dataset.layoutGeneration === String(pageNum)) return;
        img.dataset.layoutGeneration = String(pageNum);
        applyPageImageSize(img, els.pagePane);
        buildLiveOverlay(wrap, img, pageNum, segment, elementIds, boxes);
        mirrorPanes("page");
      };

      img.addEventListener("load", onImageReady, { once: true });
      wrap.appendChild(img);
      port.appendChild(wrap);
      els.pagePane.appendChild(port);
      img.src = imageUrl;
      if (img.complete) onImageReady();
      observePagePaneResize();
    } else {
      els.pagePane.innerHTML = `<div class="placeholder">${NO_IMAGE}</div>`;
    }
  }
}

function buildLiveOverlaySvg(img, pageNum, segment, elementIds, boxes, readingOrderSteps) {
  const svg = buildOverlay(
    img,
    boxes,
    collectCaptionLinks(segment, elementIds, boxes),
    collectXrefLinks(segment, elementIds, boxes),
    readingOrderSteps,
    collectKeyValueLinks(segment, elementIds, boxes),
    // In the continuous stream, the connectors between pages replace the stubs to the page corners.
    collectFragmentLinks(segment, elementIds, boxes, pageNum, pageStream ? new Map() : state.threadPagesById),
    collectFragmentNavItems(segment, elementIds, boxes),
    state.defaultResolution,
    { pageNum },
  );
  svg.overlayMeta = { boxes, readingOrderSteps, elementIds, idToElement: invertElementIds(elementIds) };
  return svg;
}

/**
 * Some overlay pieces (the fragment buttons and labels, the stubs to the page corners) are sized for the screen when the
 * overlay is built: once the zoom or the pane's size settles, the overlays built at another scale are built again.
 */
let overlayRebuildTimer = 0;
let pointerHeld = false;
window.addEventListener("pointerdown", () => { pointerHeld = true; }, true);
window.addEventListener("pointerup", () => { pointerHeld = false; }, true);
window.addEventListener("pointercancel", () => { pointerHeld = false; }, true);

function scheduleOverlayRebuild() {
  clearTimeout(overlayRebuildTimer);
  overlayRebuildTimer = setTimeout(rebuildRescaledOverlays, 150);
}

function overlayScaleKey(img) {
  return `${pageZoomPercent}|${Math.round(getCachedFitScale(img, els.pagePane) * 1e5)}`;
}

function rebuildRescaledOverlays() {
  if (!state?.hasPageView) return;
  // Not under a drag (panning, a bbox handle, drawing): it would lose what it is dragging.
  if (pointerHeld || drawing) {
    scheduleOverlayRebuild();
    return;
  }
  const wrap = livePageView();
  const img = wrap?.querySelector(":scope > img");
  const old = wrap?.querySelector(":scope > svg.overlay");
  if (old && img?.naturalWidth && old.dataset.scaleKey !== overlayScaleKey(img)) {
    const steps = state.pageViewOverlay?.readingOrderSteps
      ?? collectReadingOrderSteps(state.currentSegment, state.elementIds, state.currentBoxes, state.readingOrder);
    const svg = buildLiveOverlaySvg(img, state.currentPage, state.currentSegment, state.elementIds, state.currentBoxes, steps);
    old.replaceWith(svg);
    // The same selection, without showing it again (no scrolling).
    if (selectedElementId) {
      for (const el of svg.querySelectorAll(`[data-element-id="${selectedElementId}"]`)) el.classList.add("selected");
    }
    syncPageViewChrome(img);
    wireOverlayEditing();
    markPendingThread();
  }
  if (pageStream) {
    let dropped = false;
    for (const svg of pageStream.inner.querySelectorAll(".page-view:not(.is-live) > svg.overlay")) {
      const pageImg = svg.parentElement.querySelector(":scope > img");
      if (pageImg && svg.dataset.scaleKey !== overlayScaleKey(pageImg)) {
        svg.remove();
        dropped = true;
      }
    }
    if (dropped) syncStreamOverlays(); // builds those near the view again, at this scale
  }
}

function observePagePaneResize() {
  if (pagePaneResizeObserver || !els.pagePane) return;
  pagePaneResizeObserver = new ResizeObserver(() => {
    refreshPageViewLayout();
  });
  pagePaneResizeObserver.observe(els.pagePane);
}

/**
 * Builds the current page's overlay (selection, editing, tokens) on its view, once its image has loaded, and syncs
 * the Paged Preview's aspect ratio to the image.
 */
function buildLiveOverlay(wrap, img, pageNum, segment, elementIds, boxes) {
  const { defaultResolution } = state;
  const pagedCanvas = els.renderedPane && livePaneRoot(els.renderedPane).querySelector(".paged-canvas");
  if (pagedCanvas && img.naturalWidth && img.naturalHeight) {
    setPagedCanvasShape(pagedCanvas, img.naturalWidth, img.naturalHeight);
    fitPagedCanvas();
  }

  wrap.querySelector(":scope > svg.overlay")?.remove();
  // Locations moved off the page or back (e.g. by an edit): the page takes its new margin first.
  if (img.naturalWidth && syncPageMargin(img)) {
    resetPageLayoutCache();
    if (pageStream) applyStreamImageSize(img);
    else applyPageImageSize(img);
  }
  const readingOrderSteps = collectReadingOrderSteps(segment, elementIds, boxes, state.readingOrder);
  state.pageViewOverlay = { boxes, readingOrderSteps };
  if (boxes.length) wrap.appendChild(buildLiveOverlaySvg(img, pageNum, segment, elementIds, boxes, readingOrderSteps));
  syncPageViewChrome(img);
  // The overlay is built once the image has loaded, which can be after a selection (e.g. one kept across an edit).
  if (selectedElementId) applySelection();
  else syncSelectionEditUi();
  const pending = state.pendingSelectElement;
  if (pending) {
    state.pendingSelectElement = null;
    const id = findElementIdOnPage(pending);
    if (id) selectElement(id);
  }
}

// --- Continuous layout of the DocLang pane and the Flowing Preview: every page, one after the other ---
//
// Each page is a block of its own, built with the page's own element ids (the same ones it has when it is the current
// page). Ids repeat from page to page, so everything that looks up the current page's elements does so in its block.

/** The Preview streams in both its layouts: Flowing as one flow, Paged as pages mirroring the Original's. */
function isReadingStreamLayout() {
  return isContinuousLayout();
}

function pageBlockFor(pane, pageNum) {
  return pane?.querySelector(`:scope > .pane-page-block[data-page="${pageNum}"]`) ?? null;
}

/** Where to look up the current page's elements in a pane: its block in a continuous pane, else the whole pane. */
function livePaneRoot(pane) {
  return pane.querySelector(":scope > .pane-page-block.is-live") ?? pane;
}

/** The DocLang and Preview panes that show every page now. */
function textStreamPanes() {
  return [els.markupPane, els.renderedPane].filter((pane) => pane?.querySelector(":scope > .pane-page-block"));
}

function isPaneStreamCurrent(pane) {
  return pane.streamState === state && Boolean(pane.querySelector(":scope > .pane-page-block"));
}

function makePageBlock(pageNum) {
  const block = document.createElement("section");
  block.className = "pane-page-block";
  block.dataset.page = String(pageNum);
  return block;
}

/**
 * Fills a pane with a block per page; a pane that showed them already keeps its place, else it goes to `pageNum`.
 * A page without markup gets an empty block, unless `emptyPages` builds it too (the Paged Preview's blank page): in a
 * continuous view, a page with nothing to show shows nothing.
 */
function fillPageStream(pane, pageNum, buildPage, { emptyPages = false } = {}) {
  const wasStream = Boolean(pane.querySelector(":scope > .pane-page-block"));
  const scroll = pane.scrollTop;
  // The room a document streaming in has after its last page (syncLiveStreamRoom()) stays while the pages are built
  // again: without it for a moment, the place to go back to may be out of reach.
  const room = pane.querySelector(":scope > .live-stream-room");
  pane.innerHTML = "";
  for (let n = 1; n <= state.pageCount; n += 1) {
    const block = makePageBlock(n);
    const ctx = pageContextFor(n);
    // The page a document is being written at shows that, also before anything is written of it.
    if (emptyPages || segmentHasMarkup(ctx.segment) || isLiveWritingSegment(ctx.segment)) block.appendChild(buildPage(ctx, n));
    pane.appendChild(block);
  }
  if (room) pane.appendChild(room);
  pane.streamState = state;
  if (wasStream) pane.scrollTop = scroll;
  else scrollPaneToPageBlock(pane, pageNum);
}

function buildMarkupStream(pageNum) {
  // Pages are separated by the source's own <page_break/>, shown where it is: at the start of the page it begins.
  const breaks = childElements(state.docRoot).filter((el) => localName(el) === "page_break");
  fillPageStream(els.markupPane, pageNum, (ctx, n) => {
    const view = buildMarkupView(ctx.segment, ctx.elementIds);
    const pageBreak = n > 1 ? breaks[n - 2] : null;
    if (pageBreak) {
      const line = buildMarkupElement(pageBreak, 0, new Map());
      // Marked, like the source view's other display-only marks, with dashes to the end of the line and the page it starts.
      line.classList.add("markup-page-break");
      const body = line.querySelector(".markup-line-body");
      if (body) {
        appendGlueMark(body, "markup-page-break-mark", `Page ${n} starts here; this mark is not in the source, only used for display`);
        body.lastElementChild.dataset.pageLabel = `page ${n}`;
      }
      view.prepend(line);
    }
    return view;
  });
}

function buildReadingStream(pageNum) {
  const pane = els.renderedPane;
  const paged = effectiveReadingLayoutMode() === "paged";
  pane.classList.toggle("reading-mode-paged", paged);
  pane.classList.add("reading-stream");
  pane.streamMode = effectiveReadingLayoutMode();
  if (paged) {
    fillPageStream(pane, pageNum, (ctx, n) => {
      const canvas = buildPagedView(ctx.segment, ctx.elementIds, ctx.boxes, state.defaultResolution);
      continueEquationNumbering(canvas, ctx.segment);
      applyRtlBlocks(canvas);
      setPagedCanvasAspect(canvas, n);
      return canvas;
    }, { emptyPages: true });
    fitPagedCanvas();
    observePagedPaneResize();
    mirrorPanes();
    return;
  }
  const joins = computeFlowJoins();
  fillPageStream(pane, pageNum, (ctx, n) => {
    const view = buildRenderedView(ctx.segment, ctx.elementIds, { joins, pageNum: n });
    continueEquationNumbering(view, ctx.segment);
    applyRtlBlocks(view);
    return view;
  });
}

/**
 * The Flowing Preview joins each thread's fragments onto its first fragment, wherever they are and whatever comes in
 * between (on later pages, on other surfaces), as fragments on one page are: one paragraph (or list), shown where the
 * thread starts. Only fragments that are blocks of their own (at the top of a page or of a surface there) join, and
 * only those of the first one's kind (text or list), up to the first of another kind. The continuous preview joins
 * them across pages; one showing a single page (`pageNum`, its element ids `pageElementIds`), on that page only.
 * @returns {{ into: Map<Element, { page: number, elements: Element[], elementIds: Map<Element, string> }[]>, skip: Set<Element> }}
 */
function computeFlowJoins(pageNum = 0, pageElementIds = null) {
  const into = new Map();
  const skip = new Set();
  if (!state) return { into, skip };
  const topLevel = (el) => el.parentElement === state.docRoot;
  for (const [, members] of buildThreadsById(state.docRoot)) {
    const blocks = members.filter((el) => isFlowBlock(el) && (!pageNum || state.elementPageByEl.get(el) === pageNum));
    if (blocks.length < 2) continue;
    const [head, ...rest] = blocks;
    const tag = localName(head);
    if (tag !== "text" && tag !== "list") continue;
    const headPage = state.elementPageByEl.get(head);
    /** @type {Map<number, Element[]>} */
    const byPage = new Map();
    for (const el of rest) {
      const page = state.elementPageByEl.get(el);
      // Next to the head at the top of its page: joined there already (collectIntraPageThreads).
      if (page === headPage && topLevel(head) && topLevel(el)) continue;
      if (localName(el) !== tag) break;
      if (!byPage.has(page)) byPage.set(page, []);
      byPage.get(page).push(el);
      skip.add(el);
    }
    if (!byPage.size) continue;
    into.set(head, [...byPage].map(([page, elements]) => ({
      page, elements, elementIds: pageNum ? pageElementIds : pageContextFor(page).elementIds,
    })));
  }
  return { into, skip };
}

/** Whether the Flowing Preview shows an element as a block of its own: at the top of a page, or of a surface there. */
function isFlowBlock(el) {
  let parent = el.parentElement;
  while (parent && parent !== state.docRoot) {
    if (localName(parent) !== "surface") return false;
    parent = parent.parentElement;
  }
  return Boolean(parent);
}

function markLivePageBlocks(pageNum) {
  for (const pane of [els.markupPane, els.renderedPane]) {
    for (const block of pane?.querySelectorAll(":scope > .pane-page-block") ?? []) {
      block.classList.toggle("is-live", Number(block.dataset.page) === pageNum);
    }
  }
  // The source view's display spacing is worked out per page: keep the current page's at hand.
  if (els.markupPane?.querySelector(":scope > .pane-page-block") && state?.currentSegment) {
    ({ glue: markupGlue, spaces: markupSpaces } = computeMarkupGlue(state.currentSegment));
  }
}

/** Brings a page's block to the top of a pane, unless it already spans the pane's centre. */
function scrollPaneToPageBlock(pane, pageNum) {
  const block = pageBlockFor(pane, pageNum);
  if (!block) return;
  const pr = pane.getBoundingClientRect();
  const br = block.getBoundingClientRect();
  const centre = pr.top + pane.clientHeight / 2;
  if (br.top <= centre && br.bottom >= centre) return;
  pane.scrollTop += br.top - pr.top;
  setPaneSticky(pane, pageNum);
}

/** The page at the centre of a continuous pane (the first / last at either end). */
function paneCenterPage(pane) {
  const blocks = [...pane.querySelectorAll(":scope > .pane-page-block")];
  if (!blocks.length || pane.scrollHeight <= pane.clientHeight + 1) return null;
  if (pane.scrollTop <= 0) return Number(blocks[0].dataset.page);
  if (pane.scrollTop + pane.clientHeight >= pane.scrollHeight - 1) return Number(blocks[blocks.length - 1].dataset.page);
  const centre = pane.getBoundingClientRect().top + pane.clientHeight / 2;
  let best = null;
  let bestDist = Infinity;
  for (const block of blocks) {
    const r = block.getBoundingClientRect();
    if (centre >= r.top && centre <= r.bottom) return Number(block.dataset.page);
    const dist = Math.min(Math.abs(centre - r.top), Math.abs(centre - r.bottom));
    if (dist < bestDist) {
      best = block;
      bestDist = dist;
    }
  }
  return best ? Number(best.dataset.page) : null;
}


function setPaneSticky(pane, pageNum) {
  if (!pane) return;
  if (pane === els.pagePane) {
    if (pageStream) pageStream.sticky = { page: pageNum, scrollTop: pageStream.port.scrollTop };
    return;
  }
  paneSticky.set(pane, { page: pageNum, scrollTop: pane.scrollTop });
}

/** The other panes show the new current page (where they do not already). */
function followCurrentPage(origin, pageNum) {
  // A mirrored Paged Preview and the Original keep one place: they follow each other, not the page.
  const mirrored = isPreviewMirrored();
  for (const pane of textStreamPanes()) {
    if (pane !== origin && !(mirrored && pane === els.renderedPane)) scrollPaneToPageBlock(pane, pageNum);
  }
  if (origin !== els.pagePane && !(mirrored && origin === els.renderedPane) && pageStream && isContinuousPageLayout()) {
    const port = pageStream.port;
    const centre = streamPageAt(port.getBoundingClientRect().top + port.clientHeight / 2)?.pageNum;
    if (centre !== pageNum) scrollStreamToPage(pageNum);
  }
  if (mirrored && origin !== els.renderedPane) mirrorPanes("page");
}

/** Makes a page current from a pane that is already showing it (a scroll or a click there): the others follow. */
function setCurrentPageFrom(pageNum, origin) {
  if (!state || pageNum === state.currentPage) return;
  state.currentPage = pageNum;
  setPaneSticky(origin, pageNum);
  followCurrentPage(origin, pageNum);
  renderPage(pageNum);
}

/** A click in another page's block of a continuous pane makes that page the current one first. */
function activatePageBlockOf(target, pane) {
  const block = target.closest?.("[data-continued-page]") ?? target.closest?.(".pane-page-block");
  const pageNum = block ? Number(block.dataset.continuedPage ?? block.dataset.page) : 0;
  if (pageNum && state && pageNum !== state.currentPage) setCurrentPageFrom(pageNum, pane);
}


function initTextStreamScrolling() {
  const scrollKeys = ["ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End", " "];
  for (const pane of [els.markupPane, els.renderedPane, els.pagePane]) {
    if (!pane) continue;
    const signal = { at: 0, held: false };
    paneUserScroll.set(pane, signal);
    const mark = () => { signal.at = performance.now(); };
    pane.addEventListener("wheel", mark, { passive: true });
    pane.addEventListener("touchmove", mark, { passive: true });
    pane.addEventListener("keydown", (e) => { if (scrollKeys.includes(e.key)) mark(); });
    // Dragging the scrollbar: a press on the scrolling box itself, not on its content (in the Original, its port).
    pane.addEventListener("pointerdown", (e) => {
      if (e.target === pane || e.target.classList?.contains("page-view-port")) signal.held = true;
    });
    // Panning the Original by dragging a page.
    if (pane === els.pagePane) pane.addEventListener("pointermove", () => { if (pagePanDrag?.moved) mark(); });
    window.addEventListener("pointerup", () => { signal.held = false; });
    let frame = 0;
    // The Original's scrolling box (its port) is inside the pane, and replaced with each page: listened to from here.
    pane.addEventListener("scroll", () => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        if (pane === els.pagePane) onOriginalScrolled();
        else {
          onTextPaneScroll(pane);
          if (pane === els.renderedPane) onPreviewScrolled();
        }
      });
    }, { passive: true, capture: pane === els.pagePane });
  }
}

function onTextPaneScroll(pane) {
  if (!state || !isContinuousLayout() || !pane.querySelector(":scope > .pane-page-block")) return;
  const signal = paneUserScroll.get(pane);
  if (!signal || !(signal.held || performance.now() - signal.at < 800)) return;
  const sticky = paneSticky.get(pane);
  if (sticky) {
    const block = pageBlockFor(pane, sticky.page);
    const pr = pane.getBoundingClientRect();
    const br = block?.getBoundingClientRect();
    const visible = br && br.bottom > pr.top && br.top < pr.top + pane.clientHeight;
    if (visible && Math.abs(pane.scrollTop - sticky.scrollTop) < pane.clientHeight / 2) return;
    paneSticky.delete(pane);
  }
  const pageNum = paneCenterPage(pane);
  if (pageNum && pageNum !== state.currentPage) setCurrentPageFrom(pageNum, pane);
}

// --- Continuous page layout: every page in one vertical stream, fit to the pane's width ---

/** The continuous layout applies to documents with pages (a lone markup file is one page). */
function isContinuousLayout() {
  return pageLayoutMode === "continuous" && Boolean(state) && !state.markupOnly;
}

/** The continuous stream of the Original pane, which needs page images. */
function isContinuousPageLayout() {
  return isContinuousLayout() && Boolean(state?.hasPageView);
}

/** One range and one zoom for both layouts: switching between them keeps the zoom. */
function pageZoomMin() {
  return PAGE_ZOOM_MIN;
}

/** The view of the current page: the one that selection, editing and tokens work on. */
function livePageView() {
  return els.pagePane?.querySelector(".page-view.is-live") ?? null;
}

function livePageImg() {
  return livePageView()?.querySelector(":scope > img") ?? null;
}

function liveOverlaySvg() {
  return livePageView()?.querySelector(":scope > svg.overlay") ?? null;
}

function loadPageLayoutMode() {
  try {
    if (localStorage.getItem(PAGE_LAYOUT_MODE_STORAGE_KEY) === "single") pageLayoutMode = "single";
    if (localStorage.getItem(PAGE_FIT_MODE_STORAGE_KEY) === "width") pageFitMode = "width";
  } catch {
    /* ignore unavailable storage */
  }
}

function persistPageLayoutMode() {
  try {
    localStorage.setItem(PAGE_LAYOUT_MODE_STORAGE_KEY, pageLayoutMode);
  } catch {
    /* ignore quota / private mode */
  }
}

function syncPageLayoutButtons() {
  const continuous = pageLayoutMode === "continuous";
  els.pageLayoutSingleBtn?.setAttribute("aria-pressed", String(!continuous));
  els.pageLayoutContinuousBtn?.setAttribute("aria-pressed", String(continuous));
  const width = pageFitMode === "width";
  els.pageFitPageBtn?.setAttribute("aria-pressed", String(!width));
  els.pageFitWidthBtn?.setAttribute("aria-pressed", String(width));
}

function setPageFitMode(mode) {
  if (mode === pageFitMode) return;
  pageFitMode = mode;
  try {
    localStorage.setItem(PAGE_FIT_MODE_STORAGE_KEY, mode);
  } catch {
    /* ignore quota / private mode */
  }
  syncPageLayoutButtons();
  syncPageZoomRange();
  resetPageLayoutCache();
  refreshPageViewLayout();
}

/** The room a page of the Original has at 100%: its scrolling area, inside the scrollbar gutter and the page border. */
function pageFitArea() {
  const port = els.pagePane?.querySelector(".page-view-port");
  let { w, h } = port ? { w: port.clientWidth, h: port.clientHeight } : paneContentSize(els.pagePane);
  if (port) {
    const style = getComputedStyle(port); // the pages' inset, inside the scrolling area
    w -= parseFloat(style.paddingLeft) + parseFloat(style.paddingRight);
    h -= parseFloat(style.paddingTop) + parseFloat(style.paddingBottom);
  }
  return { w: w - PAGE_VIEW_BORDER_PX, h: h - PAGE_VIEW_BORDER_PX };
}

/** The scale at 100% of a page of `imgW` × `imgH` pixels: fitting the pane, or its width (see pageFitMode). */
function fitScaleFor(imgW, imgH, area = pageFitArea()) {
  const { w, h } = area;
  if (!(w > 0 && h > 0 && imgW > 0 && imgH > 0)) return 1;
  return pageFitMode === "width" ? w / imgW : Math.min(w / imgW, h / imgH);
}

/** The zoom slider: its range, value and the mark at 100% (the fit), with what the fit is. */
function syncPageZoomRange() {
  const min = pageZoomMin();
  pageZoomPercent = Math.max(min, pageZoomPercent);
  if (els.pageZoom) {
    els.pageZoom.min = String(min);
    els.pageZoom.setAttribute("aria-valuemin", String(min));
    els.pageZoom.value = String(pageZoomPercent);
    els.pageZoom.setAttribute("aria-valuenow", String(pageZoomPercent));
  }
  // The mark at 100% (the fit), where it is not the end of the range.
  const max = Number(els.pageZoom?.max ?? PAGE_ZOOM_DEFAULT);
  const at = max > min ? (PAGE_ZOOM_DEFAULT - min) / (max - min) : 0;
  els.pageZoomTrack?.style.setProperty("--zoom-fit-at", String(at));
  if (els.pageZoomFitMark) {
    els.pageZoomFitMark.hidden = !(at > 0);
    const fit = pageFitMode === "width" ? "Fit to width" : "Fit the page";
    els.pageZoomFitMark.title = `${fit} (100%)`;
    els.pageZoomFitMark.setAttribute("aria-label", `Zoom: ${fit.toLowerCase()} (100%)`);
  }
  updatePageZoomResetButton();
}

function setPageLayoutMode(mode) {
  if (mode === pageLayoutMode) return;
  pageLayoutMode = mode;
  persistPageLayoutMode();
  syncPageLayoutButtons();
  syncPageZoomRange();
  syncReadingLayoutButtons();
  if (!state || state.markupOnly) return;
  // The selection survives the switch: it is made again once the page is shown the new way.
  const selected = selectedElementId ? state.idToElement?.get(selectedElementId) : null;
  if (selected) state.pendingSelectElement = selected;
  resetPageLayoutCache();
  renderPage(state.currentPage);
}

function renderPageStream(pageNum, segment, elementIds, boxes) {
  const urls = Array.from({ length: state.pageCount }, (_, i) => state.pageImages.get(i + 1) ?? "");
  const fresh = !pageStream
    || !pageStream.port.isConnected
    || pageStream.urls.length !== urls.length
    || pageStream.urls.some((url, i) => url !== urls[i]);
  if (fresh) buildPageStream(urls);
  if (pageStream.state !== state) {
    // Another document state (an edit, an undo): the overlays of every page are out of date.
    pageStream.state = state;
    for (const { wrap } of pageStream.pages) wrap.querySelector(":scope > svg.overlay")?.remove();
  }
  for (const wrap of pageStream.inner.querySelectorAll(".page-view.is-live")) {
    wrap.classList.remove("is-live");
    wrap.querySelector(":scope > svg.overlay")?.remove();
    wrap.querySelector(":scope > svg.token-layer")?.remove();
  }
  const page = pageStream.pages[pageNum - 1];
  if (!page) return;
  page.wrap.classList.add("is-live");
  page.wrap.querySelector(":scope > svg.overlay")?.remove();
  page.img.loading = "eager";
  if (fresh && streamRestore) {
    pageStream.fallbackAspect = streamRestore.fallbackAspect;
    pageStream.loadedAspect = true;
    layoutPageStream({ anchor: null });
    pageStream.port.scrollTop = streamRestore.scrollTop;
    pageStream.port.scrollLeft = streamRestore.scrollLeft;
    pageStream.sticky = { page: pageNum, scrollTop: pageStream.port.scrollTop };
  } else if (fresh) {
    layoutPageStream({ anchor: null });
    scrollStreamToPage(pageNum);
  }
  // Otherwise its load handler builds it.
  if (page.img.complete && page.img.naturalWidth) buildLiveOverlay(page.wrap, page.img, pageNum, segment, elementIds, boxes);
  syncStreamOverlays();
  drawStreamConnectors();
  applyBboxVisibility();
}

function buildPageStream(urls) {
  els.pagePane.innerHTML = "";
  const port = document.createElement("div");
  port.className = "page-view-port page-stream";
  const inner = document.createElement("div");
  inner.className = "page-stream-inner";
  const connectors = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  connectors.setAttribute("class", "overlay page-stream-connectors");
  connectors.setAttribute("aria-hidden", "true");

  const pages = urls.map((url, i) => {
    const pageNum = i + 1;
    const wrap = document.createElement("div");
    wrap.className = "page-view";
    wrap.dataset.page = String(pageNum);
    const img = document.createElement("img");
    img.alt = `Page ${pageNum}`;
    img.loading = "lazy";
    img.decoding = "async";
    wrap.appendChild(img);
    inner.appendChild(wrap);
    const page = { pageNum, wrap, img };
    img.addEventListener("load", () => onStreamImageLoad(page));
    // A page with no overlay (no boxes, or not loaded yet): a click on it still goes to it.
    wrap.addEventListener("click", (e) => {
      if (e.target.closest("svg.overlay")) return;
      if (pagePanSuppressClick) {
        pagePanSuppressClick = false;
        return;
      }
      if (pageNum === state?.currentPage) return;
      activateStreamPage(pageNum);
      if (state?.currentPage === pageNum) selectFirstElementOfPage(pageNum);
    });
    if (url) img.src = url;
    else wrap.classList.add("page-view-missing");
    return page;
  });
  inner.appendChild(connectors);
  port.appendChild(inner);
  els.pagePane.appendChild(port);

  pageStream = {
    port,
    inner,
    connectors,
    pages,
    urls,
    state: null,
    sticky: null,
    scrollFrame: 0,
    fallbackAspect: OVERLAY_REF_IMAGE_HEIGHT / OVERLAY_REF_IMAGE_WIDTH,
  };
  const stream = pageStream;
  // Pages not written yet are veiled from the start while tracing, not once the next trace update gets to them.
  syncTraceUpcomingPages(currentTokenRange());
  // An image loaded before (a live document's next version) is laid out before the next paint, not on its load event.
  queueMicrotask(() => {
    for (const page of pages) if (page.img.complete && page.img.naturalWidth) onStreamImageLoad(page);
  });
  port.addEventListener("scroll", () => {
    if (pageStream !== stream || stream.scrollFrame) return;
    stream.scrollFrame = requestAnimationFrame(() => {
      stream.scrollFrame = 0;
      if (pageStream === stream) onStreamScroll();
    });
  }, { passive: true });
  observePagePaneResize();
}

function onStreamImageLoad(page) {
  const stream = pageStream;
  if (!stream || !stream.pages.includes(page) || !state) return;
  if (!stream.loadedAspect) {
    // Pages that have not loaded yet take the first loaded page's shape, so the stream settles in one go.
    stream.loadedAspect = true;
    stream.fallbackAspect = page.img.naturalHeight / page.img.naturalWidth;
    layoutPageStream();
  } else {
    const anchor = captureStreamAnchor();
    applyStreamImageSize(page.img);
    restoreStreamAnchor(anchor);
  }
  if (page.wrap.classList.contains("is-live") && page.pageNum === state.currentPage
    && !page.wrap.querySelector(":scope > svg.overlay")) {
    buildLiveOverlay(page.wrap, page.img, page.pageNum, state.currentSegment, state.elementIds, state.currentBoxes);
  }
  syncStreamOverlays();
  drawStreamConnectors();
  applyBboxVisibility();
  // The Paged Preview's page takes the shape of this page; the follower the leader's place.
  const canvas = els.renderedPane && pageBlockFor(els.renderedPane, page.pageNum)?.querySelector(".paged-canvas");
  if (canvas && canvas.dataset.imgW !== String(page.img.naturalWidth)) {
    setPagedCanvasAspect(canvas, page.pageNum);
    fitPagedCanvas();
  }
  mirrorPanes();
}

function applyStreamImageSize(img) {
  const aspect = img.naturalWidth && img.naturalHeight ? img.naturalHeight / img.naturalWidth : pageStream.fallbackAspect;
  // A page not loaded yet is sized as one of the shape the stream expects.
  const naturalW = img.naturalWidth || OVERLAY_REF_IMAGE_WIDTH;
  syncPageMargin(img);
  const m = img.parentElement?.pageMargin;
  const fx = m ? 1 + m.l + m.r : 1;
  const fy = m ? 1 + m.t + m.b : 1;
  const w = Math.max(1, Math.floor(fitScaleFor(naturalW * fx, naturalW * aspect * fy) * naturalW * pageZoomFactor()));
  img.style.width = `${w}px`;
  img.style.height = `${Math.floor(w * aspect)}px`;
  applyPageMarginBox(img, w, Math.floor(w * aspect));
  img.style.maxWidth = "none";
  img.style.maxHeight = "none";
  if (img.naturalWidth) img.dataset.layoutReady = "1";
}

/** Sizes every page for the current pane size, fit and zoom, keeping the line at the top of the view in place. */
function layoutPageStream({ anchor = captureStreamAnchor() } = {}) {
  if (!pageStream) return;
  resetPageLayoutCache();
  for (const { img } of pageStream.pages) applyStreamImageSize(img);
  restoreStreamAnchor(anchor);
  for (const svg of pageStream.inner.querySelectorAll(".page-view:not(.is-live) > svg.overlay")) {
    const img = svg.parentElement.querySelector(":scope > img");
    if (img) syncOverlayBadges(img); // their size is set in screen pixels
  }
  const live = livePageImg();
  if (live?.naturalWidth) syncPageViewChrome(live);
  else {
    updatePagePanePanCursor();
    applyBboxVisibility();
  }
  syncStreamOverlays();
  drawStreamConnectors();
}

function captureStreamAnchor() {
  return captureViewAnchor(pageStream?.port, originalPageEls());
}

function restoreStreamAnchor(anchor) {
  if (!pageStream) return;
  applyViewAnchor(pageStream.port, originalPageEls(), anchor);
  if (pageStream.sticky) pageStream.sticky.scrollTop = pageStream.port.scrollTop;
}

/**
 * The place a scroller shows, by the top-left corner of its view: the page there and how far into it, as fractions of
 * its size; or, where the corner is above a page (in the gap before it), that page's top and its distance below the
 * corner. Being relative to the pages, a place carries over to the same pages at another size (a pane keeping its
 * place when they are resized) and to another pane showing them (the Paged Preview and the Original).
 * @param {{ pageNum: number, el: Element }[]} pages
 * @returns {{ pageNum: number, fx: number, fy: number, offY: number } | null}
 */
function captureViewAnchor(scroller, pages) {
  if (!scroller?.isConnected || !pages.length) return null;
  const { top, left } = viewCorner(scroller);
  const page = pages.find((p) => p.el.getBoundingClientRect().bottom > top) ?? pages[pages.length - 1];
  const r = page.el.getBoundingClientRect();
  if (!(r.width > 0 && r.height > 0)) return null;
  const fx = (left - r.left) / r.width;
  if (r.top >= top) return { pageNum: page.pageNum, fx, fy: 0, offY: r.top - top };
  return { pageNum: page.pageNum, fx, fy: (top - r.top) / r.height, offY: 0 };
}

function applyViewAnchor(scroller, pages, anchor) {
  const page = anchor && scroller ? pages.find((p) => p.pageNum === anchor.pageNum) : null;
  if (!page) return;
  const { top, left } = viewCorner(scroller);
  const r = page.el.getBoundingClientRect();
  if (!(r.width > 0 && r.height > 0)) return;
  scroller.scrollTop += r.top + anchor.fy * r.height - (top + anchor.offY);
  scroller.scrollLeft += r.left + anchor.fx * r.width - left;
}

/** The top-left corner of a scroller's view, inside its border and padding: where its content starts, unscrolled. */
function viewCorner(scroller) {
  const sr = scroller.getBoundingClientRect();
  const style = getComputedStyle(scroller);
  return {
    top: sr.top + scroller.clientTop + parseFloat(style.paddingTop),
    left: sr.left + scroller.clientLeft + parseFloat(style.paddingLeft),
  };
}

/** The pages of the Original, in order: the stream's, or the current page alone. */
function originalPageEls() {
  if (pageStream) return pageStream.pages.map((p) => ({ pageNum: p.pageNum, el: p.wrap }));
  const live = livePageView();
  return live && state ? [{ pageNum: state.currentPage, el: live }] : [];
}

/** The pages of the Paged Preview, in order: the stream's canvases, or the current page's alone. */
function previewPageEls() {
  const pane = els.renderedPane;
  if (!pane?.classList.contains("reading-mode-paged")) return [];
  const blocks = [...pane.querySelectorAll(":scope > .pane-page-block")];
  if (blocks.length) {
    return blocks
      .map((block) => ({ pageNum: Number(block.dataset.page), el: block.querySelector(".paged-canvas") }))
      .filter((p) => p.el);
  }
  const canvas = pane.querySelector(".paged-canvas");
  return canvas && state ? [{ pageNum: state.currentPage, el: canvas }] : [];
}

/** The page at a viewport y: the one that spans it, else the nearest. */
function streamPageAt(clientY) {
  let best = null;
  let bestDist = Infinity;
  for (const page of pageStream?.pages ?? []) {
    const r = page.wrap.getBoundingClientRect();
    if (clientY >= r.top && clientY <= r.bottom) return page;
    const dist = Math.min(Math.abs(clientY - r.top), Math.abs(clientY - r.bottom));
    if (dist < bestDist) {
      best = page;
      bestDist = dist;
    }
  }
  return best;
}

/** The current page while scrolling: the one at the vertical centre of the view (the first / last at either end). */
function streamCenterPage() {
  const port = pageStream.port;
  if (port.scrollHeight <= port.clientHeight + 1) return null; // nothing to scroll: keep the current page
  if (port.scrollTop <= 0) return 1;
  if (port.scrollTop + port.clientHeight >= port.scrollHeight - 1) return pageStream.pages.length;
  const portRect = port.getBoundingClientRect();
  return streamPageAt(portRect.top + port.clientHeight / 2)?.pageNum ?? null;
}

function isStreamPageVisible(pageNum) {
  const page = pageStream?.pages[pageNum - 1];
  if (!page) return false;
  const portRect = pageStream.port.getBoundingClientRect();
  const r = page.wrap.getBoundingClientRect();
  return r.bottom > portRect.top && r.top < portRect.top + pageStream.port.clientHeight;
}

function onStreamScroll() {
  syncStreamOverlays();
  if (!state || !isContinuousPageLayout()) return;
  const port = pageStream.port;
  // A page made current by going to it, or by a click, stays current until the view moves well away from it.
  const sticky = pageStream.sticky;
  if (sticky) {
    if (Math.abs(port.scrollTop - sticky.scrollTop) < port.clientHeight / 2 && isStreamPageVisible(sticky.page)) return;
    pageStream.sticky = null;
  }
  const pageNum = streamCenterPage();
  if (pageNum && pageNum !== state.currentPage) {
    state.currentPage = pageNum;
    followCurrentPage(els.pagePane, pageNum);
    renderPage(pageNum);
  }
}

function scrollStreamToPage(pageNum) {
  const page = pageStream?.pages[pageNum - 1];
  if (!page) return;
  const port = pageStream.port;
  // The page lands below the stream's top padding, as the first one starts out: page 1 is at the very top.
  const inset = parseFloat(getComputedStyle(port).paddingTop) || 0;
  port.scrollTop += page.wrap.getBoundingClientRect().top - port.getBoundingClientRect().top - inset;
  pageStream.sticky = { page: pageNum, scrollTop: port.scrollTop };
}

/** Selects the first element of a page that selects on its own (the first one after its <page_break/>). */
function selectFirstElementOfPage(pageNum) {
  let first = null;
  walkElements(state.segments[pageNum - 1] ?? [], (el) => {
    if (first) return;
    const selectable = state.hasPageView
      ? hasOverlayBox(el) && !isElementOverlayHidden(el)
      : resolveSelectionElement(el) === el;
    if (selectable) first = el;
  });
  const id = first ? findElementIdOnPage(first) : null;
  if (id) selectElement(id);
}

/** Makes another page of the stream the current one, where it is (a click on it). */
function activateStreamPage(pageNum) {
  if (!pageStream || !state || pageNum === state.currentPage) return;
  pageStream.sticky = { page: pageNum, scrollTop: pageStream.port.scrollTop };
  state.currentPage = pageNum;
  followCurrentPage(els.pagePane, pageNum);
  renderPage(pageNum);
}

/** Scrolls the stream just enough to show the selected element's bbox. */
function revealSelectionInStream() {
  if (!pageStream || !selectedElementId || !state) return;
  const box = state.currentBoxes?.find((b) => b.elementId === selectedElementId);
  const img = livePageImg();
  if (!box || !img) return;
  const port = pageStream.port;
  const pr = port.getBoundingClientRect();
  const ir = img.getBoundingClientRect();
  const margin = 16;
  const span = (lo, hi, viewLo, viewSize) => {
    if (hi - lo > viewSize - 2 * margin || lo < viewLo + margin) return lo - viewLo - margin;
    if (hi > viewLo + viewSize - margin) return hi - (viewLo + viewSize - margin);
    return 0;
  };
  const top = ir.top + (box.y0 / box.resH) * ir.height;
  const bottom = ir.top + (box.y1 / box.resH) * ir.height;
  const left = ir.left + (box.x0 / box.resW) * ir.width;
  const right = ir.left + (box.x1 / box.resW) * ir.width;
  const dy = top >= pr.top + margin && bottom <= pr.top + port.clientHeight - margin ? 0 : span(top, bottom, pr.top, port.clientHeight);
  const dx = left >= pr.left + margin && right <= pr.left + port.clientWidth - margin ? 0 : span(left, right, pr.left, port.clientWidth);
  if (dy) port.scrollTop += dy;
  if (dx) port.scrollLeft += dx;
  pageStream.sticky = { page: state.currentPage, scrollTop: port.scrollTop };
}

/** A page's elements, ids, boxes and reading-order steps, in the same id space as when it is the current page. */
function streamPageContext(pageNum) {
  return pageContextFor(pageNum);
}

/** A page's elements, ids, boxes and reading-order steps, kept with the document state they belong to. */
function pageContextFor(pageNum) {
  state.pageContexts ??= new Map();
  const cached = state.pageContexts.get(pageNum);
  if (cached) return cached;
  const segment = state.segments[pageNum - 1] ?? [];
  const elementIds = assignElementIds(segment);
  const boxes = collectBoundingBoxes(segment, state.defaultResolution, elementIds);
  const ctx = {
    segment,
    elementIds,
    idToElement: invertElementIds(elementIds),
    boxes,
    readingOrderSteps: collectReadingOrderSteps(segment, elementIds, boxes, state.readingOrder),
  };
  state.pageContexts.set(pageNum, ctx);
  return ctx;
}

/**
 * Pages other than the current one show their overlays too, built while they are near the view and dropped when
 * they are far from it, so a long document does not carry the overlays of every page.
 */
function syncStreamOverlays() {
  if (!pageStream || !state) return;
  const port = pageStream.port;
  const portRect = port.getBoundingClientRect();
  const h = port.clientHeight;
  let built = false;
  for (const page of pageStream.pages) {
    if (page.wrap.classList.contains("is-live")) continue;
    const r = page.wrap.getBoundingClientRect();
    const existing = page.wrap.querySelector(":scope > svg.overlay");
    const near = r.bottom > portRect.top - h && r.top < portRect.top + 2 * h;
    const far = r.bottom < portRect.top - 3 * h || r.top > portRect.top + 4 * h;
    if (existing && far) existing.remove();
    else if (!existing && near && page.img.naturalWidth) built = buildPassiveOverlay(page) || built;
  }
  if (built) applyBboxVisibility();
}

function buildPassiveOverlay(page) {
  const ctx = streamPageContext(page.pageNum);
  if (!ctx.boxes.length) return false;
  const { segment, elementIds, boxes } = ctx;
  const svg = buildOverlay(
    page.img,
    boxes,
    collectCaptionLinks(segment, elementIds, boxes),
    collectXrefLinks(segment, elementIds, boxes),
    ctx.readingOrderSteps,
    collectKeyValueLinks(segment, elementIds, boxes),
    collectFragmentLinks(segment, elementIds, boxes, page.pageNum, new Map()),
    collectFragmentNavItems(segment, elementIds, boxes),
    state.defaultResolution,
    { pageNum: page.pageNum },
  );
  svg.overlayMeta = ctx;
  page.wrap.appendChild(svg);
  syncOverlayBadges(page.img);
  return true;
}

/** An element's bbox in the stream's own coordinates (CSS pixels from the top-left of its content). */
function streamElementRect(el, pageNum) {
  const page = pageStream.pages[pageNum - 1];
  if (!page) return null;
  const ctx = streamPageContext(pageNum);
  const id = ctx.elementIds.get(el);
  const box = id ? ctx.boxes.find((b) => b.elementId === id) : null;
  if (!box) return null;
  const w = page.img.offsetWidth;
  const h = page.img.offsetHeight;
  const left = page.wrap.offsetLeft + page.wrap.clientLeft + page.img.offsetLeft;
  const top = page.wrap.offsetTop + page.wrap.clientTop + page.img.offsetTop;
  return {
    x: left + (box.x0 / box.resW) * w,
    y: top + (box.y0 / box.resH) * h,
    w: ((box.x1 - box.x0) / box.resW) * w,
    h: ((box.y1 - box.y0) / box.resH) * h,
  };
}

/** Draws, over the whole stream, the links between consecutive fragments of a thread that are on different pages. */
function drawStreamConnectors() {
  if (!pageStream || !state) return;
  const svg = pageStream.connectors;
  svg.replaceChildren();
  // Measured without the layer's own (old) size, which would otherwise keep the stream from shrinking.
  svg.setAttribute("width", "0");
  svg.setAttribute("height", "0");
  svg.setAttribute("width", String(pageStream.inner.scrollWidth));
  svg.setAttribute("height", String(pageStream.inner.scrollHeight));
  const defs = ensureOverlayDefs(svg);
  ensureArrowMarker(defs, "fragment-arrowhead", arrowMarkerOptions("fragment"));
  const live = livePageImg();
  const fontSize = live?.naturalWidth
    ? overlayUserLength(OVERLAY_BADGE_FONT_SIZE, live) * (live.offsetWidth / live.naturalWidth)
    : 11;

  for (const [threadId, members] of buildThreadsById(state.docRoot)) {
    for (let i = 0; i < members.length - 1; i += 1) {
      const fromPage = state.elementPageByEl.get(members[i]);
      const toPage = state.elementPageByEl.get(members[i + 1]);
      if (!fromPage || !toPage || fromPage === toPage) continue;
      const from = streamElementRect(members[i], fromPage);
      const to = streamElementRect(members[i + 1], toPage);
      if (!from || !to) continue;
      const start = boxCenter(from);
      const end = boxCenter(to);

      const group = document.createElementNS("http://www.w3.org/2000/svg", "g");
      group.setAttribute("class", "fragment-link page-stream-connector");
      group.setAttribute("data-thread-id", threadId);
      const line = document.createElementNS("http://www.w3.org/2000/svg", "line");
      line.setAttribute("class", "fragment-link-path fragment-link-path-dashed");
      line.setAttribute("x1", String(start.x));
      line.setAttribute("y1", String(start.y));
      line.setAttribute("x2", String(end.x));
      line.setAttribute("y2", String(end.y));
      line.setAttribute("marker-end", "url(#fragment-arrowhead)");
      alignDashedLineToEnd(line, start, end);
      group.appendChild(line);

      const text = document.createElementNS("http://www.w3.org/2000/svg", "text");
      text.setAttribute("class", "fragment-link-label");
      text.setAttribute("x", String((start.x + end.x) / 2));
      text.setAttribute("y", String((start.y + end.y) / 2));
      text.setAttribute("font-size", String(fontSize));
      text.textContent = FRAGMENT_LINK_LABEL_SAME_PAGE;
      group.appendChild(text);
      svg.appendChild(group);
    }
  }
  syncStreamConnectorVisibility(currentSelectedThreadId());
}

function currentSelectedThreadId() {
  const el = selectedElementId ? state?.idToElement?.get(selectedElementId) : null;
  return el ? elementThreadId(el) : null;
}

function syncStreamConnectorVisibility(selectedThreadId) {
  if (!pageStream) return;
  const optionVisible = showAllBboxes && showFragmentLinks;
  for (const g of pageStream.connectors.querySelectorAll(".page-stream-connector")) {
    const clickVisible = Boolean(selectedThreadId) && g.getAttribute("data-thread-id") === selectedThreadId;
    g.classList.toggle("bbox-hidden", !(optionVisible || clickVisible));
  }
}

function observePagedPaneResize() {
  if (pagedPaneResizeObserver || !els.renderedPane) return;
  // The Preview resized: its pages too, then it takes the leader's place again (or gives its own, when it leads).
  pagedPaneResizeObserver = new ResizeObserver(() => {
    fitPagedCanvas();
    mirrorPanes();
  });
  pagedPaneResizeObserver.observe(els.renderedPane);
}

function renderReadingPane(segment, elementIds, boxes, defaultResolution) {
  if (!els.renderedPane) return;
  if (isReadingStreamLayout()) {
    buildReadingStream(state.currentPage);
    markLivePageBlocks(state.currentPage);
    return;
  }
  els.renderedPane.innerHTML = "";
  els.renderedPane.classList.remove("reading-stream");

  // A page without markup: a blank page when Paged, nothing when Flowing.
  if (!segmentHasMarkup(segment) && effectiveReadingLayoutMode() !== "paged" && !isLiveWritingSegment(segment)) {
    els.renderedPane.classList.remove("reading-mode-paged");
    return;
  }

  if (effectiveReadingLayoutMode() === "paged") {
    els.renderedPane.classList.add("reading-mode-paged");
    const canvas = buildPagedView(segment, elementIds, boxes, defaultResolution);
    continueEquationNumbering(canvas, segment);
    applyRtlBlocks(canvas);
    // The page image (in the separate "Original" pane) may have already
    // finished loading before this canvas existed to receive onImageReady's
    // aspect-ratio correction (e.g. it loaded while we were in pageless mode,
    // or before the mode was ever switched to paged) — sync from it now rather
    // than being stuck with the defaultResolution fallback until next page load.
    const existingImg = livePageImg();
    if (existingImg?.naturalWidth && existingImg?.naturalHeight) {
      setPagedCanvasShape(canvas, existingImg.naturalWidth, existingImg.naturalHeight);
    }
    els.renderedPane.appendChild(canvas);
    els.renderedPane.scrollTop = 0;
    els.renderedPane.scrollLeft = 0;
    fitPagedCanvas();
    if (state.tokenData) syncPagedTraceRender(currentTokenRange()); // a new page starts out unwritten while tracing
    observePagedPaneResize();
  } else {
    els.renderedPane.classList.remove("reading-mode-paged");
    const view = buildRenderedView(segment, elementIds, { joins: computeFlowJoins(state.currentPage, elementIds) });
    continueEquationNumbering(view, segment);
    applyRtlBlocks(view);
    els.renderedPane.appendChild(view);
  }
}

const RTL_BLOCKS = "p, h1, h2, h3, h4, h5, h6, li, td, th, figcaption";
/** Inline pieces with no direction of their own, which neither set nor follow the direction of the text around them. */
const DIRECTION_NEUTRAL = ".rendered-formula-inline, code, .rendered-marker, .rendered-checkbox-wrap, img";

/**
 * <rtl> marks right-to-left text, rendered as an isolated run within its line. A block reads in the direction of its
 * first piece of text that has one, as in Unicode's paragraph direction: right to left when that is an <rtl> run (the
 * block is aligned to the right, with its list number or bullet on the right), else left to right. Formulas and code
 * keep their own left-to-right order inside a right-to-left block.
 */
function applyRtlBlocks(root) {
  for (const block of root.querySelectorAll(RTL_BLOCKS)) {
    const direction = firstTextDirection(block);
    if (direction === "rtl") block.dir = "rtl";
    else if (direction === "ltr" && block.parentElement?.closest("[dir=rtl]")) block.dir = "ltr";
  }
  for (const neutral of root.querySelectorAll(".rendered-formula-inline, code")) {
    if (neutral.closest("[dir=rtl]")) neutral.dir = "ltr";
  }
}

/** "rtl" or "ltr" after the first piece of text in `node` that has a direction; null when none has. */
function firstTextDirection(node) {
  for (const child of node.childNodes) {
    if (child.nodeType === Node.TEXT_NODE) {
      if (/\p{L}/u.test(child.textContent)) return "ltr"; // text outside <rtl> reads left to right; digits and punctuation do not decide
    } else if (child.nodeType === Node.ELEMENT_NODE) {
      if (child.localName === "bdi" && child.dir === "rtl") return "rtl";
      if (child.matches(DIRECTION_NEUTRAL)) continue;
      const inside = firstTextDirection(child);
      if (inside) return inside;
    }
  }
  return null;
}

/** Pages render one at a time, so continue KaTeX's equation numbering from earlier pages. */
function continueEquationNumbering(container, segment) {
  const pageIdx = state.segments.indexOf(segment);
  const before = state.segments.slice(0, Math.max(pageIdx, 0)).reduce((n, seg) => n + countEquationNumbers(seg), 0);
  if (before) container.style.counterReset = `katexEqnNo ${before}`;
}

function pageZoomFactor() {
  return pageZoomPercent / PAGE_ZOOM_DEFAULT;
}

/**
 * Convert a legacy overlay length (image pixels as tuned on the demo pages) to SVG user
 * units for the current page. Matches the old demo on-screen size, stays zoom-stable,
 * and scales with page resolution so other images look the same.
 */
function overlayUserLength(baseUserPx, img = livePageImg()) {
  const zoom = pageZoomFactor();
  if (!(zoom > 0)) return baseUserPx;
  if (!img?.naturalWidth || !img.naturalHeight || !els.pagePane) {
    return baseUserPx / zoom;
  }

  // The reference page fitted the way pages are at 100% (see pageFitMode).
  const refFit = fitScaleFor(OVERLAY_REF_IMAGE_WIDTH, OVERLAY_REF_IMAGE_HEIGHT);
  const fitScale = getCachedFitScale(img, els.pagePane);
  if (!(refFit > 0) || !(fitScale > 0)) return baseUserPx / zoom;

  return (baseUserPx * refFit) / (fitScale * zoom);
}

function computePageFitScale(img, pane) {
  return getCachedFitScale(img, pane);
}

function resetPageLayoutCache() {
  pageLayoutCache = null;
}

function paneContentSize(pane) {
  const style = getComputedStyle(pane);
  const padX = parseFloat(style.paddingLeft) + parseFloat(style.paddingRight);
  const padY = parseFloat(style.paddingTop) + parseFloat(style.paddingBottom);
  return {
    w: pane.clientWidth - padX,
    h: pane.clientHeight - padY,
  };
}

/**
 * Sizes the Paged Preview's pages like the Original's (the same fit and zoom, in its own pane), keeping the line at
 * the top of its view in place. Fitting the content of their boxes is costly: pages are fitted near the view only, those
 * never fitted at once, the others once the size settles, and the rest as they come into view.
 */
function fitPagedCanvas() {
  const pane = els.renderedPane;
  if (!pane?.classList.contains("reading-mode-paged")) return;
  const pages = previewPageEls();
  if (!pages.length) return;
  const anchor = captureViewAnchor(pane, pages);
  for (const { el } of pages) sizePagedCanvas(el);
  applyViewAnchor(pane, pages, anchor);
  fitPagedSlotsNearView({ firstOnly: true });
  schedulePagedSlotFit();
}

/** The room a Paged page has at 100%: the Preview's content box, inside its scrollbar gutter and the page's border. */
function previewFitArea() {
  const { w, h } = paneContentSize(els.renderedPane);
  return { w: w - PAGE_VIEW_BORDER_PX, h: h - PAGE_VIEW_BORDER_PX };
}

function sizePagedCanvas(canvas) {
  // Until its page image is known, a page is taken to have the shape of the reference page.
  const aspectW = Number(canvas.dataset.aspectW) || OVERLAY_REF_IMAGE_WIDTH;
  const aspectH = Number(canvas.dataset.aspectH) || OVERLAY_REF_IMAGE_HEIGHT;
  const w = Math.max(1, Math.floor(fitScaleFor(aspectW, aspectH, previewFitArea()) * aspectW * pageZoomFactor()));
  canvas.style.width = `${w}px`;
  canvas.style.height = `${Math.floor((w * aspectH) / aspectW)}px`;
}

/** Gives a Paged page the shape of its page image, at once when the Original has it loaded, else once it loads. */
function setPagedCanvasAspect(canvas, pageNum) {
  const set = (img) => setPagedCanvasShape(canvas, img.naturalWidth, img.naturalHeight);
  const shown = pageStream?.pages[pageNum - 1]?.img ?? (pageNum === state?.currentPage ? livePageImg() : null);
  if (shown?.naturalWidth) {
    set(shown);
    return;
  }
  loadPageImageElement(state?.pageImages?.get(pageNum)).then((img) => {
    if (!img?.naturalWidth || !canvas.isConnected) return;
    set(img);
    fitPagedCanvas();
    mirrorPanes();
  });
}

let pagedSlotFitTimer = 0;

function schedulePagedSlotFit(delay = 150) {
  clearTimeout(pagedSlotFitTimer);
  pagedSlotFitTimer = setTimeout(() => fitPagedSlotsNearView(), delay);
}

/** Fits the content of the boxes of the Paged pages near the view, where their size changed since. */
function fitPagedSlotsNearView({ firstOnly = false } = {}) {
  const pane = els.renderedPane;
  if (!pane?.classList.contains("reading-mode-paged")) return;
  const top = pane.getBoundingClientRect().top;
  const h = pane.clientHeight;
  for (const { el } of previewPageEls()) {
    const r = el.getBoundingClientRect();
    if (r.bottom < top - h || r.top > top + 2 * h) continue;
    const key = `${el.style.width}x${el.style.height}`;
    if (el.dataset.fitKey === key || (firstOnly && el.dataset.fitKey)) continue;
    el.dataset.fitKey = key;
    for (const slot of el.querySelectorAll(".paged-el-slot")) fitSlotContent(slot);
  }
}

// --- The Paged Preview mirrors the Original: the same place at the top of both views, whichever one is scrolled ---

/** Which of the two the other follows: the one the user scrolled last ("page", the Original, at first). */
let mirrorLeader = "page";

function isPreviewMirrored() {
  return Boolean(state?.hasPageView)
    && isPaneVisible("page")
    && isPaneVisible("reading")
    && Boolean(els.renderedPane?.classList.contains("reading-mode-paged"));
}

/** Brings the follower to the leader's place (or `from`'s). */
function mirrorPanes(from = mirrorLeader) {
  if (!isPreviewMirrored()) return;
  const original = [pageViewScrollPane(), originalPageEls()];
  const preview = [els.renderedPane, previewPageEls()];
  const [[src, srcPages], [dst, dstPages]] = from === "page" ? [original, preview] : [preview, original];
  applyViewAnchor(dst, dstPages, captureViewAnchor(src, srcPages));
}

/** True while `pane` is being scrolled by the user, and more recently than the other mirrored pane. */
function isUserScrollLead(pane, other) {
  const signal = paneUserScroll.get(pane);
  if (!signal || !(signal.held || performance.now() - signal.at < 800)) return false;
  const rival = paneUserScroll.get(other);
  return !rival?.held && (signal.held || signal.at >= (rival?.at ?? 0));
}

function onOriginalScrolled() {
  if (!isPreviewMirrored() || !isUserScrollLead(els.pagePane, els.renderedPane)) return;
  mirrorLeader = "page";
  mirrorPanes("page");
}

function onPreviewScrolled() {
  if (!els.renderedPane?.classList.contains("reading-mode-paged")) return;
  fitPagedSlotsNearView();
  if (!isPreviewMirrored() || !isUserScrollLead(els.renderedPane, els.pagePane)) return;
  mirrorLeader = "reading";
  mirrorPanes("reading");
}

function getCachedFitScale(img) {
  // The page fits with its margin, if any (see pageMarginFor()).
  const m = img?.parentElement?.pageMargin;
  const imgW = (img?.naturalWidth || 0) * (m ? 1 + m.l + m.r : 1);
  const imgH = (img?.naturalHeight || 0) * (m ? 1 + m.t + m.b : 1);
  const { w, h } = pageFitArea();
  const c = pageLayoutCache;
  if (c && c.w === w && c.h === h && c.imgW === imgW && c.imgH === imgH && c.mode === pageFitMode) return c.fitScale;
  const fitScale = fitScaleFor(imgW, imgH);
  pageLayoutCache = { w, h, imgW, imgH, mode: pageFitMode, fitScale };
  return fitScale;
}

/** How far off the page its locations reach (e.g. a photographed sheet's corners), as fractions of the page's width
 * and height per side, with room for the handles: the margin the Original shows around the page; null for none. */
const PAGE_MARGIN_MAX = 0.5;
const PAGE_MARGIN_PAD = 0.02;
function offPageReach(boxes) {
  let l = 0, t = 0, r = 0, b = 0;
  for (const box of boxes ?? []) {
    for (const [x, y] of box.quad ?? [[box.x0, box.y0], [box.x1, box.y1]]) {
      const fx = x / box.resW;
      const fy = y / box.resH;
      l = Math.max(l, -fx);
      r = Math.max(r, fx - 1);
      t = Math.max(t, -fy);
      b = Math.max(b, fy - 1);
    }
  }
  // Not for rounding's sake.
  const EPS = 1e-6;
  [l, t, r, b] = [l, t, r, b].map((v) => (v > EPS ? v : 0));
  if (!(l > 0 || t > 0 || r > 0 || b > 0)) return null;
  const side = (v) => (v > 0 ? Math.min(PAGE_MARGIN_MAX, v + PAGE_MARGIN_PAD) : 0);
  return { l: side(l), t: side(t), r: side(r), b: side(b) };
}

function pageMarginFor(pageNum) {
  if (!state?.segments || !pageNum) return null;
  const boxes = pageNum === state.currentPage && state.currentBoxes ? state.currentBoxes : pageContextFor(pageNum).boxes;
  return offPageReach(boxes);
}

/** Takes the page's margin for its current locations onto its view (before sizing it); true if it changed. */
function syncPageMargin(img) {
  const wrap = img?.parentElement;
  if (!wrap) return false;
  const m = pageMarginFor(Number(wrap.dataset.page) || state?.currentPage);
  const changed = JSON.stringify(m) !== JSON.stringify(wrap.pageMargin ?? null);
  wrap.pageMargin = m;
  return changed;
}

/** Lays the page's margin out around its image of `w` × `h` screen pixels. */
function applyPageMarginBox(img, w, h) {
  const wrap = img.parentElement;
  const m = wrap?.pageMargin;
  if (!wrap) return;
  wrap.classList.toggle("has-page-margin", Boolean(m));
  wrap.style.padding = m ? `${m.t * h}px ${m.r * w}px ${m.b * h}px ${m.l * w}px` : "";
  wrap.style.setProperty("--page-inset-t", `${m ? m.t * h : 0}px`);
  wrap.style.setProperty("--page-inset-l", `${m ? m.l * w : 0}px`);
  wrap.style.setProperty("--page-img-w", `${w}px`);
  wrap.style.setProperty("--page-img-h", `${h}px`);
}

function applyPageImageSize(img, pane = els.pagePane) {
  if (!img?.naturalWidth || !img.naturalHeight) return false;
  syncPageMargin(img);
  pageZoomPercent = Math.max(pageZoomMin(), pageZoomPercent);
  const fitScale = getCachedFitScale(img, pane);
  const scale = fitScale * (pageZoomPercent / PAGE_ZOOM_DEFAULT);
  const w = Math.floor(img.naturalWidth * scale);
  const h = Math.floor(img.naturalHeight * scale);
  const nextW = `${w}px`;
  const nextH = `${h}px`;
  const unchanged = img.style.width === nextW && img.style.height === nextH;
  applyPageMarginBox(img, w, h);
  if (!unchanged) {
    img.style.width = nextW;
    img.style.height = nextH;
    img.style.maxWidth = "none";
    img.style.maxHeight = "none";
  }
  img.dataset.layoutReady = "1";
  return !unchanged;
}

function syncPageViewChrome(img) {
  syncOverlayBadges(img);
  syncTokenLayer(img);
  syncLiveVeil(img);
  updatePagePanePanCursor();
  applyBboxVisibility();
  syncBboxHandles(); // their size is set in screen pixels: redraw for the new zoom
}

function applyPageLayout(img, pane = els.pagePane) {
  applyPageImageSize(img, pane);
  syncPageViewChrome(img);
}

let pageLayoutFrame = 0;

function refreshPageViewLayout() {
  if (!els.pagePane) return;
  cancelAnimationFrame(pageLayoutFrame);
  pageLayoutFrame = requestAnimationFrame(() => {
    pageLayoutFrame = 0;
    scheduleOverlayRebuild();
    if (pageStream) layoutPageStream();
    else {
      const img = livePageImg();
      if (img?.naturalWidth) {
        const anchor = captureViewAnchor(pageViewScrollPane(), originalPageEls());
        applyPageLayout(img);
        applyViewAnchor(pageViewScrollPane(), originalPageEls(), anchor);
      }
    }
    // The zoom and the fit are the Paged Preview's too; then the follower takes the leader's place again.
    fitPagedCanvas();
    mirrorPanes();
  });
}

/** Measuring text forces a layout, and a page can have hundreds of badges with a few different labels. */
const overlayBadgeSizes = new Map();

function overlayBadgeLayout(svg, text, fontSizeUser) {
  const key = `${fontSizeUser}|${text}`;
  const known = overlayBadgeSizes.get(key);
  if (known) return known;
  const padXUser = overlayUserLength(OVERLAY_BADGE_PAD_X);
  const padYUser = overlayUserLength(OVERLAY_BADGE_PAD_Y);
  const probe = document.createElementNS("http://www.w3.org/2000/svg", "text");
  probe.setAttribute("class", "overlay-badge-label");
  probe.setAttribute("font-size", String(fontSizeUser));
  probe.setAttribute("font-weight", "700");
  probe.setAttribute("text-anchor", "start");
  probe.setAttribute("dominant-baseline", "text-before-edge");
  probe.setAttribute("visibility", "hidden");
  probe.textContent = String(text);
  svg.appendChild(probe);

  let width;
  let height;
  try {
    const bbox = probe.getBBox();
    width = bbox.width + padXUser * 2;
    height = bbox.height + padYUser * 2;
    if (bbox.width > 0) overlayBadgeSizes.set(key, { width, height }); // nothing to measure while hidden
  } catch {
    const label = String(text);
    width = overlayUserLength(label.length * OVERLAY_BADGE_FONT_SIZE * 0.55 + OVERLAY_BADGE_PAD_X * 2);
    height = overlayUserLength(OVERLAY_BADGE_FONT_SIZE * 1.1 + OVERLAY_BADGE_PAD_Y * 2);
  }
  probe.remove();
  return { width, height };
}

function appendOverlayBadge(svg, anchorX, anchorY, text, { extraClass, elementId, into = svg }) {
  const fontSize = overlayUserLength(OVERLAY_BADGE_FONT_SIZE);
  const { width, height } = overlayBadgeLayout(svg, text, fontSize);
  const radius = overlayUserLength(OVERLAY_BADGE_RADIUS_SCREEN_PX);
  // Whole within the overlay (the page, and its margin if any), not cut off at its edge.
  const vb = svg.viewBox?.baseVal;
  if (vb?.width > width && vb?.height > height) {
    anchorX = Math.min(Math.max(anchorX, vb.x + width / 2), vb.x + vb.width - width / 2);
    anchorY = Math.min(Math.max(anchorY, vb.y + height / 2), vb.y + vb.height - height / 2);
  }

  const badge = document.createElementNS("http://www.w3.org/2000/svg", "g");
  badge.setAttribute("class", `overlay-badge ${extraClass}`);
  badge.setAttribute("data-element-id", elementId);

  const bg = document.createElementNS("http://www.w3.org/2000/svg", "rect");
  bg.setAttribute("class", "overlay-badge-bg");
  bg.setAttribute("x", String(anchorX - width / 2));
  bg.setAttribute("y", String(anchorY - height / 2));
  bg.setAttribute("width", String(width));
  bg.setAttribute("height", String(height));
  bg.setAttribute("rx", String(radius));
  bg.setAttribute("ry", String(radius));
  badge.appendChild(bg);

  const label = document.createElementNS("http://www.w3.org/2000/svg", "text");
  label.setAttribute("class", "overlay-badge-label");
  label.setAttribute("x", String(anchorX));
  label.setAttribute("y", String(anchorY));
  label.setAttribute("font-size", String(fontSize));
  label.textContent = String(text);
  badge.appendChild(label);

  into.appendChild(badge);
  return badge;
}

function syncOverlayBadges(img) {
  const svg = img.parentElement?.querySelector("svg.overlay");
  const meta = svg?.overlayMeta ?? state?.pageViewOverlay;
  if (!svg || !img.naturalWidth || !meta) return;

  svg.querySelectorAll(".element-badge").forEach((badge) => badge.remove());
  if (!showAllBboxes || !showLayoutBadges) return;

  const boxes = sortedOverlayBoxes(meta.boxes ?? []);

  const badges = document.createDocumentFragment(); // added all at once, so that no badge forces a layout for the next
  for (const b of boxes) {
    // At a quadrilateral's first corner, where its content starts (and its tick is): its upright bounds' top-left can be
    // far from it when it is turned.
    const corner = boxPixelQuad(b, img)?.[0];
    const { x, y } = corner ? { x: corner[0], y: corner[1] } : boxPixelRect(b, img);
    appendOverlayBadge(svg, x, y, b.tag, {
      extraClass: `element-badge ${kindClassForTag(b.kind)}`,
      elementId: b.elementId,
      into: badges,
    });
  }
  svg.appendChild(badges);
}

function splitIntoSegments(root) {
  const body = childElements(root).filter((el) => localName(el) !== "head");
  /** @type {Element[][]} */
  const segments = [[]];
  for (const el of body) {
    if (localName(el) === "page_break") {
      segments.push([]);
    } else {
      segments[segments.length - 1].push(el);
    }
  }
  return segments.length ? segments : [[]];
}

function segmentHasMarkup(segment) {
  return segment.some((el) => el.nodeType === Node.ELEMENT_NODE);
}

function readDefaultResolution(head) {
  const fallback = { width: 512, height: 512 };
  if (!head) return fallback;
  const dr = childElements(head).find((el) => localName(el) === "default_resolution");
  if (!dr) return fallback;
  const w = parseInt(dr.getAttribute("width") ?? "512", 10);
  const h = parseInt(dr.getAttribute("height") ?? "512", 10);
  return {
    width: Number.isFinite(w) && w > 0 ? w : 512,
    height: Number.isFinite(h) && h > 0 ? h : 512,
  };
}

/** @returns {Map<Element, string>} */
function assignElementIds(segment) {
  const ids = new Map();
  let counter = 0;
  walkElements(segment, (el) => {
    ids.set(el, `el-${counter++}`);
  });
  return ids;
}

/** @returns {Map<string, Element>} */
function invertElementIds(elementIds) {
  const idToElement = new Map();
  for (const [el, id] of elementIds) idToElement.set(id, el);
  return idToElement;
}

function isSemanticElement(el) {
  return SEMANTIC_TAGS.has(localName(el));
}

function isVirtualTextHost(el) {
  const tag = localName(el);
  return tag === "ldiv" || CELL_CONTENT_TAGS.has(tag);
}

function xmlContains(target, ancestor) {
  let node = target;
  while (node) {
    if (node === ancestor) return true;
    node = node.parentNode;
  }
  return false;
}

function findListVirtualTextHost(list, target) {
  const nodes = [...list.childNodes];
  let i = skipContainerLevelHead(nodes, 0);
  while (i < nodes.length) {
    const node = nodes[i];
    if (node.nodeType !== Node.ELEMENT_NODE || localName(node) !== "ldiv") {
      i += 1;
      continue;
    }
    const ldiv = node;
    i += 1;
    const end = skipUntilListItemBoundary(nodes, i);
    if (target === ldiv || nodes.slice(i, end).some((n) => xmlContains(target, n))) {
      return ldiv;
    }
    i = end;
  }
  return null;
}

function findTableVirtualTextHost(container, target) {
  const nodes = [...container.childNodes];
  let i = skipContainerLevelHead(nodes, 0);
  while (i < nodes.length) {
    const node = nodes[i];
    if (node.nodeType !== Node.ELEMENT_NODE) {
      i += 1;
      continue;
    }
    const tag = localName(node);
    if (tag === "nl" || CELL_SPAN_TAGS.has(tag) || !isCellToken(tag)) {
      i += 1;
      continue;
    }
    const cell = node;
    i += 1;
    const end = skipUntilCellBoundary(nodes, i);
    if (target === cell || nodes.slice(i, end).some((n) => xmlContains(target, n))) {
      return cell;
    }
    i = end;
  }
  return null;
}

function isListOrOtslContainer(el) {
  const tag = localName(el);
  return tag === "list" || OTSL_CONTAINER_TAGS.has(tag);
}

function findVirtualTextHost(xmlEl) {
  let node = xmlEl;
  while (node) {
    const parent = node.parentElement;
    if (!parent) return null;
    const tag = localName(parent);
    if (tag === "list") {
      const host = findListVirtualTextHost(parent, xmlEl);
      if (host) return host;
    }
    if (OTSL_CONTAINER_TAGS.has(tag)) {
      const host = findTableVirtualTextHost(parent, xmlEl);
      if (host) return host;
    }
    node = parent;
  }
  return null;
}

/**
 * Selection unit inside a `<track>`: a cue block is its `<bdiv/>` plus everything up
 * to the next sibling `<bdiv/>` (spec: Tracks), so any node in it resolves to that
 * `<bdiv/>`. The `<cover>` and the semantic elements of a turn are units of their
 * own; the track's head resolves normally.
 */
function findTrackSelectionHost(xmlEl) {
  let child = xmlEl;
  while (child.parentNode && !(child.parentNode.nodeType === Node.ELEMENT_NODE && localName(child.parentNode) === "track")) {
    child = child.parentNode;
  }
  if (!child.parentNode) return null;
  if (child.nodeType === Node.ELEMENT_NODE && localName(child) === "cover") return child;
  // Semantic elements of a transcript turn are units of their own, as in a list item.
  if (child.nodeType === Node.ELEMENT_NODE && isSemanticElement(child) && !HEAD_TAGS.has(localName(child))) return null;
  for (let n = child; n; n = n.previousSibling) {
    if (n.nodeType === Node.ELEMENT_NODE && localName(n) === "bdiv") return n;
  }
  return null;
}

function resolveSelectionElement(xmlEl) {
  if (!xmlEl) return null;
  // A plain marker of a list item is edited with the item itself; one with elements of its own on its own.
  if (localName(xmlEl) === "marker" && !childElements(xmlEl).length && xmlEl.parentElement && localName(xmlEl.parentElement) === "ldiv") return xmlEl.parentElement;
  const trackHost = findTrackSelectionHost(xmlEl);
  if (trackHost) return trackHost;
  if (isSemanticElement(xmlEl) || isVirtualTextHost(xmlEl)) return xmlEl;
  // The closest semantic element, unless a list or table comes first: what is in one (its head, a row's end, an item's
  // or cell's text…) is its own or its item's or cell's, never what holds the list or table (a group, a surface…).
  let node = xmlEl.parentElement;
  while (node) {
    const tag = localName(node);
    if (tag === "doclang" || isListOrOtslContainer(node)) break;
    if (isSemanticElement(node)) return node;
    node = node.parentElement;
  }

  const virtualHost = findVirtualTextHost(xmlEl);
  if (virtualHost) return virtualHost;

  node = xmlEl.parentElement;
  while (node) {
    const tag = localName(node);
    if (tag === "doclang") break;
    if (isSemanticElement(node) || isVirtualTextHost(node)) return node;
    node = node.parentElement;
  }

  return null;
}

function resolveSelectionElementId(rawElementId) {
  if (!rawElementId || !state?.idToElement || !state.elementIds) return null;
  const xmlEl = state.idToElement.get(rawElementId);
  if (!xmlEl) return null;
  const resolved = resolveSelectionElement(xmlEl);
  return resolved ? state.elementIds.get(resolved) ?? null : null;
}

function resolveMarkupClickTarget(eventTarget) {
  if (!state) return null;

  const ghostText = eventTarget.closest(".markup-el-virtual-text");
  if (ghostText?.hasAttribute("data-element-id")) {
    return ghostText.getAttribute("data-element-id");
  }

  const markupEl = eventTarget.closest(".markup-el[data-element-id]");
  if (!markupEl) return null;
  return resolveSelectionElementId(markupEl.getAttribute("data-element-id"));
}

/**
 * Which level of a list item a click is on: its virtual text (the ghost <text> in the source, the text in the
 * reading view) or the item itself (the <ldiv/> line, its <marker>, the rendered bullet).
 */
function clickFacet(eventTarget, ghostSelector, itemSelector) {
  if (eventTarget.closest(ghostSelector)) return "text";
  const host = eventTarget.closest(`${itemSelector}[data-element-id]`);
  const el = host ? state?.idToElement?.get(host.getAttribute("data-element-id")) : null;
  const resolved = el ? resolveSelectionElement(el) : null;
  return resolved && isListItem(resolved) ? "item" : "text";
}

function resolveRenderedClickTarget(eventTarget) {
  const ghostText = eventTarget.closest(".rendered-el-virtual-text");
  if (ghostText?.hasAttribute("data-element-id")) {
    return ghostText.getAttribute("data-element-id");
  }

  const renderedEl = eventTarget.closest(".rendered-el[data-element-id]");
  if (!renderedEl) return null;
  return resolveSelectionElementId(renderedEl.getAttribute("data-element-id"));
}

/** @returns {{ kind: string, tag: string, elementId: string, layer: string, x0: number, y0: number, x1: number, y1: number, resW: number, resH: number }[]} */
function collectBoundingBoxes(segment, defaultResolution, elementIds) {
  /** @type {{ kind: string, tag: string, elementId: string, layer: string, x0: number, y0: number, x1: number, y1: number, resW: number, resH: number }[]} */
  const boxes = [];
  const open = isStreamingEntry(fileCatalog[activeFileIndex]) ? liveOpenElements() : null;
  walkElements(segment, (el) => {
    const locs = headLocations(el);
    if (!isLocationBlock(locs) || (open?.has(el) && liveLocationUnfinished(el))) return;
    const elementId = elementIds.get(el);
    if (!elementId) return;
    pushBoundingBox(
      boxes,
      locs,
      defaultResolution,
      localName(el),
      elementLabel(el),
      elementId,
      elementLayer(el),
    );
  });
  walkElements(segment, (el) => {
    const tag = localName(el);
    if (tag === "list") collectListVirtualTextBoxes(el, defaultResolution, boxes, elementIds);
    else if (tag === "table" || tag === "index" || tag === "tabular") {
      collectTableVirtualTextBoxes(el, defaultResolution, boxes, elementIds);
    }
  });
  return boxes;
}

/** @returns {{ captionBox: object, hostBox: object, captionElementId: string, hostElementId: string }[]} */
function collectCaptionLinks(segment, elementIds, boxes) {
  const boxById = new Map(boxes.map((b) => [b.elementId, b]));
  /** @type {{ captionBox: object, hostBox: object, captionElementId: string, hostElementId: string }[]} */
  const links = [];
  walkElements(segment, (el) => {
    if (localName(el) !== "caption") return;
    const captionId = elementIds.get(el);
    const captionBox = captionId ? boxById.get(captionId) : null;
    if (!captionBox) return;
    const host = el.parentElement;
    if (!host || !isLocationBlock(headLocations(host))) return;
    const hostId = elementIds.get(host);
    const hostBox = hostId ? boxById.get(hostId) : null;
    if (!hostBox) return;
    links.push({
      captionBox,
      hostBox,
      captionElementId: captionId,
      hostElementId: hostId,
    });
  });
  return links;
}

/** @returns {{ fromBox: object, toBox: object, fromElementId: string, toElementId: string }[]} */
function collectXrefLinks(segment, elementIds, boxes) {
  const boxById = new Map(boxes.map((b) => [b.elementId, b]));
  /** @type {Map<string, { elementId: string, box: object }[]>} */
  const threadsById = new Map();

  walkElements(segment, (el) => {
    const elementId = elementIds.get(el);
    const box = elementId ? boxById.get(elementId) : null;
    if (!box) return;
    for (const thread of childElements(el)) {
      if (localName(thread) !== "thread") continue;
      const threadId = thread.getAttribute("thread_id");
      if (!threadId) continue;
      if (!threadsById.has(threadId)) threadsById.set(threadId, []);
      threadsById.get(threadId).push({ elementId, box });
    }
  });

  /** @type {{ fromBox: object, toBox: object, fromElementId: string, toElementId: string }[]} */
  const links = [];
  walkElements(segment, (el) => {
    const xrefs = childElements(el).filter((c) => localName(c) === "xref");
    if (!xrefs.length) return;

    const from = findNearestLocatedBox(el, elementIds, boxById);
    if (!from) return;

    for (const xref of xrefs) {
      const threadId = xref.getAttribute("thread_id");
      if (!threadId) continue;
      for (const { elementId: toId, box: toBox } of threadsById.get(threadId) ?? []) {
        if (toId === from.elementId) continue;
        links.push({
          fromBox: from.box,
          toBox,
          fromElementId: from.elementId,
          toElementId: toId,
        });
      }
    }
  });
  return links;
}

/**
 * Key → value arrows within each <field_item>. Each <value> pairs with its nearest
 * preceding <key> (values ahead of the first key pair with that first key); pairs
 * where either side lacks a bbox are skipped.
 * @returns {{ fromBox: object, toBox: object, fromElementId: string, toElementId: string }[]}
 */
function collectKeyValueLinks(segment, elementIds, boxes) {
  const boxById = new Map(boxes.map((b) => [b.elementId, b]));
  /** @type {{ fromBox: object, toBox: object, fromElementId: string, toElementId: string }[]} */
  const links = [];
  walkElements(segment, (el) => {
    if (localName(el) !== "field_item") return;
    const children = childElements(el);
    let key = children.find((c) => localName(c) === "key") ?? null;
    for (const child of children) {
      const tag = localName(child);
      if (tag === "key") {
        key = child;
        continue;
      }
      if (tag !== "value" || !key) continue;
      const keyId = elementIds.get(key);
      const valueId = elementIds.get(child);
      const keyBox = keyId ? boxById.get(keyId) : null;
      const valueBox = valueId ? boxById.get(valueId) : null;
      if (!keyBox || !valueBox) continue;
      links.push({ fromBox: keyBox, toBox: valueBox, fromElementId: keyId, toElementId: valueId });
    }
  });
  return links;
}

/** @returns {{ fromBox: object, toBox: object | null, fromElementId: string, toElementId: string | null, threadId: string, targetCorner?: "tl" | "br" }[]} */
function collectFragmentLinks(segment, elementIds, boxes, pageNum, threadPagesById) {
  const boxById = new Map(boxes.map((b) => [b.elementId, b]));
  /** @type {Map<string, { elementId: string, box: object }[]>} */
  const onPage = new Map();

  walkElements(segment, (el) => {
    const thread = firstHeadChild(el, "thread");
    const threadId = thread?.getAttribute("thread_id");
    if (!threadId) return;
    const elementId = elementIds.get(el);
    const box = elementId ? boxById.get(elementId) : null;
    if (!box) return;
    if (!onPage.has(threadId)) onPage.set(threadId, []);
    onPage.get(threadId).push({ elementId, box });
  });

  const segmentEls = new Set();
  walkElements(segment, (el) => segmentEls.add(el));

  /** @type {{ fromBox: object, toBox: object | null, fromElementId: string, toElementId: string | null, threadId: string, targetCorner?: "tl" | "br" }[]} */
  const links = [];

  for (const [threadId, members] of onPage) {
    if (members.length >= 2) {
      for (let i = 0; i < members.length - 1; i += 1) {
        links.push({
          fromBox: members[i].box,
          toBox: members[i + 1].box,
          fromElementId: members[i].elementId,
          toElementId: members[i + 1].elementId,
          threadId,
        });
      }
      continue;
    }

    if (members.length !== 1) continue;
    const threadPages = threadPagesById.get(threadId);
    if (!threadPages) continue;
    const hasPrevious = [...threadPages].some((p) => p < pageNum);
    const hasFollowing = [...threadPages].some((p) => p > pageNum);
    if (!hasPrevious && !hasFollowing) continue;

    const base = {
      fromBox: members[0].box,
      toBox: null,
      fromElementId: members[0].elementId,
      toElementId: null,
      threadId,
    };
    if (hasPrevious) links.push({ ...base, targetCorner: "tl" });
    if (hasFollowing) links.push({ ...base, targetCorner: "br" });
  }

  return links;
}

function isReadingOrderUnit(el) {
  const tag = localName(el);
  if (tag === "caption") return true;
  if (HEAD_TAGS.has(tag) || tag === "location" || tag === "h_thread" || tag === "page_break") return false;
  if (tag === "nl" || CELL_SPAN_TAGS.has(tag)) return false;
  if (RENDER_FORMAT_TAGS.has(tag) || tag === "src" || tag === "checkbox") return false;
  return true;
}

/** @returns {Map<string, Element[]>} */
function buildThreadsById(docRoot) {
  const map = new Map();
  const roots = childElements(docRoot).filter((el) => localName(el) !== "head");
  walkElements(roots, (el) => {
    for (const child of childElements(el)) {
      if (localName(child) !== "thread") continue;
      const threadId = child.getAttribute("thread_id");
      if (!threadId) continue;
      if (!map.has(threadId)) map.set(threadId, []);
      map.get(threadId).push(el);
    }
  });
  return map;
}

/** @returns {Map<Element, number>} */
function buildElementPageMap(segments) {
  const elementPage = new Map();
  segments.forEach((segment, idx) => {
    const pageNum = idx + 1;
    walkElements(segment, (el) => elementPage.set(el, pageNum));
  });
  return elementPage;
}

/** @returns {Map<string, Set<number>>} */
function buildThreadPagesById(docRoot, elementPageByEl) {
  /** @type {Map<string, Set<number>>} */
  const threadPagesById = new Map();
  for (const [threadId, elements] of buildThreadsById(docRoot)) {
    const pages = new Set();
    for (const el of elements) {
      const page = elementPageByEl.get(el);
      if (page) pages.add(page);
    }
    if (pages.size) threadPagesById.set(threadId, pages);
  }
  return threadPagesById;
}

/** @returns {Map<Element, { prev: Element | null, next: Element | null }>} */
function buildThreadNavByElement(docRoot) {
  /** @type {Map<Element, { prev: Element | null, next: Element | null }>} */
  const nav = new Map();
  for (const [, elements] of buildThreadsById(docRoot)) {
    for (let i = 0; i < elements.length; i += 1) {
      nav.set(elements[i], {
        prev: i > 0 ? elements[i - 1] : null,
        next: i < elements.length - 1 ? elements[i + 1] : null,
      });
    }
  }
  return nav;
}

/** @returns {{ elementId: string, box: object, hasPrev: boolean, hasNext: boolean }[]} */
function collectFragmentNavItems(segment, elementIds, boxes) {
  if (!state?.threadNavByElement) return [];
  const boxById = new Map(boxes.map((b) => [b.elementId, b]));
  /** @type {{ elementId: string, box: object, hasPrev: boolean, hasNext: boolean }[]} */
  const items = [];
  walkElements(segment, (el) => {
    const nav = state.threadNavByElement.get(el);
    if (!nav || (!nav.prev && !nav.next)) return;
    const elementId = elementIds.get(el);
    const box = elementId ? boxById.get(elementId) : null;
    if (!box) return;
    items.push({
      elementId,
      box,
      hasPrev: nav.prev !== null,
      hasNext: nav.next !== null,
    });
  });
  return items;
}

function findElementIdOnPage(el) {
  if (!state?.elementIds) return null;
  for (const [node, id] of state.elementIds) {
    if (node === el) return id;
  }
  return null;
}

function navigateThreadFragment(elementId, direction) {
  const el = state?.idToElement?.get(elementId);
  if (!el) return;
  const nav = state?.threadNavByElement?.get(el);
  if (!nav) return;
  const target = direction === "prev" ? nav.prev : nav.next;
  if (!target) return;
  const page = state.elementPageByEl.get(target);
  if (!page) return;
  if (page === state.currentPage) {
    const id = findElementIdOnPage(target);
    if (id) {
      state.pendingSelectElement = null;
      selectElement(id);
    }
    return;
  }
  state.pendingSelectElement = target;
  goToPage(page);
}

/**
 * Finds the nearest element with a navigable bbox before/after the current selection,
 * walking the document-wide reading order (so it can cross page boundaries).
 * @returns {Element | null}
 */
function bboxNavTarget(direction) {
  const order = state?.readingOrder;
  if (!order || !order.length) return null;
  const step = direction === "prev" ? -1 : 1;

  // While a page is still loading, the element being navigated to is pending, not yet selected: continue from it.
  // While a trace plays, nothing is selected: continue from the element it is on.
  const currentId = selectedElementId ?? tokenLens.currentId;
  const currentEl = currentId ? state.idToElement?.get(currentId) : state.pendingSelectElement;
  const currentIndex = currentEl ? state.readingOrderIndexByElement?.get(currentEl) : undefined;
  // With nothing selected, navigation starts just before the current page's first element, so it never wraps
  // around: on the first page there is nothing before, on the last page "next" goes to its first element.
  let startIndex = currentIndex;
  if (startIndex === undefined) {
    const firstOnPage = order.findIndex((el) => (state.elementPageByEl.get(el) ?? 0) >= state.currentPage);
    const pageStart = firstOnPage < 0 ? order.length : firstOnPage;
    startIndex = direction === "prev" ? pageStart : pageStart - 1;
  }

  for (let i = startIndex + step; i >= 0 && i < order.length; i += step) {
    // With page images, the steps are the bboxes the overlay shows; without, the elements that select as themselves.
    const stops = state.hasPageView
      ? hasOverlayBox(order[i]) && !isElementOverlayHidden(order[i])
      : resolveSelectionElement(order[i]) === order[i];
    if (stops) return order[i];
  }
  return null;
}

function navigateBbox(direction) {
  const target = bboxNavTarget(direction);
  if (!target) return;
  const page = state.elementPageByEl.get(target);
  if (!page) return;
  if (page === state.currentPage) {
    const id = findElementIdOnPage(target);
    if (id) {
      state.pendingSelectElement = null; // a pending selection from an earlier step must not override this one
      selectElement(id);
    }
    return;
  }
  state.pendingSelectElement = target;
  goToPage(page);
}

function updateBboxNavButtons() {
  if (els.btnBboxPrev) els.btnBboxPrev.disabled = !bboxNavTarget("prev");
  if (els.btnBboxNext) els.btnBboxNext.disabled = !bboxNavTarget("next");
}

/** @returns {{ l: number, t: number, r: number, b: number } | null} bbox normalized by location resolution */
function normalizedHeadBBox(el) {
  const locs = headLocations(el);
  if (!isLocationBlock(locs)) return null;
  const box = locationBlockBox(locs, { width: 1, height: 1 });
  return { l: box.x0 / box.resW, t: box.y0 / box.resH, r: box.x1 / box.resW, b: box.y1 / box.resH };
}

/** True when the caption's bbox lies above, or (vertically overlapping) left of, its host's bbox. */
function captionPrecedesHost(caption, host) {
  const c = normalizedHeadBBox(caption);
  const h = normalizedHeadBBox(host);
  if (!c || !h) return false;
  if (c.b <= h.t) return true;
  if (c.t >= h.b) return false;
  if (c.r <= h.l) return true;
  if (c.l >= h.r) return false;
  return (c.t + c.b) / 2 < (h.t + h.b) / 2;
}

/** @returns {Element[]} */
function computeReadingOrder(docRoot) {
  const bodyChildren = childElements(docRoot).filter((el) => localName(el) !== "head");
  /** @type {Element[]} */
  const order = [];

  function record(el) {
    if (!isReadingOrderUnit(el)) return;
    order.push(el);
  }

  // Document order. A cross-reference (<xref>) does not move what it points at into the flow: xrefs have
  // arrows of their own, so the reading order stays what the document says.
  function walkChildren(parent, skip = null) {
    for (const child of parent.childNodes) {
      if (child.nodeType !== Node.ELEMENT_NODE) continue;
      if (skip?.has(child)) continue;
      const tag = localName(child);
      if (tag === "xref" || tag === "page_break" || tag === "custom") continue;
      visitElement(child);
    }
  }

  function visitElement(el) {
    // A caption placed above or left of its host is read before it, otherwise after it.
    // The host's contents (e.g. a picture's text) belong to the host's own traversal, so they
    // come right after it and the caption — wherever it sits in the source — goes around that.
    const captions = childElements(el).filter((c) => localName(c) === "caption");
    const before = captions.filter((c) => captionPrecedesHost(c, el));
    const after = captions.filter((c) => !before.includes(c));
    // A list item's marker (bullet, number) is read before the item it labels.
    const marker = localName(el) === "ldiv" ? markerOf(el) : null;
    if (marker) visitElement(marker);
    before.forEach(visitElement);
    record(el);
    walkChildren(el, new Set(marker ? [...captions, marker] : captions));
    after.forEach(visitElement);
  }

  for (const el of bodyChildren) {
    if (localName(el) === "page_break" || localName(el) === "custom") continue;
    visitElement(el);
  }

  return order;
}

function hasVirtualTextLocations(el) {
  const parent = el.parentElement;
  if (!parent) return false;
  const nodes = [...parent.childNodes];
  const idx = nodes.indexOf(el);
  if (idx < 0) return false;
  return parseElementHeadAt(nodes, idx + 1) !== null;
}

function isVirtualTextOverlayUnit(el) {
  if (isLocationBlock(headLocations(el))) return false;
  if (!hasVirtualTextLocations(el)) return false;
  const tag = localName(el);
  if (tag === "ldiv" && localName(el.parentElement) === "list") return true;
  if (isCellToken(tag) && tag !== "nl" && !CELL_SPAN_TAGS.has(tag)) {
    return OTSL_CONTAINER_TAGS.has(localName(el.parentElement));
  }
  return false;
}

function isPictureContentElement(el) {
  if (!el) return false;
  const tag = localName(el);
  if (tag === "picture" || tag === "caption") return false;
  let node = el.parentElement;
  while (node) {
    if (localName(node) === "picture") return true;
    node = node.parentElement;
  }
  return false;
}

function isTableContentElement(el) {
  if (!el) return false;
  const tag = localName(el);
  if (OTSL_CONTAINER_TAGS.has(tag) || tag === "caption") return false;
  let node = el.parentElement;
  while (node) {
    if (OTSL_CONTAINER_TAGS.has(localName(node))) return true;
    node = node.parentElement;
  }
  return false;
}

/** Contents of a table (or tabular) — the table-contents overlay toggle; index contents are separate. */
function isTableOnlyContentElement(el) {
  return isOtslContentElementOf(el, TABLE_CONTENT_CONTAINER_TAGS);
}

/** Contents of an index — the index-contents overlay toggle. */
function isIndexContentElement(el) {
  return isOtslContentElementOf(el, INDEX_CONTENT_CONTAINER_TAGS);
}

function isOtslContentElementOf(el, containerTags) {
  if (!el) return false;
  const tag = localName(el);
  if (OTSL_CONTAINER_TAGS.has(tag) || tag === "caption") return false;
  let node = el.parentElement;
  while (node) {
    if (containerTags.has(localName(node))) return true;
    node = node.parentElement;
  }
  return false;
}

/** True when the element is drawn as a bbox on the page view (contents included; see isElementOverlayHidden). */
function hasOverlayBox(el) {
  if (!isReadingOrderUnit(el)) return false;
  if (isLocationBlock(headLocations(el))) return true;
  return isVirtualTextOverlayUnit(el);
}

/** @returns {{ box: object, elementId: string }[]} */
function collectReadingOrderSteps(segment, elementIds, boxes, readingOrder) {
  const boxById = new Map(boxes.map((b) => [b.elementId, b]));
  /** @type {{ box: object, elementId: string }[]} */
  const steps = [];

  readingOrder.forEach((el) => {
    const elementId = elementIds.get(el);
    if (!elementId) return;
    const box = boxById.get(elementId);
    if (!box) return;
    steps.push({ box, elementId });
  });

  return steps;
}

/**
 * A location block as a box: x0 y0 x1 y1 bound it upright, which is all most uses need. Eight locations also give
 * `quad`, its four corners clockwise from the top-left of its text, in the same units.
 */
function locationBlockBox(locs, defaultResolution) {
  const resW = locationResolution(locs[0], defaultResolution.width);
  const resH = locationResolution(locs[1], defaultResolution.height);
  // Each value in the units of its axis' first location, should a location carry a resolution of its own.
  const v = locs.map((loc, i) => {
    const axis = i % 2 === 0 ? resW : resH;
    const own = locationResolution(loc, i % 2 === 0 ? defaultResolution.width : defaultResolution.height);
    return own === axis ? locationValue(loc) : (locationValue(loc) * axis) / own;
  });
  if (v.length !== 8) return { x0: v[0], y0: v[1], x1: v[2], y1: v[3], resW, resH };
  const quad = [0, 2, 4, 6].map((k) => [v[k], v[k + 1]]);
  const xs = quad.map((p) => p[0]);
  const ys = quad.map((p) => p[1]);
  return { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys), resW, resH, quad };
}

function pushBoundingBox(boxes, locs, defaultResolution, kind, tag, elementId, layer = "body") {
  boxes.push({ kind, tag, elementId, layer, ...locationBlockBox(locs, defaultResolution) });
}

/** A box's quadrilateral in image pixels, or null for an upright box. */
function boxPixelQuad(b, img) {
  return b.quad?.map(([x, y]) => [(x / b.resW) * img.naturalWidth, (y / b.resH) * img.naturalHeight]) ?? null;
}

/**
 * What is written of a quadrilateral (clockwise from its content's top-left) when `t` of it is: its top edge, and its
 * sides as far as `t` down them, as SVG polygon points.
 */
function wipePolygonPoints([p0, p1, p2, p3], t) {
  const along = (a, b) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
  return [p0, p1, along(p1, p2), along(p0, p3)].map(([x, y]) => `${x},${y}`).join(" ");
}

function polygonArea(pts) {
  let a = 0;
  for (let i = 0; i < pts.length; i += 1) {
    const [x0, y0] = pts[i];
    const [x1, y1] = pts[(i + 1) % pts.length];
    a += x0 * y1 - x1 * y0;
  }
  return Math.abs(a) / 2;
}

function pointInPolygon(x, y, pts) {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, yi] = pts[i];
    const [xj, yj] = pts[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

function collectListVirtualTextBoxes(list, defaultResolution, boxes, elementIds) {
  const nodes = [...list.childNodes];
  let i = skipContainerLevelHead(nodes, 0);
  while (i < nodes.length) {
    const node = nodes[i];
    if (node.nodeType !== Node.ELEMENT_NODE || localName(node) !== "ldiv") {
      i += 1;
      continue;
    }
    i += 1;
    const head = parseElementHeadAt(nodes, i);
    if (head) {
      const elementId = elementIds.get(node);
      if (elementId) {
        pushBoundingBox(boxes, head.locs, defaultResolution, "text", "text", elementId, elementLayer(node));
      }
      i = head.nextIndex;
    }
    i = skipUntilListItemBoundary(nodes, i);
  }
}

function collectTableVirtualTextBoxes(container, defaultResolution, boxes, elementIds) {
  const nodes = [...container.childNodes];
  let i = skipContainerLevelHead(nodes, 0);
  while (i < nodes.length) {
    const node = nodes[i];
    if (node.nodeType !== Node.ELEMENT_NODE) {
      i += 1;
      continue;
    }
    const tag = localName(node);
    if (!isCellToken(tag)) {
      i += 1;
      continue;
    }
    if (tag === "nl") {
      i += 1;
      continue;
    }
    i += 1;
    const head = parseElementHeadAt(nodes, i);
    if (head) {
      const elementId = elementIds.get(node);
      if (elementId) {
        pushBoundingBox(boxes, head.locs, defaultResolution, "text", "text", elementId, elementLayer(node));
      }
      i = head.nextIndex;
    }
    i = skipUntilCellBoundary(nodes, i);
  }
}

function skipContainerLevelHead(nodes, startIdx) {
  let i = startIdx;
  while (i < nodes.length) {
    const node = nodes[i];
    if (node.nodeType !== Node.ELEMENT_NODE) {
      i += 1;
      continue;
    }
    const tag = localName(node);
    if (tag === "ldiv" || isCellToken(tag)) break;
    if (HEAD_TAGS.has(tag) || tag === "location") {
      i += 1;
      continue;
    }
    break;
  }
  return i;
}

function skipUntilListItemBoundary(nodes, startIdx) {
  let i = startIdx;
  while (i < nodes.length) {
    const node = nodes[i];
    if (node.nodeType === Node.ELEMENT_NODE && localName(node) === "ldiv") break;
    i += 1;
  }
  return i;
}

function skipUntilCellBoundary(nodes, startIdx) {
  let i = startIdx;
  while (i < nodes.length) {
    const node = nodes[i];
    if (node.nodeType === Node.ELEMENT_NODE && isCellToken(localName(node))) break;
    i += 1;
  }
  return i;
}

function isCellToken(tag) {
  return CELL_TOKENS.has(tag);
}

/**
 * An element's location block: four <location>s (x0 y0 x1 y1, top-left and bottom-right of an upright box), or
 * eight (x0 y0 … x3 y3, the corners of a quadrilateral, clockwise from the top-left of its text, so they also say
 * which way the text runs). Any other count is not a location block.
 */
function isLocationBlock(locs) {
  return locs.length === 4 || locs.length === 8;
}

/** @returns {{ locs: Element[], nextIndex: number } | null} */
function parseElementHeadAt(nodes, startIdx) {
  const locs = [];
  let afterFour = null; // where a 4-location head ends, should no fifth to eighth follow
  let i = startIdx;
  while (i < nodes.length) {
    const node = nodes[i];
    if (node.nodeType !== Node.ELEMENT_NODE) {
      i += 1;
      continue;
    }
    const tag = localName(node);
    if (tag === "location") {
      locs.push(node);
      i += 1;
      if (locs.length === 4) afterFour = i;
      if (locs.length === 8) return { locs, nextIndex: i };
      continue;
    }
    if (locs.length) break;
    if (HEAD_TAGS.has(tag)) {
      i += 1;
      continue;
    }
    break;
  }
  return afterFour == null ? null : { locs: locs.slice(0, 4), nextIndex: afterFour };
}

function walkElements(nodes, fn) {
  for (const node of nodes) {
    if (node.nodeType !== Node.ELEMENT_NODE) continue;
    // <custom> carries opaque vendor data: nothing inside it is document content.
    if (localName(node) === "custom") continue;
    fn(node);
    walkElements(childElements(node), fn);
  }
}

function headLocations(el) {
  return parseElementHeadAt([...el.childNodes], 0)?.locs ?? [];
}

/** @returns {{ elementId: string, box: object } | null} */
function findNearestLocatedBox(el, elementIds, boxById) {
  let node = el;
  while (node) {
    const elementId = elementIds.get(node);
    const box = elementId ? boxById.get(elementId) : null;
    if (box) return { elementId, box };
    if (localName(node) === "doclang") break;
    node = node.parentElement;
  }
  return null;
}

/** A <location>'s coordinate on its axis: negative, or not less than the axis' resolution, off the page. */
function locationValue(loc) {
  return parseInt(loc.getAttribute("value") ?? "0", 10);
}

function locationResolution(el, axisDefault) {
  const r = parseInt(el.getAttribute("resolution") ?? String(axisDefault), 10);
  return Number.isFinite(r) && r > 0 ? r : axisDefault;
}

function headingLevel(el) {
  return Math.min(Math.max(parseInt(el.getAttribute("level") ?? "1", 10) || 1, 1), 6);
}

function elementLabel(el) {
  if (isVirtualTextOverlayUnit(el)) return "text";
  const tag = localName(el);
  if (tag === "heading" || tag === "field_heading") return `${tag}[${headingLevel(el)}]`;
  const level = el.getAttribute("level");
  if (level) return `${tag}[${level}]`;
  const cls = el.getAttribute("class");
  if (cls) return `${tag}.${cls}`;
  return tag;
}

function elementKindKey(kind) {
  if (kind.startsWith("field_") || kind === "key" || kind === "value" || kind === "hint") return "field";
  if (kind === "tabular") return "table";
  const known = new Set([
    "text", "heading", "list", "ldiv", "table", "index", "formula", "code", "picture",
    "group", "surface", "footnote", "page_header", "page_footer", "caption", "track",
  ]);
  return known.has(kind) ? kind : "default";
}

function kindClassForTag(tag) {
  return `kind-${elementKindKey(tag)}`;
}

function bboxClassForKind(kind) {
  return elementKindKey(kind);
}

function boxPixelRect(b, img) {
  const x = (b.x0 / b.resW) * img.naturalWidth;
  const y = (b.y0 / b.resH) * img.naturalHeight;
  const w = ((b.x1 - b.x0) / b.resW) * img.naturalWidth;
  const h = ((b.y1 - b.y0) / b.resH) * img.naturalHeight;
  return { x, y, w, h, area: w * h };
}

function overlayBoxPaintPriority(box) {
  if (box.kind === "text") return 0;
  if (box.kind === "list" || box.kind === "table" || box.kind === "index" || box.kind === "tabular") {
    return 2;
  }
  return 1;
}

function overlayLayerPriority(layer) {
  if (layer === "background") return 0;
  if (layer === "furniture") return 1;
  return 2;
}

function compareOverlayBoxPaintOrder(a, b) {
  const byLayer = overlayLayerPriority(a.layer ?? "body") - overlayLayerPriority(b.layer ?? "body");
  if (byLayer !== 0) return byLayer;
  const byPriority = overlayBoxPaintPriority(a) - overlayBoxPaintPriority(b);
  if (byPriority !== 0) return byPriority;
  if (selectedElementId) {
    const aSelected = a.elementId === selectedElementId;
    const bSelected = b.elementId === selectedElementId;
    if (aSelected !== bSelected) return aSelected ? 1 : -1;
  }
  return 0;
}

function sortedOverlayBoxes(boxes) {
  return [...boxes].sort(compareOverlayBoxPaintOrder);
}

function boxCenter(rect) {
  return { x: rect.x + rect.w / 2, y: rect.y + rect.h / 2 };
}

function ensureArrowMarker(defs, markerId, opts = {}) {
  const size = opts.size ?? ARROW_STYLE_FIELD_DEFAULTS.head;
  const color = opts.color || "currentColor";
  defs.querySelector(`#${markerId}`)?.remove();
  const marker = document.createElementNS("http://www.w3.org/2000/svg", "marker");
  marker.setAttribute("id", markerId);
  marker.setAttribute("viewBox", "0 0 6 6");
  marker.setAttribute("refX", "6");
  marker.setAttribute("refY", "3");
  marker.setAttribute("markerWidth", String(size));
  marker.setAttribute("markerHeight", String(size));
  marker.setAttribute("orient", "auto");
  const arrowPath = document.createElementNS("http://www.w3.org/2000/svg", "path");
  arrowPath.setAttribute("d", "M0,0 L6,3 L0,6 Z");
  arrowPath.setAttribute("fill", color);
  marker.appendChild(arrowPath);
  defs.appendChild(marker);
}

/** @returns {{ color?: string, width: number, head: number, style: string }} */
function getArrowStyle(layerKey) {
  const meta = ARROW_LAYERS[layerKey];
  const stored = arrowStyles[layerKey] ?? {};
  return {
    color: stored.color,
    width: stored.width ?? ARROW_STYLE_FIELD_DEFAULTS.width,
    head: stored.head ?? ARROW_STYLE_FIELD_DEFAULTS.head,
    style: stored.style ?? meta.defaultStyle,
  };
}

/** Resolve an arrow colour to a concrete value, falling back to the theme CSS variable. */
function resolveArrowColor(layerKey) {
  const stored = arrowStyles[layerKey]?.color;
  if (stored) return stored;
  const meta = ARROW_LAYERS[layerKey];
  const themed = getComputedStyle(document.documentElement)
    .getPropertyValue(meta.colorVar)
    .trim();
  return themed || "currentColor";
}

/** @returns {{ size: number, color: string }} marker attributes for a layer. */
function arrowMarkerOptions(layerKey) {
  return { size: getArrowStyle(layerKey).head, color: resolveArrowColor(layerKey) };
}

function loadArrowStyles() {
  try {
    const raw = localStorage.getItem(ARROW_STYLE_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function persistArrowStyles() {
  try {
    localStorage.setItem(ARROW_STYLE_STORAGE_KEY, JSON.stringify(arrowStyles));
  } catch {
    /* storage unavailable — keep in-memory only */
  }
}

/** Push the current arrow-style overrides onto the document as CSS custom properties. */
function applyArrowStyleVars() {
  const root = document.documentElement.style;
  for (const [layerKey, meta] of Object.entries(ARROW_LAYERS)) {
    const stored = arrowStyles[layerKey] ?? {};
    const prefix = `--arrow-${meta.cssKey}`;
    setCssVar(root, `${prefix}-color`, stored.color);
    setCssVar(root, `${prefix}-width`, stored.width != null ? String(stored.width) : null);
    if (stored.style != null) {
      root.setProperty(`${prefix}-dash`, ARROW_DASH_VALUES[stored.style] ?? "none");
      root.setProperty(`${prefix}-cap`, stored.style === "dotted" ? "round" : "butt");
    } else {
      root.removeProperty(`${prefix}-dash`);
      root.removeProperty(`${prefix}-cap`);
    }
  }
}

function setCssVar(styleDecl, name, value) {
  if (value == null || value === "") styleDecl.removeProperty(name);
  else styleDecl.setProperty(name, value);
}

/** Rebuild the arrowhead markers of the live overlay so head size / colour changes take effect. */
function refreshArrowMarkers() {
  // Every page of a continuous stream has its own overlay (and the stream its connectors), each with its own markers.
  for (const defs of els.pagePane?.querySelectorAll("svg.overlay > defs") ?? []) {
    for (const [layerKey, meta] of Object.entries(ARROW_LAYERS)) {
      if (defs.querySelector(`#${meta.markerId}`)) {
        ensureArrowMarker(defs, meta.markerId, arrowMarkerOptions(layerKey));
      }
    }
  }
}

function initArrowStyleControls() {
  applyArrowStyleVars();
  const panel = els.pageSettingsPanel;
  if (!panel) return;
  enhanceArrowRangeInputs();
  populateArrowStyleControls();
  panel.addEventListener("input", onArrowStyleInput);
  panel.addEventListener("change", onArrowStyleInput);
  panel.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-arrow-style-toggle]");
    if (btn) toggleArrowStyleFields(btn.dataset.arrowStyleToggle);
  });
  els.overlaysReset?.addEventListener("click", resetAllOverlaySettings);
}

/** "Reset all": overlay selection back to defaults + arrow styling back to theme defaults. */
function resetAllOverlaySettings() {
  arrowStyles = {};
  persistArrowStyles();
  populateArrowStyleControls();
  applyArrowStyleVars();
  refreshArrowMarkers();
  for (const key of Object.keys(ARROW_LAYERS)) toggleArrowStyleFields(key, false);
  toggleArrowStyleFields("layers", false);
  toggleArrowStyleFields("types", false);
  resetOverlayPrefs();
}

/** Expand/collapse one collapsible settings panel (arrow-layer style fields, or any other row using the same disclosure pattern). */
function toggleArrowStyleFields(layerKey, force) {
  const panel = els.pageSettingsPanel;
  const btn = panel?.querySelector(`[data-arrow-style-toggle="${layerKey}"]`);
  const fields = document.getElementById(`arrow-fields-${layerKey}`);
  if (!btn || !fields) return;
  const expand = force ?? fields.hidden;
  fields.hidden = !expand;
  btn.setAttribute("aria-expanded", String(expand));
}

/** Collapse style controls for any arrow layer whose row is currently disabled. */
function collapseDisabledArrowFields() {
  const panel = els.pageSettingsPanel;
  if (!panel) return;
  for (const btn of panel.querySelectorAll("[data-arrow-style-toggle]")) {
    const row = btn.closest(".arrow-layer-row");
    if (row?.querySelector(".settings-option-disabled")) {
      toggleArrowStyleFields(btn.dataset.arrowStyleToggle, false);
    }
  }
}

/** Give each thickness/arrowhead range slider a live numeric readout beside it. */
function enhanceArrowRangeInputs(panel = els.pageSettingsPanel) {
  const ranges = panel?.querySelectorAll('input[type="range"]');
  if (!ranges) return;
  for (const input of ranges) {
    if (input.parentElement?.classList.contains("arrow-field-control")) continue;
    const wrap = document.createElement("span");
    wrap.className = "arrow-field-control";
    input.replaceWith(wrap);
    wrap.append(input);
    const out = document.createElement("output");
    out.className = "arrow-field-value";
    out.setAttribute("aria-hidden", "true");
    wrap.append(out);
  }
}

function updateArrowRangeReadout(input) {
  const out = input.parentElement?.querySelector("output.arrow-field-value");
  if (out) out.textContent = input.value;
  input.title = input.value;
}

function populateArrowStyleControls() {
  const inputs = els.pageSettingsPanel?.querySelectorAll("[data-arrow-layer]");
  if (!inputs) return;
  for (const input of inputs) {
    const layerKey = input.dataset.arrowLayer;
    const field = input.dataset.arrowField;
    if (!ARROW_LAYERS[layerKey]) continue;
    if (field === "color") input.value = toHexColor(resolveArrowColor(layerKey));
    else if (field === "style") input.value = getArrowStyle(layerKey).style;
    else {
      input.value = String(getArrowStyle(layerKey)[field]);
      updateArrowRangeReadout(input);
    }
  }
}

function onArrowStyleInput(e) {
  const input = e.target.closest("[data-arrow-layer]");
  if (!input) return;
  const layerKey = input.dataset.arrowLayer;
  const field = input.dataset.arrowField;
  if (!ARROW_LAYERS[layerKey]) return;

  const bucket = arrowStyles[layerKey] ?? (arrowStyles[layerKey] = {});
  if (field === "color") bucket.color = input.value;
  else if (field === "style") bucket.style = input.value;
  else {
    bucket[field] = Number(input.value);
    updateArrowRangeReadout(input);
  }

  persistArrowStyles();
  applyArrowStyleVars();
  refreshArrowMarkers();
}

/** Best-effort conversion of a CSS colour to `#rrggbb` for a native colour input. */
function toHexColor(value) {
  const v = (value || "").trim();
  if (/^#[0-9a-fA-F]{6}$/.test(v)) return v.toLowerCase();
  if (/^#[0-9a-fA-F]{3}$/.test(v)) {
    return `#${v.slice(1).split("").map((c) => c + c).join("").toLowerCase()}`;
  }
  const m = v.match(/^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)/i);
  if (m) {
    const hex = m.slice(1, 4).map((n) => Math.max(0, Math.min(255, Math.round(parseFloat(n)))).toString(16).padStart(2, "0")).join("");
    return `#${hex}`;
  }
  return "#000000";
}

function alignDashedLineToEnd(line, start, end) {
  const dash = 6;
  const gap = 4;
  const period = dash + gap;
  const len = Math.hypot(end.x - start.x, end.y - start.y);
  if (!len) return;
  line.setAttribute("stroke-dasharray", `${dash} ${gap}`);
  const offset = len % period;
  if (offset > 0.01) line.setAttribute("stroke-dashoffset", String(offset));
}

function ensureLayerHatchPatterns(defs) {
  if (defs.querySelector("#layer-hatch")) return;

  const pattern = document.createElementNS("http://www.w3.org/2000/svg", "pattern");
  pattern.setAttribute("id", "layer-hatch");
  pattern.setAttribute("width", "16");
  pattern.setAttribute("height", "16");
  pattern.setAttribute("patternUnits", "userSpaceOnUse");
  pattern.setAttribute("patternTransform", "rotate(45 8 8)");
  const stripe = document.createElementNS("http://www.w3.org/2000/svg", "rect");
  stripe.setAttribute("class", "layer-hatch-stripe");
  stripe.setAttribute("x", "10");
  stripe.setAttribute("y", "-4");
  stripe.setAttribute("width", "6");
  stripe.setAttribute("height", "24");
  pattern.appendChild(stripe);
  defs.appendChild(pattern);
}

function ensureOverlayDefs(svg) {
  let defs = svg.querySelector("defs");
  if (!defs) {
    defs = document.createElementNS("http://www.w3.org/2000/svg", "defs");
    svg.insertBefore(defs, svg.firstChild);
  }
  return defs;
}

function appendOverlayLinks(svg, img, links, { markerId, markerLayer, linkClass, fromIdAttr, toIdAttr }) {
  if (!links.length) return;

  const defs = ensureOverlayDefs(svg);
  ensureArrowMarker(defs, markerId, arrowMarkerOptions(markerLayer));

  for (const link of links) {
    const from = boxPixelRect(link.fromBox ?? link.captionBox, img);
    const to = boxPixelRect(link.toBox ?? link.hostBox, img);
    const start = boxCenter(from);
    const end = boxCenter(to);

    const line = document.createElementNS("http://www.w3.org/2000/svg", "line");
    line.setAttribute("class", linkClass);
    line.setAttribute("x1", String(start.x));
    line.setAttribute("y1", String(start.y));
    line.setAttribute("x2", String(end.x));
    line.setAttribute("y2", String(end.y));
    line.setAttribute("marker-end", `url(#${markerId})`);
    line.setAttribute(fromIdAttr, link.fromElementId ?? link.captionElementId);
    line.setAttribute(toIdAttr, link.toElementId ?? link.hostElementId);
    svg.appendChild(line);
  }
}

function appendCaptionLinks(svg, img, captionLinks) {
  appendOverlayLinks(svg, img, captionLinks, {
    markerId: "caption-arrowhead",
    markerLayer: "caption",
    linkClass: "caption-link",
    fromIdAttr: "data-caption-id",
    toIdAttr: "data-host-id",
  });
}

function appendXrefLinks(svg, img, xrefLinks) {
  appendOverlayLinks(svg, img, xrefLinks, {
    markerId: "xref-arrowhead",
    markerLayer: "xref",
    linkClass: "xref-link",
    fromIdAttr: "data-xref-from-id",
    toIdAttr: "data-xref-to-id",
  });
}

function appendKeyValueLinks(svg, img, keyValueLinks) {
  appendOverlayLinks(svg, img, keyValueLinks, {
    markerId: "key-value-arrowhead",
    markerLayer: "keyValue",
    linkClass: "key-value-link",
    fromIdAttr: "data-key-id",
    toIdAttr: "data-value-id",
  });
}

function docPointToPixel(xDoc, yDoc, resW, resH, img) {
  return {
    x: (xDoc / resW) * img.naturalWidth,
    y: (yDoc / resH) * img.naturalHeight,
  };
}

function pageCornerTarget(img, defaultResolution, corner) {
  const { width: resW, height: resH } = defaultResolution;
  const inset = overlayUserLength(5);
  const tl = docPointToPixel(0, 0, resW, resH, img);
  const br = docPointToPixel(resW, resH, resW, resH, img);
  if (corner === "tl") {
    return {
      x: Math.min(tl.x + inset, br.x - inset),
      y: Math.min(tl.y + inset, br.y - inset),
    };
  }
  return {
    x: Math.max(br.x - inset, tl.x + inset),
    y: Math.max(br.y - inset, tl.y + inset),
  };
}

function elementThreadId(el) {
  return firstHeadChild(el, "thread")?.getAttribute("thread_id") ?? null;
}

/** @returns {Set<string>} */
function fragmentPeerElementIds(elementId) {
  const peers = new Set();
  if (!elementId || !state?.elementIds || !state.idToElement) return peers;
  const el = state.idToElement.get(elementId);
  const threadId = el ? elementThreadId(el) : null;
  if (!threadId) return peers;
  for (const [node, id] of state.elementIds) {
    if (elementThreadId(node) === threadId) peers.add(id);
  }
  return peers;
}

function isFragmentLinkRelevant(linkEl, peerIds) {
  const fromId = linkEl.getAttribute("data-fragment-from-id");
  const toId = linkEl.getAttribute("data-fragment-to-id");
  if (fromId && peerIds.has(fromId)) return true;
  if (toId && peerIds.has(toId)) return true;
  return false;
}

function appendFragmentLinks(svg, img, links, defaultResolution) {
  if (!links.length) return;

  const defs = ensureOverlayDefs(svg);
  ensureArrowMarker(defs, "fragment-arrowhead", arrowMarkerOptions("fragment"));
  const fontSize = overlayUserLength(OVERLAY_BADGE_FONT_SIZE);

  for (const link of links) {
    const fromRect = boxPixelRect(link.fromBox, img);

    const group = document.createElementNS("http://www.w3.org/2000/svg", "g");
    group.setAttribute("class", "fragment-link");
    group.setAttribute("data-thread-id", link.threadId);
    group.setAttribute("data-fragment-from-id", link.fromElementId);
    if (link.toElementId) group.setAttribute("data-fragment-to-id", link.toElementId);

    let labelAt;
    if (link.toBox) {
      const toRect = boxPixelRect(link.toBox, img);
      const start = boxCenter(fromRect);
      const end = boxCenter(toRect);

      const line = document.createElementNS("http://www.w3.org/2000/svg", "line");
      line.setAttribute("class", "fragment-link-path fragment-link-path-dashed");
      line.setAttribute("x1", String(start.x));
      line.setAttribute("y1", String(start.y));
      line.setAttribute("x2", String(end.x));
      line.setAttribute("y2", String(end.y));
      line.setAttribute("marker-end", "url(#fragment-arrowhead)");
      alignDashedLineToEnd(line, start, end);
      group.appendChild(line);
      labelAt = { x: (start.x + end.x) / 2, y: (start.y + end.y) / 2 };
    } else {
      const corner = link.targetCorner ?? "br";
      const cornerPoint = pageCornerTarget(img, defaultResolution, corner);
      const elementAnchor = boxCenter(fromRect);
      const incoming = corner === "tl";
      const start = incoming ? cornerPoint : elementAnchor;
      const end = incoming ? elementAnchor : cornerPoint;

      const line = document.createElementNS("http://www.w3.org/2000/svg", "line");
      line.setAttribute("class", "fragment-link-path fragment-link-path-dashed");
      line.setAttribute("x1", String(start.x));
      line.setAttribute("y1", String(start.y));
      line.setAttribute("x2", String(end.x));
      line.setAttribute("y2", String(end.y));
      line.setAttribute("marker-end", "url(#fragment-arrowhead)");
      alignDashedLineToEnd(line, start, end);
      group.appendChild(line);
      labelAt = { x: (start.x + end.x) / 2, y: (start.y + end.y) / 2 };
    }

    const text = document.createElementNS("http://www.w3.org/2000/svg", "text");
    text.setAttribute("class", "fragment-link-label");
    text.setAttribute("x", String(labelAt.x));
    text.setAttribute("y", String(labelAt.y));
    text.setAttribute("font-size", String(fontSize));
    text.textContent = link.toBox ? FRAGMENT_LINK_LABEL_SAME_PAGE : FRAGMENT_LINK_LABEL_CROSS_PAGE;
    group.appendChild(text);

    svg.appendChild(group);
  }
}

function appendFragmentNavButtons(svg, img, items) {
  if (!items.length) return;

  const btnSize = overlayUserLength(13 * 1.5);
  const gap = overlayUserLength(2);
  const inset = overlayUserLength(3);
  const fontSize = overlayUserLength(10 * 1.5);
  const radius = overlayUserLength(2 * 1.5);

  for (const item of items) {
    const group = document.createElementNS("http://www.w3.org/2000/svg", "g");
    group.setAttribute("class", "fragment-nav");
    group.setAttribute("data-element-id", item.elementId);

    // In the content's bottom-right corner, along its bottom edge: for a quadrilateral, its third corner, turned with
    // the edge from the fourth (turned only, so the buttons stay square and their size).
    const quad = boxPixelQuad(item.box, img);
    let ox = 0;
    let oy = 0;
    if (quad) {
      const [, , [cx, cy], [dx, dy]] = quad;
      group.setAttribute("transform", `translate(${cx} ${cy}) rotate(${(Math.atan2(cy - dy, cx - dx) * 180) / Math.PI})`);
    } else {
      const { x, y, w, h } = boxPixelRect(item.box, img);
      [ox, oy] = [x + w, y + h];
    }
    const rowY = oy - inset - btnSize;
    const nextX = ox - inset - btnSize;
    const prevX = nextX - gap - btnSize;

    appendFragmentNavButton(group, prevX, rowY, btnSize, radius, fontSize, "prev", "‹", item.hasPrev);
    appendFragmentNavButton(group, nextX, rowY, btnSize, radius, fontSize, "next", "›", item.hasNext);

    svg.appendChild(group);
  }
}

function appendFragmentNavButton(group, x, y, size, radius, fontSize, direction, label, enabled) {
  const btn = document.createElementNS("http://www.w3.org/2000/svg", "g");
  btn.setAttribute("class", `fragment-nav-btn fragment-nav-btn-${direction}${enabled ? "" : " fragment-nav-btn-disabled"}`);
  btn.setAttribute("data-nav", direction);
  if (enabled) {
    btn.setAttribute("role", "button");
    btn.setAttribute(
      "aria-label",
      direction === "prev" ? FRAGMENT_NAV_HINT_PREV : FRAGMENT_NAV_HINT_NEXT,
    );
  }

  const bg = document.createElementNS("http://www.w3.org/2000/svg", "rect");
  bg.setAttribute("class", "fragment-nav-btn-bg");
  bg.setAttribute("x", String(x));
  bg.setAttribute("y", String(y));
  bg.setAttribute("width", String(size));
  bg.setAttribute("height", String(size));
  bg.setAttribute("rx", String(radius));
  bg.setAttribute("ry", String(radius));
  btn.appendChild(bg);

  const text = document.createElementNS("http://www.w3.org/2000/svg", "text");
  text.setAttribute("class", "fragment-nav-btn-label");
  text.setAttribute("x", String(x + size / 2));
  text.setAttribute("y", String(y + size / 2));
  text.setAttribute("font-size", String(fontSize));
  text.textContent = label;
  btn.appendChild(text);

  group.appendChild(btn);
}

function appendReadingOrderOverlay(svg, img, steps) {
  if (steps.length < 2) return;
  const group = document.createElementNS("http://www.w3.org/2000/svg", "g");
  group.setAttribute("class", "reading-order-layer");
  svg.appendChild(group);
  redrawReadingOrderArrows(svg, img, steps);
}

/** Draws the arrow chain through the boxes the layer/type/contents selections leave visible. */
function redrawReadingOrderArrows(svg, img, steps, idToElement = state?.idToElement) {
  const group = svg.querySelector(".reading-order-layer");
  if (!group) return;
  group.replaceChildren();
  const visible = steps.filter((step) => !isContentsOptionHidden(step.elementId, false, idToElement));
  if (visible.length >= 2) {
    const defs = ensureOverlayDefs(svg);
    ensureArrowMarker(defs, "reading-order-arrowhead", arrowMarkerOptions("readingOrder"));

    for (let i = 0; i < visible.length - 1; i += 1) {
      const from = boxPixelRect(visible[i].box, img);
      const to = boxPixelRect(visible[i + 1].box, img);
      const start = boxCenter(from);
      const end = boxCenter(to);

      const line = document.createElementNS("http://www.w3.org/2000/svg", "line");
      line.setAttribute("class", "reading-order-step");
      line.setAttribute("x1", String(start.x));
      line.setAttribute("y1", String(start.y));
      line.setAttribute("x2", String(end.x));
      line.setAttribute("y2", String(end.y));
      line.setAttribute("marker-end", "url(#reading-order-arrowhead)");
      group.appendChild(line);
    }
  }
}

function imageCoordsFromEvent(svg, evt) {
  const pt = svg.createSVGPoint();
  pt.x = evt.clientX;
  pt.y = evt.clientY;
  const ctm = svg.getScreenCTM()?.inverse();
  if (!ctm) return null;
  const p = pt.matrixTransform(ctm);
  return { x: p.x, y: p.y };
}

function hitTestBoxes(boxes, img, x, y) {
  let best = null;
  let bestArea = Infinity;
  for (const b of boxes) {
    const { x: bx, y: by, w, h, area } = boxPixelRect(b, img);
    const quad = boxPixelQuad(b, img);
    const inside = quad ? pointInPolygon(x, y, quad) : x >= bx && x <= bx + w && y >= by && y <= by + h;
    if (inside && area < bestArea) {
      best = b;
      bestArea = area;
    }
  }
  return best;
}

function buildOverlay(img, boxes, captionLinks = [], xrefLinks = [], readingOrderSteps = [], keyValueLinks = [], fragmentLinks = [], fragmentNavItems = [], defaultResolution = { width: 512, height: 512 }, { pageNum = null } = {}) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.classList.add("overlay");
  const W = img.naturalWidth;
  const H = img.naturalHeight;
  const m = img.parentElement?.pageMargin;
  // Over the page's margin too, where its locations reach off it: its coordinates stay the image's.
  svg.setAttribute("viewBox", m ? `${-m.l * W} ${-m.t * H} ${W * (1 + m.l + m.r)} ${H * (1 + m.t + m.b)}` : `0 0 ${W} ${H}`);
  if (m) svg.setAttribute("preserveAspectRatio", "none");
  svg.dataset.scaleKey = overlayScaleKey(img);
  svg.setAttribute("overflow", "hidden");

  appendCaptionLinks(svg, img, captionLinks);
  appendXrefLinks(svg, img, xrefLinks);
  appendKeyValueLinks(svg, img, keyValueLinks);
  appendFragmentLinks(svg, img, fragmentLinks, defaultResolution);
  appendReadingOrderOverlay(svg, img, readingOrderSteps);

  const defs = ensureOverlayDefs(svg);
  ensureLayerHatchPatterns(defs);

  for (const b of sortedOverlayBoxes(boxes)) {
    const { x, y, w, h } = boxPixelRect(b, img);
    const quad = boxPixelQuad(b, img);
    const cls = bboxClassForKind(b.kind);
    const kindClass = kindClassForTag(b.kind);
    const layerClass = layerClassForValue(b.layer ?? "body");

    const rect = document.createElementNS("http://www.w3.org/2000/svg", quad ? "polygon" : "rect");
    rect.setAttribute(
      "class",
      `bbox bbox-${cls} ${kindClass}${layerClass ? ` ${layerClass}` : ""}${quad ? " bbox-quad" : ""}`,
    );
    if (quad) {
      rect.setAttribute("points", quad.map((p) => p.join(",")).join(" "));
    } else {
      rect.setAttribute("x", String(x));
      rect.setAttribute("y", String(y));
      rect.setAttribute("width", String(Math.max(w, 1)));
      rect.setAttribute("height", String(Math.max(h, 1)));
    }
    rect.setAttribute("data-element-id", b.elementId);
    svg.appendChild(rect);
    // Where the text starts and which way it runs: a tick along its top edge, from its first corner.
    if (quad) {
      const [[ax, ay], [bx, by]] = quad;
      const tick = document.createElementNS("http://www.w3.org/2000/svg", "line");
      tick.setAttribute("class", `bbox bbox-${cls} ${kindClass}${layerClass ? ` ${layerClass}` : ""} bbox-quad-start`);
      tick.setAttribute("x1", String(ax));
      tick.setAttribute("y1", String(ay));
      tick.setAttribute("x2", String(ax + (bx - ax) * 0.15));
      tick.setAttribute("y2", String(ay + (by - ay) * 0.15));
      tick.setAttribute("data-element-id", b.elementId);
      svg.appendChild(tick);
    }
  }

  appendFragmentNavButtons(svg, img, fragmentNavItems);

  svg.addEventListener("click", (e) => {
    if (pagePanSuppressClick) {
      pagePanSuppressClick = false;
      return;
    }
    // Where on the page, worked out first: making another page current replaces this overlay, which then has no place
    // on the screen any more.
    const coords = imageCoordsFromEvent(svg, e);
    // Another page of the continuous stream: it becomes the current page first. Its element ids are assigned the
    // same way as this overlay's, so what was clicked keeps its id. A click off its boxes goes to its first element.
    if (pageNum && pageStream && pageNum !== state?.currentPage) {
      const onElement = e.target.closest(".fragment-nav-btn, .overlay-badge[data-element-id]")
        || (coords && hitTestBoxes(boxes, img, coords.x, coords.y));
      activateStreamPage(pageNum);
      if (state?.currentPage !== pageNum) return;
      if (!onElement) {
        selectFirstElementOfPage(pageNum);
        return;
      }
    }
    const navBtn = e.target.closest(".fragment-nav-btn:not(.fragment-nav-btn-disabled)");
    if (navBtn) {
      e.stopPropagation();
      const navGroup = navBtn.closest(".fragment-nav");
      const elementId = navGroup?.getAttribute("data-element-id");
      const direction = navBtn.getAttribute("data-nav");
      if (elementId && direction) navigateThreadFragment(elementId, direction);
      return;
    }
    const badge = e.target.closest(".overlay-badge[data-element-id]");
    if (badge) {
      const elementId = resolveSelectionElementId(badge.getAttribute("data-element-id"));
      if (elementId) selectElement(elementId);
      return;
    }
    if (!coords) return;
    const hit = hitTestBoxes(boxes, img, coords.x, coords.y);
    if (hit) selectElement(hit.elementId);
    else clearSelection();
  });

  svg.addEventListener("mousemove", (e) => {
    const coords = imageCoordsFromEvent(svg, e);
    svg.style.cursor = coords && hitTestBoxes(boxes, img, coords.x, coords.y) ? "pointer" : "";
  });
  svg.addEventListener("mouseleave", () => {
    svg.style.cursor = "";
  });

  return svg;
}

function selectElement(elementId, facet = "text") {
  if (!elementId) return;
  selectedElementId = elementId;
  selectedFacet = facet;
  applySelection();
  revealSelectionInEditor();
  if (!tokenLens.syncing) seekTraceToElement(elementId);
}

function clearSelection() {
  selectedElementId = null;
  applySelection();
  syncEditorCurrentLine();
}

function isLayoutLayerHidden(layer) {
  if (layer === "furniture") return !showLayoutFurniture;
  if (layer === "background") return !showLayoutBackground;
  return !showLayoutBody;
}

/** True when the layer, type and contents selections in the Overlays panel hide this element's bbox. */
function isElementOverlayHidden(el) {
  if (!showPictureContents && isPictureContentElement(el)) return true;
  if (!showTableContents && isTableOnlyContentElement(el)) return true;
  if (!showIndexContents && isIndexContentElement(el)) return true;
  if (isLayoutLayerHidden(elementLayer(el))) return true;
  return hiddenOverlayTypes.has(overlayTypeOf(el));
}

function isContentsOptionHidden(elementId, clickVisible, idToElement = state?.idToElement) {
  if (clickVisible) return false;
  const el = idToElement?.get(elementId);
  return Boolean(el) && isElementOverlayHidden(el);
}

function applyBboxVisibility() {
  if (!state?.hasPageView || !els.pagePane) return;

  // A selection on the current page also marks its thread's fragments on the other pages of a continuous stream.
  const selectedEl = selectedElementId ? state.idToElement?.get(selectedElementId) : null;
  const selectedThreadId = selectedEl ? elementThreadId(selectedEl) : null;
  for (const svg of els.pagePane.querySelectorAll(".page-view > svg.overlay")) {
    const wrap = svg.parentElement;
    const img = wrap.querySelector(":scope > img");
    if (wrap.classList.contains("is-live")) {
      if (img) redrawReadingOrderArrows(svg, img, state.pageViewOverlay?.readingOrderSteps ?? []);
      const peerIds = selectedElementId ? fragmentPeerElementIds(selectedElementId) : new Set();
      applyOverlayVisibility(svg, {
        selectedId: selectedElementId,
        tracedId: tokenLens.currentId,
        peerIds,
        idToElement: state.idToElement,
      });
    } else {
      const meta = svg.overlayMeta;
      if (img && meta) redrawReadingOrderArrows(svg, img, meta.readingOrderSteps, meta.idToElement);
      const peerIds = new Set();
      if (selectedThreadId && meta) {
        for (const [node, id] of meta.elementIds) if (elementThreadId(node) === selectedThreadId) peerIds.add(id);
      }
      applyOverlayVisibility(svg, { selectedId: null, tracedId: null, peerIds, idToElement: meta?.idToElement });
    }
  }
  syncStreamConnectorVisibility(selectedThreadId);
  updateBboxNavButtons();
}

function applyOverlayVisibility(root, { selectedId, tracedId, peerIds, idToElement }) {
  for (const el of root.querySelectorAll(".bbox")) {
    el.classList.remove("related");
    const elementId = el.getAttribute("data-element-id");
    // The element a token trace is on shows like a selection.
    const traced = elementId === tracedId;
    const clickVisible = elementId === selectedId || traced || peerIds.has(elementId);
    if (showAllBboxes) {
      if (isContentsOptionHidden(elementId, clickVisible, idToElement)) {
        el.classList.add("bbox-hidden");
      } else {
        el.classList.remove("bbox-hidden");
        if (peerIds.has(elementId)) {
          el.classList.add("related");
        }
      }
      continue;
    }
    if (elementId === selectedId || traced) {
      el.classList.remove("bbox-hidden");
    } else if (peerIds.has(elementId)) {
      el.classList.remove("bbox-hidden");
      el.classList.add("related");
    } else {
      el.classList.add("bbox-hidden");
    }
  }

  for (const el of root.querySelectorAll(".element-badge")) {
    const elementId = el.getAttribute("data-element-id");
    const clickVisible = elementId === selectedId || peerIds.has(elementId);
    if (!showAllBboxes || !showLayoutBadges) {
      el.classList.add("bbox-hidden");
      continue;
    }
    el.classList.toggle("bbox-hidden", isContentsOptionHidden(elementId, clickVisible, idToElement));
  }

  for (const el of root.querySelectorAll(".caption-link")) {
    el.classList.toggle("bbox-hidden", !showAllBboxes || !showCaptionLinks);
  }

  for (const el of root.querySelectorAll(".xref-link")) {
    el.classList.toggle("bbox-hidden", !showAllBboxes || !showXrefLinks);
  }

  for (const el of root.querySelectorAll(".key-value-link")) {
    el.classList.toggle("bbox-hidden", !showAllBboxes || !showKeyValueLinks);
  }

  for (const el of root.querySelectorAll(".fragment-link")) {
    const clickVisible = peerIds.size > 0 && isFragmentLinkRelevant(el, peerIds);
    const optionVisible = showAllBboxes && showFragmentLinks;
    el.classList.toggle("bbox-hidden", !(clickVisible || optionVisible));
  }

  for (const el of root.querySelectorAll(".fragment-nav")) {
    const elementId = el.getAttribute("data-element-id");
    const clickVisible = elementId === selectedId || peerIds.has(elementId);
    const optionVisible = showAllBboxes && showFragmentLinks;
    el.classList.toggle("bbox-hidden", !(clickVisible || optionVisible));
  }

  for (const el of root.querySelectorAll(".reading-order-step")) {
    el.classList.toggle("bbox-hidden", !showAllBboxes || !showReadingOrder);
  }
}

function findMarkupElementForSelection(elementId) {
  if (!els.markupPane) return null;
  const root = livePaneRoot(els.markupPane);
  return (
    root.querySelector(`.markup-el-virtual-text[data-element-id="${elementId}"]`) ||
    root.querySelector(`[data-element-id="${elementId}"]`)
  );
}

function findRenderedElementForSelection(elementId) {
  if (!els.renderedPane) return null;
  // Scoped to `.rendered-doc` (the pageless-view root) so this never matches a
  // `.rendered-el` inside the paged view's `.paged-canvas`, which shares the same
  // container and the same data-element-id values but has its own selection
  // handling (`.paged-el-slot.selected`, below).
  const root = livePaneRoot(els.renderedPane);
  // Parts joined on from a later page carry that page's ids: they are not this page's elements.
  const own = (selector) => [...root.querySelectorAll(selector)].find((el) => !el.closest("[data-continued-page]")) ?? null;
  const direct =
    own(`.rendered-doc .rendered-el-virtual-text[data-element-id="${elementId}"]`) ||
    own(`.rendered-doc .rendered-el[data-element-id="${elementId}"]`);
  // A fragment of a joined paragraph: the selection shows on the whole paragraph (its part is marked in it).
  if (direct) return direct.classList.contains("rendered-fragment-part") ? direct.closest(".rendered-fragment-merged") ?? direct : direct;
  const joined = joinedPartBlock(elementId);
  if (joined) return joined;

  const xmlEl = state?.idToElement?.get(elementId);
  const threadId = xmlEl ? elementThreadId(xmlEl) : null;
  if (!threadId) return null;

  const merged = root.querySelector(
    `.rendered-doc .rendered-fragment-merged[data-thread-id="${threadId}"]`,
  );
  if (!merged) return null;

  const primaryId = merged.getAttribute("data-element-id");
  if (!primaryId || primaryId === elementId) return merged;
  return fragmentPeerElementIds(primaryId).has(elementId) ? merged : null;
}

/** In a joined paragraph shown as the selection, the part of the selected fragment (of the current page). */
function selectedFragmentPart(block) {
  if (!block.classList.contains("rendered-fragment-merged")) return null;
  const page = state?.currentPage;
  return [...block.querySelectorAll(`.rendered-fragment-part[data-element-id="${selectedElementId}"]`)]
    .find((part) => (part.dataset.continuedPage ? Number(part.dataset.continuedPage) === page : !part.closest("[data-continued-page]")
      && Number(part.closest(".pane-page-block")?.dataset.page ?? page) === page)) ?? null;
}

/** The block (on an earlier page) that the continuous Flowing Preview joined a fragment of the current page onto. */
function joinedPartBlock(elementId) {
  const page = state?.currentPage;
  const part = els.renderedPane?.querySelector(
    `[data-continued-page="${page}"][data-element-id="${elementId}"], [data-continued-page="${page}"] [data-element-id="${elementId}"]`,
  );
  return part?.closest(".rendered-fragment-merged") ?? null;
}

function revealRenderedSelectionContext(renderedEl) {
  const pictureContents = renderedEl.closest(".rendered-picture-contents");
  if (pictureContents && !pictureContents.open) {
    pictureContents.open = true;
  }
  revealReadingLayerForSelection(renderedEl);
}

function revealReadingLayerForSelection(renderedEl) {
  const layer = renderedEl.getAttribute("data-doclang-layer");
  if (!layer || layer === "body") return;
  let changed = false;
  if (layer === "furniture" && !showReadingFurniture) {
    showReadingFurniture = true;
    changed = true;
  } else if (layer === "background" && !showReadingBackground) {
    showReadingBackground = true;
    changed = true;
  }
  if (!changed) return;
  syncReadingLayerCheckboxes();
  syncReadingLayerVisibility();
}

function applySelection() {
  applySelectionCore();
  syncSelectionEditUi();
  // The inspector appears above the source and moves it: scroll to the selection again, now that the layout has settled.
  if (selectedElementId) findMarkupElementForSelection(selectedElementId)?.scrollIntoView({ block: "nearest" });
}

function applySelectionCore() {
  updateBboxNavButtons();
  els.markupPane?.querySelectorAll(".markup-el.selected").forEach((el) => {
    el.classList.remove("selected");
  });
  els.renderedPane?.querySelectorAll(".rendered-el.selected, .rendered-fragment-part.part-selected").forEach((el) => {
    el.classList.remove("selected", "part-selected");
  });
  els.renderedPane?.querySelectorAll(".paged-el-slot.selected").forEach((el) => {
    el.classList.remove("selected");
  });
  if (!els.pagePane) return;
  els.pagePane.querySelectorAll(".bbox.selected, .overlay-badge.selected").forEach((el) => {
    el.classList.remove("selected");
  });

  if (!selectedElementId) {
    const img = livePageImg();
    if (img) syncOverlayBadges(img);
    applyBboxVisibility();
    return;
  }

  const markupEl = findMarkupElementForSelection(selectedElementId);
  if (markupEl) {
    markupEl.classList.add("selected");
    markupEl.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }

  const renderedEl = findRenderedElementForSelection(selectedElementId);
  if (renderedEl) {
    revealRenderedSelectionContext(renderedEl);
    renderedEl.classList.add("selected");
    renderedEl.scrollIntoView({ block: "nearest", behavior: "smooth" });
    selectedFragmentPart(renderedEl)?.classList.add("part-selected");
  }

  const pagedSlot = els.renderedPane && livePaneRoot(els.renderedPane).querySelector(`.paged-el-slot[data-element-id="${selectedElementId}"]`);
  if (pagedSlot) pagedSlot.classList.add("selected");

  if (state?.hasPageView) {
    for (const el of livePageView()?.querySelectorAll(`[data-element-id="${selectedElementId}"]`) ?? []) {
      el.classList.add("selected");
    }
  }

  const img = livePageImg();
  if (img) syncOverlayBadges(img);
  applyBboxVisibility();
  revealSelectionInStream();
  if (isContinuousLayout()) for (const pane of textStreamPanes()) setPaneSticky(pane, state.currentPage);
}

function buildMarkupView(segment, elementIds) {
  const root = document.createElement("div");
  root.className = "markup";
  ({ glue: markupGlue, spaces: markupSpaces } = computeMarkupGlue(segment));
  for (const el of segment) {
    if (el.nodeType === Node.ELEMENT_NODE) {
      root.appendChild(buildMarkupElement(el, 0, elementIds));
    }
  }
  if (isLiveWritingSegment(segment)) root.appendChild(buildLiveWaiting()); // where the next lines will come
  root.addEventListener("click", (e) => {
    const attrToggle = e.target.closest(".xml-attr-value-chip");
    if (attrToggle) {
      e.stopPropagation();
      toggleTruncatableMarkupAttrValue(attrToggle);
      return;
    }
    const toggle = e.target.closest(".markup-fold-toggle");
    if (toggle) {
      e.stopPropagation();
      const block = toggle.closest(".markup-el-foldable");
      if (block) {
        const collapsed = block.classList.toggle("markup-collapsed");
        toggle.setAttribute("aria-expanded", String(!collapsed));
        toggle.setAttribute("aria-label", collapsed ? "Expand" : "Collapse");
      }
      return;
    }
    // Clicking an alternative renders it; clicking the replaced host restores the original.
    const altOption = e.target.closest(".markup-alt-option");
    if (altOption) {
      e.stopPropagation();
      chooseAlternative(Number(altOption.dataset.altHost), Number(altOption.dataset.altOpt));
      return;
    }
    const altRestore = e.target.closest("[data-alt-restore]");
    if (altRestore) {
      e.stopPropagation();
      chooseAlternative(Number(altRestore.dataset.altRestore), null);
      return;
    }
    activatePageBlockOf(e.target, els.markupPane);
    const elementId = resolveMarkupClickTarget(e.target);
    if (elementId) {
      selectElement(elementId, clickFacet(e.target, ".markup-el-virtual-text", ".markup-el"));
      seekTrackToElement(elementId);
    }
  });
  if (editableEntry()) wireMarkupDrag(root);
  return root;
}

/** Selecting a cue block in the source view seeks the track's player to it. */
function seekTrackToElement(elementId) {
  const row = els.renderedPane && livePaneRoot(els.renderedPane).querySelector(
    `.rendered-doc .rendered-track-cue[data-element-id="${elementId}"]`,
  );
  row?.trackSeek?.();
}

function sliceHasMarkupContent(nodes) {
  for (const node of nodes) {
    if (isTextLikeNode(node) && !isWhitespaceOnlyText(node)) return true;
    if (node.nodeType === Node.ELEMENT_NODE) return true;
  }
  return false;
}

function isVirtualTextSkippableNode(node) {
  if (isWhitespaceOnlyText(node)) return true;
  if (node.nodeType !== Node.ELEMENT_NODE) return false;
  const tag = localName(node);
  return tag === "location" || HEAD_TAGS.has(tag);
}

function shouldWrapVirtualText(contentNodes) {
  if (!sliceHasMarkupContent(contentNodes)) return false;

  for (const node of contentNodes) {
    if (isVirtualTextSkippableNode(node)) continue;
    if (isTextLikeNode(node)) return true;
    if (node.nodeType === Node.ELEMENT_NODE && !isSemanticElement(node)) return true;
  }
  return false;
}

function appendRenderedSliceContent(container, hostEl, contentNodes, elementIds) {
  if (!sliceHasMarkupContent(contentNodes)) return;
  if (shouldWrapVirtualText(contentNodes)) {
    container.appendChild(renderVirtualTextBlock(hostEl, contentNodes, elementIds));
    return;
  }
  for (const node of contentNodes) {
    if (isVirtualTextSkippableNode(node)) continue;
    if (node.nodeType === Node.ELEMENT_NODE && RENDER_BLOCK_TAGS.has(localName(node))) {
      const rendered = renderBlockElement(node, elementIds, { inline: false });
      if (rendered) container.appendChild(rendered);
    } else {
      appendRenderedNode(container, node, elementIds, { inline: true });
    }
  }
}

/* ---- Display-only line breaks of the source view ---------------------- *
 * The source view puts elements on lines of their own, but a line break in a
 * text block reads as a space (DocLang 0.9, whitespace handling). So a gap of
 * the text (between two characters, across tags and element heads) that has no
 * whitespace in the source but spans lines gets one mark, on the line break
 * between siblings where possible. Classification as in the doclang toolkit
 * (migration/_steps/v0_8_to_0_9.py).
 * ------------------------------------------------------------------- */

const WS_RAW_TEXT_TAGS = new Set([
  "text", "heading", "footnote", "page_header", "page_footer", "formula", "code", "marker", "field_heading", "key", "value",
  "hint", "caption", "description", "summary", "classification", "content", "bold", "italic", "underline", "strikethrough",
  "superscript", "subscript", "handwriting", "rtl", "voice", "chapter",
]);
const WS_VIRTUAL_TEXT_TAGS = new Set(["list", "table", "index", "tabular", "track"]);
const WS_NEVER_INLINE_TAGS = new Set(["caption", "description", "summary", "voice", "chapter"]);
const WS_SEMANTIC_TAGS = new Set([
  "text", "heading", "footnote", "page_header", "page_footer", "formula", "code", "field_heading", "key", "value", "marker", "hint",
]);
const WS_TEXT_LEVEL_TAGS = new Set([...RENDER_FORMAT_TAGS, "checkbox"]);
const WS_HEAD_TAGS = new Set(["label", "thread", "h_thread", "xref", "href", "layer", "location", "caption", "description", "summary", "custom"]);
const WS_DELIMITER_TAGS = new Set([
  "ldiv", "fcel", "ecel", "ched", "rhed", "corn", "srow", "lcel", "ucel", "xcel", "nl", "bdiv", "hours", "minutes", "seconds",
  "msecs", "voice", "chapter", "frame", "audio", "cover",
]);

/** Whether `el`, in a list item, a cell or a transcript turn, is part of a virtual <text>. */
function isInVirtualText(el) {
  const parent = el.parentElement;
  if (localName(parent) === "track") return true;
  const nodes = [...parent.childNodes];
  const isDelimiter = (n) => n.nodeType === Node.ELEMENT_NODE && WS_DELIMITER_TAGS.has(localName(n));
  let start = nodes.indexOf(el);
  let end = start;
  while (start > 0 && !isDelimiter(nodes[start - 1])) start -= 1;
  while (end + 1 < nodes.length && !isDelimiter(nodes[end + 1])) end += 1;
  return nodes.slice(start, end + 1).some((n) => (isTextLikeNode(n)
    ? !isWhitespaceOnlyText(n)
    : n.nodeType === Node.ELEMENT_NODE && WS_TEXT_LEVEL_TAGS.has(localName(n))));
}

/** Whether `el` is part of the text block around it, rather than a block of its own. */
function isInlineInTextBlock(el) {
  const tag = localName(el);
  const parent = el.parentElement;
  if (!parent || !WS_RAW_TEXT_TAGS.has(tag) || WS_NEVER_INLINE_TAGS.has(tag)) return false;
  const parentTag = localName(parent);
  const inBody = WS_RAW_TEXT_TAGS.has(parentTag)
    || (WS_VIRTUAL_TEXT_TAGS.has(parentTag) && (!WS_SEMANTIC_TAGS.has(tag) || isInVirtualText(el)));
  if (!inBody) return false;
  for (let a = parent; a; a = a.parentElement) if (localName(a) === "head") return false;
  return true;
}

/** Whether the source view shows `el` on a single line, tags and text together. */
function isSingleLineMarkup(el) {
  const tag = localName(el);
  if (tag === "list" || tag === "track" || OTSL_CONTAINER_TAGS.has(tag)) return false;
  return !el.childNodes.length || isTextOnlyMarkup(el);
}

function isTextOnlyMarkup(el) {
  // Whitespace is layout, except in <content>, where it is the text itself (e.g. <content> </content>).
  const literal = localName(el) === "content";
  return !childElements(el).length
    && [...el.childNodes].some((n) => isTextLikeNode(n) && (literal || !isWhitespaceOnlyText(n)));
}

/**
 * How the text blocks of `segment` read. `glue` holds the display-only line breaks: for a source node and its line
 * ("whole", "open" or "close"), whether the break after it ("end") or before it ("start") has no whitespace in the
 * source. `spaces` holds, for a text node, which of its edges has the space a run of whitespace reads as ("lead",
 * "trail", or "only" for a node of just whitespace): the run's first character, as the spec attributes it.
 * @returns {{ glue: WeakMap<Node, Record<string, { end?: boolean, start?: boolean }>>, spaces: WeakMap<Node, { lead?: boolean, trail?: boolean, only?: boolean }> }}
 */
function computeMarkupGlue(segment) {
  const glue = new WeakMap();
  const spaces = new WeakMap();
  const keepSpace = ({ node, at }) => spaces.set(node, { ...spaces.get(node), [at]: true });
  const mark = ([node, part], side) => {
    if (!glue.has(node)) glue.set(node, {});
    const lines = glue.get(node);
    lines[part] = { ...lines[part], [side]: true };
  };

  /** Goes through a text block's lines, whitespace and characters: one mark for each gap without whitespace. */
  const flush = (tokens) => {
    let prev = null;
    let gap = null;
    for (const token of tokens) {
      if (token.kind === "line") {
        if (gap && prev) gap.breaks.push({ from: prev.last, to: token.first, weight: prev.depth + token.depth });
        prev = token;
      } else if (token.kind === "space") {
        if (gap) gap.space ??= token;
      } else {
        if (gap?.space) {
          keepSpace(gap.space);
        } else if (gap?.breaks.length) {
          const shallowest = gap.breaks.reduce((a, b) => (b.weight < a.weight ? b : a));
          mark(shallowest.from, "end");
          mark(shallowest.to, "start");
        }
        gap = { space: null, breaks: [] };
      }
    }
    tokens.length = 0;
  };

  const pushText = (tokens, node) => {
    const text = node.textContent ?? "";
    if (!text) return;
    if (/^[ \t\r\n]+$/.test(text)) {
      tokens.push({ kind: "space", node, at: "only" });
      return;
    }
    if (/^[ \t\r\n]/.test(text)) tokens.push({ kind: "space", node, at: "lead" });
    tokens.push({ kind: "char" });
    if (/[ \t\r\n]$/.test(text)) tokens.push({ kind: "space", node, at: "trail" });
  };
  const pushLine = (tokens, node, part, depth) => {
    tokens.push({ kind: "line", first: [node, part], last: [node, part], depth });
  };
  /** An element shown on its lines, whose inside does not matter to the text around it. */
  const pushOpaque = (tokens, el, depth) => {
    const single = isSingleLineMarkup(el);
    tokens.push({ kind: "line", first: [el, single ? "whole" : "open"], last: [el, single ? "whole" : "close"], depth });
  };

  const walk = (el, tokens, depth) => {
    for (const child of el.childNodes) {
      if (isTextLikeNode(child)) {
        if (!isWhitespaceOnlyText(child)) pushLine(tokens, child, "whole", depth);
        pushText(tokens, child);
      } else if (child.nodeType === Node.ELEMENT_NODE) {
        const tag = localName(child);
        if (isInlineInTextBlock(child)) {
          if (tag === "content") {
            pushOpaque(tokens, child, depth);
            tokens.push({ kind: "char" });
          } else if (isSingleLineMarkup(child)) {
            pushLine(tokens, child, "whole", depth);
            for (const text of child.childNodes) if (isTextLikeNode(text)) pushText(tokens, text);
          } else {
            pushLine(tokens, child, "open", depth);
            walk(child, tokens, depth + 1);
            pushLine(tokens, child, "close", depth);
          }
        } else if (WS_HEAD_TAGS.has(tag)) {
          pushOpaque(tokens, child, depth); // disregarded here: its text blocks are read on their own
          visit(child);
        } else if (WS_SEMANTIC_TAGS.has(tag) || WS_DELIMITER_TAGS.has(tag)) {
          flush(tokens);
          visit(child);
        } else {
          pushOpaque(tokens, child, depth); // e.g. a checkbox or picture: part of the text
          tokens.push({ kind: "char" });
          visit(child);
        }
      }
    }
  };

  const visit = (el) => {
    const tag = localName(el);
    if (WS_RAW_TEXT_TAGS.has(tag) || WS_VIRTUAL_TEXT_TAGS.has(tag)) {
      const tokens = [];
      walk(el, tokens, 1);
      flush(tokens);
    } else {
      for (const child of childElements(el)) visit(child);
    }
  };

  for (const el of segment) if (el.nodeType === Node.ELEMENT_NODE) visit(el);
  return { glue, spaces };
}

let markupGlue = new WeakMap();
let markupSpaces = new WeakMap();
/** Which node, and which part of it ("whole", "open" or "close"), each line of the source view shows. */
const markupLineSources = new WeakMap();

/** A space read from a node of just whitespace has no line of its own: it goes at the end of the line before. */
function appendMarkupLoneSpace(container, fallbackLine) {
  const lines = container.querySelectorAll(".markup-line");
  const line = lines[lines.length - 1] ?? fallbackLine;
  line?.querySelector(".markup-line-body")?.appendChild(document.createTextNode(" "));
}

function appendGlueMark(parent, className, hint) {
  const mark = document.createElement("span");
  mark.className = `markup-glue-mark ${className}`;
  mark.setAttribute("aria-hidden", "true");
  mark.dataset.hint = hint;
  parent.appendChild(mark);
}

function markGlueLine(line, node, part) {
  if (line) markupLineSources.set(line, { node, part });
  const glued = markupGlue.get(node)?.[part];
  if (!line || !glued) return;
  if (glued.end) appendGlueMark(line.querySelector(".markup-line-body"), "markup-glue-end", "This line break is not in the source; only used for display");
  if (glued.start) appendGlueMark(line.querySelector(".markup-line-content"), "markup-glue-start", "This spacing is not in the source; only used for display");
}

/** The source view's text as spans, whichever way it is split (a CDATA section, the tokens of the token lens). */
const MARKUP_TEXT_SPANS = ".xml-text, .xml-cdata, .xml-cdata-delimiter";

/** Where each node of the current document is in its source, as parsed (nothing while an alternative is swapped in). */
function markupSourceSpans() {
  if (state.markupSpans?.xml === state.markupXml) return state.markupSpans.spans;
  const spans = new Map();
  const pieces = scanMarkupPieces(state.markupXml);
  let at = 0;
  for (const piece of pieces) {
    piece.start = at;
    at += piece.raw.length;
  }
  const tree = buildMarkupPieceTree(pieces);
  const rootPiece = tree.children.find((c) => c.piece.type === "open");
  if (rootPiece) {
    rootPiece.node = state.docRoot;
    pairMarkupPieces(rootPiece, state.docRoot);
  }
  (function collect(node) {
    for (const c of node.children) {
      if (!c.node) continue;
      const openEnd = c.piece.start + c.piece.raw.length;
      const closeStart = c.close?.start ?? openEnd;
      spans.set(c.node, { start: c.piece.start, openEnd, closeStart, end: closeStart + (c.close?.raw.length ?? 0) });
      collect(c);
    }
  })(tree);
  state.markupSpans = { xml: state.markupXml, spans };
  return spans;
}

/** The characters of `text` that positions in text count: all but whitespace, which can be shown differently, or in <content> (`literal`) all but CR. */
function countedMarkupChars(text, literal) {
  return text.replace(literal ? /\r/g : /[ \t\r\n]/g, "").length;
}

/**
 * The source offset in [from, to) of the shown text's `count`th character: where it starts ("start") or where the one
 * before it ends ("end"). Whitespace aside, the source view shows the text as written, with entities decoded.
 */
function sourceTextOffset(from, to, count, side, literal) {
  const xml = state.markupXml;
  const entity = /&(?:#(\d+)|#x([\da-f]+)|\w+);/iy;
  let seen = 0;
  let lastEnd = from;
  let cdataEnd = -1;
  let i = from;
  while (i < to) {
    if (i >= cdataEnd && xml.startsWith("<!--", i)) {
      i = xml.indexOf("-->", i) + 3;
      continue;
    }
    if (i >= cdataEnd && xml.startsWith("<![CDATA[", i)) cdataEnd = xml.indexOf("]]>", i) + 3;
    let shown = xml[i];
    let length = 1;
    if (i >= cdataEnd) {
      entity.lastIndex = i;
      const m = entity.exec(xml);
      if (m) {
        const code = m[1] ? Number(m[1]) : m[2] ? parseInt(m[2], 16) : null;
        shown = code === null ? "x" : String.fromCodePoint(code);
        length = m[0].length;
      }
    }
    const counted = countedMarkupChars(shown, literal);
    if (counted) {
      if (side === "start" && seen >= count) return i;
      seen += counted;
      lastEnd = i + length;
      if (side === "end" && seen >= count) return lastEnd;
    }
    i += length;
  }
  return side === "start" ? to : lastEnd;
}

/** The source offset of a selection's end in a line: `point` when it is inside the line's text, else the line's edge. */
function sourceOffsetInLine(line, point, side) {
  const { node, part } = markupLineSources.get(line);
  const span = markupSourceSpans().get(node);
  const body = line.querySelector(".markup-line-body");
  const isText = isTextLikeNode(node);
  const hasText = isText || (part === "whole" && Boolean(body.querySelector(MARKUP_TEXT_SPANS)));
  if (!hasText) {
    if (part === "open") return side === "start" ? span.start : line.parentElement.classList.contains("markup-collapsed") ? span.end : span.openEnd;
    if (part === "close") return side === "start" ? span.closeStart : span.end;
    return side === "start" ? span.start : span.end;
  }

  const [from, to] = isText ? [span.start, span.end] : [span.openEnd, span.closeStart];
  const literal = localName(isText ? node.parentElement : node) === "content";
  // Before the first or after the last character, an element has its tags to go, a text node its whitespace to leave out.
  const edge = (atStart) => {
    if (!isText) return atStart ? (side === "start" ? span.start : span.openEnd) : side === "start" ? span.closeStart : span.end;
    return sourceTextOffset(from, to, atStart ? 0 : Infinity, side, literal);
  };
  if (!point) return edge(side === "start");

  const before = document.createRange();
  before.setStart(body, 0);
  before.setEnd(point.container, point.offset);
  const shown = [...before.cloneContents().querySelectorAll(MARKUP_TEXT_SPANS)].map((s) => s.textContent).join("");
  const anchor = point.container.nodeType === Node.ELEMENT_NODE ? point.container : point.container.parentElement;
  if (!anchor.closest(MARKUP_TEXT_SPANS)) return edge(!shown);
  return sourceTextOffset(from, to, countedMarkupChars(shown, literal), side, literal);
}

/** The part of the source that the selection in the source view spans: null if it has no source (only ghost tags, say). */
function markupSourceForSelection(root, range) {
  const spans = markupSourceSpans();
  const lines = [...root.querySelectorAll(".markup-line")].filter((line) => {
    if (!spans.has(markupLineSources.get(line)?.node) || !range.intersectsNode(line)) return false;
    const inLine = document.createRange();
    inLine.selectNodeContents(line.querySelector(".markup-line-body"));
    if (range.compareBoundaryPoints(Range.START_TO_START, inLine) > 0) inLine.setStart(range.startContainer, range.startOffset);
    if (range.compareBoundaryPoints(Range.END_TO_END, inLine) < 0) inLine.setEnd(range.endContainer, range.endOffset);
    return inLine.toString().trim() !== "";
  });
  if (!lines.length) return null;
  const pointIn = (line, container, offset) => (line.querySelector(".markup-line-body").contains(container) ? { container, offset } : null);
  const first = lines[0];
  const last = lines[lines.length - 1];
  const start = sourceOffsetInLine(first, pointIn(first, range.startContainer, range.startOffset), "start");
  const end = sourceOffsetInLine(last, pointIn(last, range.endContainer, range.endOffset), "end");
  return start < end ? state.markupXml.slice(start, end) : null;
}

/** Copying from the source view gives the source the selection spans. With an alternative swapped in, the document no longer matches the source. */
function onMarkupCopy(e) {
  const selection = window.getSelection();
  if (!selection?.rangeCount || selection.isCollapsed || state?.altInactive?.size) return;
  const range = selection.getRangeAt(0);
  // The page's source the selection is in (a continuous view has one per page).
  const common = range.commonAncestorContainer;
  const root = (common.nodeType === Node.ELEMENT_NODE ? common : common.parentElement)?.closest(".markup");
  if (!root || !els.markupPane?.contains(root)) return;
  if (!root.contains(range.commonAncestorContainer)) return;
  const source = markupSourceForSelection(root, range);
  if (source === null) return;
  e.clipboardData.setData("text/plain", source);
  e.preventDefault();
}

function appendMarkupNodesFromSlice(parent, depth, nodes, elementIds) {
  for (const child of nodes) {
    if (isTextLikeNode(child)) {
      const text = formatMarkupTextNode(child);
      if (text === " ") {
        appendMarkupLoneSpace(parent);
      } else if (text) {
        appendMarkupTextLine(parent, depth, text, child);
        markGlueLine(parent.lastElementChild, child, "whole");
      }
    } else if (child.nodeType === Node.ELEMENT_NODE) {
      parent.appendChild(buildMarkupElement(child, depth, elementIds));
    }
  }
}

function appendMarkupVirtualText(parent, depth, hostEl, contentNodes, elementIds) {
  if (!shouldWrapVirtualText(contentNodes)) {
    appendMarkupNodesFromSlice(parent, depth, contentNodes, elementIds);
    return;
  }

  const block = document.createElement("div");
  block.className = "markup-el markup-el-virtual-text";
  const elementId = elementIds.get(hostEl);
  if (elementId) block.setAttribute("data-element-id", elementId);

  appendMarkupFoldableOpen(block, depth, "text", [], VIRTUAL_TEXT_TAG_HINT);
  block.classList.add("markup-el-foldable");

  const foldBody = document.createElement("div");
  foldBody.className = "markup-fold-body";
  const children = document.createElement("div");
  children.className = "markup-children";
  appendMarkupNodesFromSlice(children, depth + 1, contentNodes, elementIds);
  foldBody.appendChild(children);
  appendMarkupCloseTag(foldBody, depth, "text", VIRTUAL_TEXT_TAG_HINT);
  block.appendChild(foldBody);
  parent.appendChild(block);
}

function buildMarkupFoldableElement(el, depth, elementIds, buildBody) {
  const tag = localName(el);
  const block = document.createElement("div");
  block.className = "markup-el";
  const elementId = elementIds.get(el);
  if (elementId) block.setAttribute("data-element-id", elementId);

  const attributes = markupAttributes(el);
  appendMarkupFoldableOpen(block, depth, tag, attributes);
  markGlueLine(block.lastElementChild, el, "open");
  block.classList.add("markup-el-foldable");

  const foldBody = document.createElement("div");
  foldBody.className = "markup-fold-body";
  const children = document.createElement("div");
  children.className = "markup-children";
  buildBody(children, depth + 1);
  foldBody.appendChild(children);
  appendMarkupCloseTag(foldBody, depth, tag);
  markGlueLine(foldBody.lastElementChild, el, "close");
  block.appendChild(foldBody);
  return block;
}

function buildMarkupList(el, depth, elementIds) {
  return buildMarkupFoldableElement(el, depth, elementIds, (children, childDepth) => {
    const nodes = [...el.childNodes];
    let i = 0;
    while (i < nodes.length) {
      const node = nodes[i];
      if (node.nodeType === Node.ELEMENT_NODE && localName(node) === "ldiv") break;
      if (isTextLikeNode(node) && isWhitespaceOnlyText(node)) {
        i += 1;
        continue;
      }
      if (isTextLikeNode(node)) break;
      if (node.nodeType === Node.ELEMENT_NODE) {
        const tag = localName(node);
        if (HEAD_TAGS.has(tag) || tag === "location") {
          children.appendChild(buildMarkupElement(node, childDepth, elementIds));
          i += 1;
          continue;
        }
      }
      break;
    }
    while (i < nodes.length) {
      const node = nodes[i];
      if (node.nodeType !== Node.ELEMENT_NODE || localName(node) !== "ldiv") {
        appendMarkupNodesFromSlice(children, childDepth, [node], elementIds);
        i += 1;
        continue;
      }
      const ldiv = node;
      children.appendChild(buildMarkupElement(ldiv, childDepth, elementIds));
      i += 1;
      const end = skipUntilListItemBoundary(nodes, i);
      appendMarkupVirtualText(children, childDepth, ldiv, nodes.slice(i, end), elementIds);
      i = end;
    }
  });
}

/** A track in the source view: each cue block (a `<bdiv/>` and its content) is one selectable unit. */
function buildMarkupTrack(el, depth, elementIds) {
  return buildMarkupFoldableElement(el, depth, elementIds, (children, childDepth) => {
    const nodes = [...el.childNodes];
    let i = 0;
    while (i < nodes.length && !isTrackBdiv(nodes[i])) i += 1;
    appendMarkupNodesFromSlice(children, childDepth, nodes.slice(0, i), elementIds);
    while (i < nodes.length) {
      const bdiv = nodes[i];
      let end = i + 1;
      while (end < nodes.length && !isTrackBdiv(nodes[end])) end += 1;
      const block = document.createElement("div");
      block.className = "markup-el markup-el-cue";
      const elementId = elementIds.get(bdiv);
      if (elementId) block.setAttribute("data-element-id", elementId);
      const bdivBlock = buildMarkupElement(bdiv, childDepth, elementIds);
      bdivBlock.removeAttribute?.("data-element-id"); // the cue block carries the id
      block.appendChild(bdivBlock);
      appendMarkupNodesFromSlice(block, childDepth, nodes.slice(i + 1, end), elementIds);
      children.appendChild(block);
      i = end;
    }
  });
}

function isTrackBdiv(node) {
  return node.nodeType === Node.ELEMENT_NODE && localName(node) === "bdiv";
}

function buildMarkupOtslContainer(el, depth, elementIds) {
  return buildMarkupFoldableElement(el, depth, elementIds, (children, childDepth) => {
    const nodes = [...el.childNodes];
    let i = 0;
    while (i < nodes.length) {
      const node = nodes[i];
      if (node.nodeType === Node.ELEMENT_NODE && isCellToken(localName(node))) break;
      if (isTextLikeNode(node) && isWhitespaceOnlyText(node)) {
        i += 1;
        continue;
      }
      if (isTextLikeNode(node)) break;
      if (node.nodeType === Node.ELEMENT_NODE) {
        const tag = localName(node);
        if (HEAD_TAGS.has(tag) || tag === "location" || tag === "h_thread") {
          children.appendChild(buildMarkupElement(node, childDepth, elementIds));
          i += 1;
          continue;
        }
      }
      break;
    }
    while (i < nodes.length) {
      const node = nodes[i];
      if (node.nodeType !== Node.ELEMENT_NODE) {
        appendMarkupNodesFromSlice(children, childDepth, [node], elementIds);
        i += 1;
        continue;
      }
      const tag = localName(node);
      if (tag === "nl") {
        appendMarkupSelfClosingTag(children, childDepth, "nl", []);
        markGlueLine(children.lastElementChild, node, "whole");
        i += 1;
        continue;
      }
      if (!isCellToken(tag)) {
        appendMarkupNodesFromSlice(children, childDepth, [node], elementIds);
        i += 1;
        continue;
      }
      const cell = node;
      children.appendChild(buildMarkupElement(cell, childDepth, elementIds));
      i += 1;
      if (CELL_SPAN_TAGS.has(tag)) continue;
      const end = skipUntilCellBoundary(nodes, i);
      appendMarkupVirtualText(children, childDepth, cell, nodes.slice(i, end), elementIds);
      i = end;
    }
  });
}

function markAlternativeBlock(block, el) {
  const altOption = state?.altOptions?.get(el);
  if (!altOption) return;
  block.classList.add("markup-alt-option");
  block.classList.toggle("markup-alt-active", altOption.active);
  block.dataset.altHost = String(altOption.host);
  block.dataset.altOpt = String(altOption.opt);
  block.title = altOption.active ? "Click to restore the original" : "Click to render this alternative";
}

function buildMarkupElement(el, depth, elementIds) {
  const tag = localName(el);
  // A chosen alternative swaps elements in the parsed document; the source view keeps
  // showing the document as written: the replaced host in place, its replacements hidden.
  if (state?.altReplacements?.has(el)) return document.createDocumentFragment();
  const replaced = state?.altInactive?.get(el);
  if (replaced) {
    const hostEl = childElements(el)[0];
    if (!hostEl) return document.createDocumentFragment();
    const hostBlock = buildMarkupElement(hostEl, depth, elementIds);
    const firstId = elementIds.get(replaced.replacement[0]);
    if (firstId) hostBlock.setAttribute("data-element-id", firstId);
    hostBlock.dataset.altRestore = String(replaced.host);
    hostBlock.title = "Click to restore the original";
    return hostBlock;
  }
  if (tag === "list") return buildMarkupList(el, depth, elementIds);
  if (tag === "track") return buildMarkupTrack(el, depth, elementIds);
  if (OTSL_CONTAINER_TAGS.has(tag)) return buildMarkupOtslContainer(el, depth, elementIds);

  const block = document.createElement("div");
  block.className = "markup-el";
  const elementId = elementIds.get(el);
  if (elementId) block.setAttribute("data-element-id", elementId);
  markAlternativeBlock(block, el);

  const attributes = markupAttributes(el);

  if (!el.childNodes.length) {
    appendMarkupSelfClosingTag(block, depth, tag, attributes);
    markGlueLine(block.lastElementChild, el, "whole");
    return block;
  }

  if (isTextOnlyMarkup(el)) {
    const text = serializeMarkupTextNodes(el.childNodes);
    if (text) {
      appendMarkupInlineElement(block, depth, tag, attributes, text);
      markGlueLine(block.lastElementChild, el, "whole");
      return block;
    }
  }

  appendMarkupFoldableOpen(block, depth, tag, attributes);
  markGlueLine(block.lastElementChild, el, "open");
  block.classList.add("markup-el-foldable");

  const foldBody = document.createElement("div");
  foldBody.className = "markup-fold-body";
  const children = document.createElement("div");
  children.className = "markup-children";
  for (const child of el.childNodes) {
    if (isTextLikeNode(child)) {
      const text = formatMarkupTextNode(child);
      if (text === " " && localName(el) !== "content") {
        appendMarkupLoneSpace(children, block.firstElementChild);
      } else if (text) {
        appendMarkupTextLine(children, depth + 1, text, child);
        markGlueLine(children.lastElementChild, child, "whole");
      }
    } else if (child.nodeType === Node.ELEMENT_NODE) {
      children.appendChild(buildMarkupElement(child, depth + 1, elementIds));
    }
  }
  foldBody.appendChild(children);
  appendMarkupCloseTag(foldBody, depth, tag);
  markGlueLine(foldBody.lastElementChild, el, "close");
  block.appendChild(foldBody);
  return block;
}

/** @returns {Map<string, Element[]>} */
function collectIntraPageThreads(segment) {
  /** @type {Map<string, Element[]>} */
  const byThread = new Map();
  for (const el of segment) {
    if (el.nodeType !== Node.ELEMENT_NODE) continue;
    if (localName(el) === "page_break") continue;
    const threadId = elementThreadId(el);
    if (!threadId) continue;
    if (!byThread.has(threadId)) byThread.set(threadId, []);
    byThread.get(threadId).push(el);
  }
  for (const [threadId, members] of byThread) {
    if (members.length < 2) byThread.delete(threadId);
  }
  return byThread;
}

function findLastTextNode(node) {
  if (isTextLikeNode(node)) return node;
  if (node.nodeType !== Node.ELEMENT_NODE) return null;
  for (let i = node.childNodes.length - 1; i >= 0; i -= 1) {
    const found = findLastTextNode(node.childNodes[i]);
    if (found) return found;
  }
  return null;
}

function trimParentTrailingForFragmentJoin(parent) {
  const lastText = findLastTextNode(parent);
  if (!lastText) return;
  // Preserved <content> text keeps its trailing whitespace across the join.
  if (lastText.parentElement?.closest(".rendered-content")) return;
  const value = (lastText.textContent ?? "").replace(/\s+$/u, "");
  if (!value) {
    lastText.parentNode?.removeChild(lastText);
    trimParentTrailingForFragmentJoin(parent);
    return;
  }
  lastText.textContent = value;
}

/**
 * Joins a thread's text fragments into one paragraph, each in a part of its own: hovering shows a fragment's span,
 * and a click selects that fragment (not the thread's first).
 */
function appendMergedTextFragments(parent, fragments, elementIds) {
  for (let i = 0; i < fragments.length; i += 1) {
    if (i > 0) trimParentTrailingForFragmentJoin(parent);
    parent.appendChild(renderFragmentPart(fragments[i], elementIds, { trimLeading: i > 0 }));
  }
}

function renderFragmentPart(el, elementIds, { trimLeading = false, continuedPage = 0 } = {}) {
  const part = document.createElement("span");
  part.className = `rendered-el rendered-fragment-part${continuedPage ? " rendered-continuation" : ""}`;
  if (continuedPage) part.dataset.continuedPage = String(continuedPage);
  const id = elementIds.get(el);
  if (id) part.setAttribute("data-element-id", id);
  appendRenderedBody(part, el, elementIds, { inline: true, trimLeading });
  return part;
}

/**
 * Renders a thread's fragments as one block. `continuations` are fragments on the following pages that the continuous
 * Flowing Preview joins on (see computeFlowJoins); each keeps its own page's element ids, and marks what it adds
 * with the page it comes from.
 * @param {{ page: number, elements: Element[], elementIds: Map<Element, string> }[]} continuations
 */
function renderMergedIntraPageFragments(fragments, elementIds, continuations = []) {
  const first = fragments[0];
  const tag = localName(first);
  const firstId = elementIds.get(first);
  const threadId = elementThreadId(first);

  let node;
  if (tag === "text") {
    node = document.createElement("p");
    appendMergedTextFragments(node, fragments, elementIds);
    for (const { page, elements, elementIds: ids } of continuations) {
      for (const el of elements) {
        trimParentTrailingForFragmentJoin(node);
        node.appendChild(renderFragmentPart(el, ids, { trimLeading: true, continuedPage: page }));
      }
    }
  } else if (tag === "list") {
    const listClass = first.getAttribute("class") ?? "unordered";
    node = document.createElement(listClass === "ordered" ? "ol" : "ul");
    for (const el of fragments) {
      appendListItemsFromElement(node, el, elementIds);
    }
    for (const { page, elements, elementIds: ids } of continuations) {
      for (const el of elements) {
        const before = node.children.length;
        appendListItemsFromElement(node, el, ids);
        for (const item of [...node.children].slice(before)) item.dataset.continuedPage = String(page);
      }
    }
  } else {
    node = document.createElement("div");
    node.className = "rendered-fragment-merged-body";
    for (const el of fragments) {
      const part = document.createElement("div");
      part.className = "rendered-el rendered-fragment-part";
      const id = elementIds.get(el);
      if (id) part.setAttribute("data-element-id", id);
      appendRenderedBodyBlocks(part, el, elementIds);
      node.appendChild(part);
    }
  }

  const wrap = wrapRendered(first, node, firstId, "rendered-fragment-merged");
  if (threadId) wrap.setAttribute("data-thread-id", threadId);
  return wrap;
}

function buildRenderedView(segment, elementIds, { joins = null, pageNum = 0 } = {}) {
  const intraPageThreads = collectIntraPageThreads(segment);
  const skipElements = new Set();
  /** @type {Map<Element, Element[]>} */
  const mergeGroups = new Map();

  for (const [, members] of intraPageThreads) {
    mergeGroups.set(members[0], members);
    for (let i = 1; i < members.length; i += 1) {
      skipElements.add(members[i]);
    }
  }

  const root = document.createElement("article");
  root.className = "rendered-doc";
  // Surfaces render their blocks deeper down (appendRenderedBodyBlocks): those join as well.
  flowJoins = joins;
  try {
    for (const el of segment) {
      if (el.nodeType !== Node.ELEMENT_NODE) continue;
      if (localName(el) === "page_break") continue;
      if (skipElements.has(el)) continue;
      if (joins?.skip.has(el)) continue; // joined onto an earlier fragment

      const mergeGroup = mergeGroups.get(el);
      const continuations = joins?.into.get(el);
      const rendered = mergeGroup || continuations
        ? renderMergedIntraPageFragments(mergeGroup ?? [el], elementIds, continuations)
        : renderBlockElement(el, elementIds, { inline: false });
      if (rendered) root.appendChild(rendered);
    }
  } finally {
    flowJoins = null;
  }
  root.addEventListener("click", (e) => {
    activatePageBlockOf(e.target, els.renderedPane);
    const elementId = resolveRenderedClickTarget(e.target);
    if (elementId) selectElement(elementId, clickFacet(e.target, ".rendered-el-virtual-text", ".rendered-marker"));
  });
  applyReadingLayerClasses(root);
  applyFlowingLiveProgress(root, segment);
  return root;
}

/**
 * Puts each quadrilateral slot of a Paged page exactly onto its quadrilateral, perspective included: the CSS lays
 * the slot out (its size and an average parallelogram, see .paged-el-slot-quad), and this maps that box's corners
 * onto the quadrilateral's. The mapping is in pixels, so it is worked out again whenever the page changes size.
 */
const quadSlotObserver = new ResizeObserver((entries) => {
  for (const { target } of entries) layoutQuadSlots(target);
});

function layoutQuadSlots(canvas) {
  const cw = canvas.clientWidth;
  const ch = canvas.clientHeight;
  if (!cw || !ch) return;
  for (const slot of canvas.querySelectorAll(".paged-el-slot-quad")) {
    const w = slot.offsetWidth;
    const h = slot.offsetHeight;
    if (!slot.pagedQuad || !w || !h) continue;
    const corners = slot.pagedQuad.map(([fx, fy]) => [fx * cw - slot.offsetLeft, fy * ch - slot.offsetTop]);
    slot.style.transformOrigin = "0 0";
    slot.style.transform = rectToQuadMatrix3d(w, h, corners);
  }
}

/**
 * The homography from the unit square onto the quadrilateral (corners clockwise from the one (0, 0) goes to), after Heckbert:
 * (u, v) goes to ((a·u + b·v + x0) / w, (d·u + e·v + y0) / w) with w = g·u + k·v + 1.
 */
function unitSquareToQuad([[x0, y0], [x1, y1], [x2, y2], [x3, y3]]) {
  const dx3 = x0 - x1 + x2 - x3;
  const dy3 = y0 - y1 + y2 - y3;
  let g = 0;
  let k = 0;
  if (Math.abs(dx3) > 1e-9 || Math.abs(dy3) > 1e-9) {
    const dx1 = x1 - x2;
    const dx2 = x3 - x2;
    const dy1 = y1 - y2;
    const dy2 = y3 - y2;
    const det = dx1 * dy2 - dx2 * dy1;
    g = (dx3 * dy2 - dx2 * dy3) / det;
    k = (dx1 * dy3 - dx3 * dy1) / det;
  }
  return { a: x1 - x0 + g * x1, b: x3 - x0 + k * x3, d: y1 - y0 + g * y1, e: y3 - y0 + k * y3, g, k, x0, y0 };
}

/** The inverse of unitSquareToQuad: a function taking a point of the quadrilateral to its (u, v) in the unit square. */
function quadToUnitSquare(quad) {
  const { a, b, d, e, g, k, x0, y0 } = unitSquareToQuad(quad);
  // The adjugate of [[a, b, x0], [d, e, y0], [g, k, 1]]: the inverse, up to a factor the division cancels.
  const m = [e - y0 * k, x0 * k - b, b * y0 - x0 * e, y0 * g - d, a - x0 * g, x0 * d - a * y0, d * k - e * g, b * g - a * k, a * e - b * d];
  return (x, y) => {
    const w = m[6] * x + m[7] * y + m[8];
    return [(m[0] * x + m[1] * y + m[2]) / w, (m[3] * x + m[4] * y + m[5]) / w];
  };
}

/** The CSS matrix3d() that takes the box (0, 0)–(w, h) onto the quadrilateral: its corners clockwise from (0, 0). */
function rectToQuadMatrix3d(w, h, quad) {
  // The box onto the unit square, then that onto the quadrilateral.
  const { a, b, d, e, g, k, x0, y0 } = unitSquareToQuad(quad);
  const m = [a / w, d / w, 0, g / w, b / h, e / h, 0, k / h, 0, 0, 1, 0, x0, y0, 0, 1];
  return `matrix3d(${m.join(", ")})`;
}


const PAGED_FRAME_RES = 100000;

/**
 * How a Paged page puts its page's locations on its canvas, or null for as they are: the page in its margin, where
 * they reach off it, as the Original's (offPageReach()); the boxes given in the canvas's fractions.
 */
function pagedFrameFor(boxes) {
  const margin = offPageReach(boxes);
  if (!margin) return null;
  const { l, t, r, b: bm } = margin;
  const fw = 1 + l + r;
  const fh = 1 + t + bm;
  const R = PAGED_FRAME_RES;
  const at = ([x, y], b) => [((x / b.resW + l) / fw) * R, ((y / b.resH + t) / fh) * R];
  return {
    margin,
    boxes: boxes.map((b) => {
      const [x0, y0] = at([b.x0, b.y0], b);
      const [x1, y1] = at([b.x1, b.y1], b);
      return { ...b, resW: R, resH: R, x0, y0, x1, y1, quad: b.quad?.map((p) => at(p, b)) };
    }),
  };
}

/** Shapes a Paged page for its page image of `imgW` × `imgH` pixels: the page's, with its margin. */
function setPagedCanvasShape(canvas, imgW, imgH) {
  const f = canvas.pagedFrame;
  let w = imgW;
  let h = imgH;
  if (f) {
    w *= 1 + f.margin.l + f.margin.r;
    h *= 1 + f.margin.t + f.margin.b;
  }
  canvas.style.aspectRatio = `${w} / ${h}`;
  canvas.dataset.aspectW = String(w);
  canvas.dataset.aspectH = String(h);
  canvas.dataset.imgW = String(imgW);
}

/** A page without markup comes out blank: a page of the page's size with nothing on it. */
function buildPagedView(segment, elementIds, boxes, defaultResolution) {
  const frame = pagedFrameFor(boxes);
  if (frame) boxes = frame.boxes;
  const boxById = new Map(boxes.map((b) => [b.elementId, b]));

  const canvas = document.createElement("div");
  canvas.className = "paged-canvas";
  canvas.pagedFrame = frame;
  const resW = defaultResolution?.width || 1;
  const resH = defaultResolution?.height || 1;
  setPagedCanvasShape(canvas, resW, resH);
  delete canvas.dataset.imgW; // not the page image's yet
  if (frame) {
    // The page in its margin.
    const { l, t, r, b } = frame.margin;
    const sheet = document.createElement("div");
    sheet.className = "paged-sheet";
    sheet.style.left = `${(l / (1 + l + r)) * 100}%`;
    sheet.style.top = `${(t / (1 + t + b)) * 100}%`;
    sheet.style.width = `${(1 / (1 + l + r)) * 100}%`;
    sheet.style.height = `${(1 / (1 + t + b)) * 100}%`;
    canvas.classList.add("has-paged-frame");
    canvas.appendChild(sheet);
  }

  const makeSlot = (elementId, box, node) => {
    const slot = document.createElement("div");
    slot.className = "paged-el-slot";
    slot.setAttribute("data-element-id", elementId);
    if (box.quad) {
      // Its centre, top edge and left-to-right side as fractions of the page, each edge the average of the two
      // opposite ones; the CSS works out the slot's turn, slant and size (see .paged-el-slot-quad).
      const [p0, p1, p2, p3] = box.quad.map(([x, y]) => [x / box.resW, y / box.resH]);
      const vars = {
        cx: (p0[0] + p1[0] + p2[0] + p3[0]) / 4,
        cy: (p0[1] + p1[1] + p2[1] + p3[1]) / 4,
        tx: (p1[0] - p0[0] + p2[0] - p3[0]) / 2,
        ty: (p1[1] - p0[1] + p2[1] - p3[1]) / 2,
        sx: (p3[0] - p0[0] + p2[0] - p1[0]) / 2,
        sy: (p3[1] - p0[1] + p2[1] - p1[1]) / 2,
      };
      slot.classList.add("paged-el-slot-quad");
      for (const [k, v] of Object.entries(vars)) slot.style.setProperty(`--q-${k}`, String(v));
      slot.pagedQuad = [p0, p1, p2, p3];
    } else {
      slot.style.left = `${(box.x0 / box.resW) * 100}%`;
      slot.style.top = `${(box.y0 / box.resH) * 100}%`;
      slot.style.width = `${((box.x1 - box.x0) / box.resW) * 100}%`;
      slot.style.height = `${((box.y1 - box.y0) / box.resH) * 100}%`;
    }
    const layer = node?.getAttribute?.("data-doclang-layer");
    // Mirror the layer onto the slot itself (not just the element it wraps) so the
    // show/hide-furniture/background CSS below can hide the whole slot — including its
    // dashed bbox outline — rather than leaving an empty outlined box behind.
    if (layer) slot.setAttribute("data-doclang-layer", layer);
    // Slots stack in DOM order by default, which lets a large `background`-layer
    // picture (e.g. a full-page illustration) paint over body text that merely
    // happens to come earlier in document order. Sink background slots below
    // everything else regardless of order; leave body/furniture stacking as-is.
    slot.style.zIndex = layer === "background" ? "0" : "1";
    slot.appendChild(node);
    if (node?.dataset?.rewrittenLatex) slot.appendChild(makeFormulaRewriteBadge(node.dataset.rewrittenLatex));
    if (node?.cornerChip) slot.appendChild(node.cornerChip);
    canvas.appendChild(slot);
  };

  // Unlike the linear reading view, thread-linked fragments (elements sharing a
  // <thread> id) are NOT merged into one block here — each fragment keeps its own
  // bbox on the page, so it's rendered and positioned independently.
  const placeElement = (el) => {
    if (el.nodeType !== Node.ELEMENT_NODE) return;
    if (localName(el) === "page_break") return;

    // Each list item (<ldiv>) has its own bbox distinct from the list's overall
    // bbox — render every item into its own slot instead of one slot for the
    // whole list, mirroring the earlier caption/fragment bbox-per-element approach.
    if (localName(el) === "list") {
      const ordered = (el.getAttribute("class") ?? "unordered") === "ordered";
      collectListItems(el, elementIds).forEach(({ ldiv, li }, index) => {
        const itemId = elementIds.get(ldiv);
        const itemBox = itemId ? boxById.get(itemId) : null;
        if (!itemId || !itemBox) {
          // Complex item: the <ldiv> carries no bbox and its content (headings, text,
          // …) are sibling blocks with their own locations — slot each one directly.
          const markerEl = childElements(ldiv).find((c) => localName(c) === "marker");
          const before = canvas.children.length;
          for (const block of listItemBlockElements(el, ldiv)) placeElement(block);
          // The marker has no bbox of its own: show it at the start of the item's first slot.
          const firstSlot = canvas.children[before];
          if (markerEl && firstSlot) {
            // Inside the first text block (not before it) so the marker stays on its line.
            const host = firstSlot.querySelector("p, h1, h2, h3, h4, h5, h6") ?? firstSlot.firstChild;
            const marker = renderMarkerElement(markerEl, elementIds, { inline: true });
            marker.classList.add("rendered-list-marker");
            host?.prepend(marker);
          }
          return;
        }
        const singleItemList = document.createElement(ordered ? "ol" : "ul");
        if (ordered) singleItemList.start = index + 1;
        singleItemList.appendChild(li);
        makeSlot(itemId, itemBox, wrapRendered(ldiv, singleItemList, itemId));
      });
      return;
    }

    // A <field_region> and its <field_item> children carry no bbox of their own
    // (only <key>/<value>/<hint> leaves do) — the generic path below would silently
    // drop the whole region, since `boxById.get(elementId)` finds nothing for it.
    // Render each leaf into its own slot instead, same as list items above.
    if (localName(el) === "field_region") {
      for (const item of childElements(el)) {
        if (localName(item) !== "field_item") continue;
        for (const child of childElements(item)) {
          const tag = localName(child);
          const node =
            tag === "key" ? renderFieldKeyElement(child, elementIds, {}) :
            tag === "value" ? renderFieldValueElement(child, elementIds, {}) :
            tag === "hint" ? renderFieldHintElement(child, elementIds, {}) :
            null;
          if (!node) continue;
          const childId = elementIds.get(child);
          const childBox = childId ? boxById.get(childId) : null;
          if (childId && childBox) makeSlot(childId, childBox, node);
        }
      }
      return;
    }

    // A <group> usually has no bbox of its own (only its members do), so the generic path
    // below would drop it along with everything inside. Place each member in its own slot.
    if (localName(el) === "group" && !boxById.has(elementIds.get(el))) {
      for (const child of childElements(el)) placeElement(child);
      return;
    }

    // A <surface> (e.g. a photographed sheet) is where its contents are, each at its own place on the page: they get
    // their slots, and its own location an empty one beneath them.
    if (localName(el) === "surface") {
      const surfaceId = elementIds.get(el);
      const surfaceBox = boxById.get(surfaceId);
      if (surfaceBox) {
        makeSlot(surfaceId, surfaceBox, document.createElement("div"));
        canvas.insertBefore(canvas.lastChild, canvas.firstChild);
      }
      for (const child of childElements(el)) placeElement(child);
      return;
    }

    // A bbox-less wrapper (e.g. a <heading> around a <field_region>, or a <text> made of
    // several located <text>/<picture>/<value> parts) can't be positioned itself: place
    // each located child in its own slot instead of dropping the lot.
    if (!boxById.has(elementIds.get(el))) {
      const parts = childElements(el).filter((c) => RENDER_BLOCK_TAGS.has(localName(c)) || localName(c) === "field_region");
      if (parts.length) {
        parts.forEach(placeElement);
        return;
      }
    }

    const rendered = renderBlockElement(el, elementIds, { inline: false, paged: true });
    if (!rendered) return;

    const elementId = elementIds.get(el);
    const box = boxById.get(elementId);
    if (box) makeSlot(elementId, box, rendered);

    // Captions are rendered by their host (picture/table/group) with `ctx.paged`
    // set, which suppresses that embedding — render them here instead, in their
    // own bbox, since captions have their own independent location in the source.
    const captionEl = readCaptionElement(el);
    if (captionEl) {
      const captionId = elementIds.get(captionEl);
      const captionBox = captionId ? boxById.get(captionId) : null;
      if (captionId && captionBox) {
        makeSlot(captionId, captionBox, renderEmbeddedCaption(captionEl, elementIds, "figcaption"));
      }
    }
  };
  for (const el of segment) placeElement(el);

  // Safety net: every bbox in the source should show up. Anything the structural
  // cases above didn't place (and that isn't already rendered inside another slot,
  // e.g. a table cell) gets its own slot at its own bbox.
  const elById = new Map([...elementIds].map(([el, id]) => [id, el]));
  const isPlaced = (id) => id && canvas.querySelector(`[data-element-id="${CSS.escape(id)}"]`);
  for (const box of boxes) {
    if (isPlaced(box.elementId)) continue;
    const el = elById.get(box.elementId);
    if (!el) continue;
    // A container whose parts were placed individually (e.g. a <list> and its items,
    // both with bboxes) is already shown — rendering it again would duplicate content.
    // Give it an empty slot for its own bbox instead, beneath its parts so they stay clickable.
    if ([...el.getElementsByTagName("*")].some((d) => isPlaced(elementIds.get(d)))) {
      makeSlot(box.elementId, box, document.createElement("div"));
      canvas.insertBefore(canvas.lastChild, canvas.firstChild);
      continue;
    }
    const tag = localName(el);
    let node =
      tag === "key" ? renderFieldKeyElement(el, elementIds, {}) :
      tag === "value" ? renderFieldValueElement(el, elementIds, {}) :
      tag === "hint" ? renderFieldHintElement(el, elementIds, {}) :
      renderBlockElement(el, elementIds, { inline: false, paged: true });
    if (!node) {
      node = document.createElement("span");
      node.className = "rendered-el";
      appendRenderedBody(node, el, elementIds, { inline: true, paged: true });
    }
    makeSlot(box.elementId, box, node);
  }

  // A picture's contents placed on their own: shown or not with the Preview's Picture contents.
  for (const slot of canvas.querySelectorAll(".paged-el-slot[data-element-id]")) {
    if (isPictureContentElement(elById.get(slot.dataset.elementId))) slot.classList.add("paged-picture-content");
  }

  // A page with content but nothing with a place on it (e.g. a model asked for some tasks only, without `<layout>`)
  // would come out blank: its content flows in the page instead, fitted to it as a slot's, and the Preview's header
  // says so (syncPagedFlowNote()). Not for a page still being written while it has but one element: its location
  // may be on its way.
  const elementCount = segment.filter((el) => el.nodeType === Node.ELEMENT_NODE && localName(el) !== "page_break").length;
  if (!canvas.querySelector(".paged-el-slot") && elementCount && !(isLiveWritingSegment(segment) && elementCount < 2)) {
    const flow = buildRenderedView(segment, elementIds);
    flow.classList.add("paged-flow");
    makeSlot("", { x0: 6, y0: 5, x1: 94, y1: 95, resW: 100, resH: 100 }, flow);
    const slot = canvas.lastElementChild;
    slot.removeAttribute("data-element-id");
    slot.classList.add("paged-flow-slot");
    canvas.dataset.flowFallback = "true";
  }

  canvas.addEventListener("click", (e) => {
    activatePageBlockOf(e.target, els.renderedPane);
    // Fall back to the slot itself for boxes with no rendered content (empty text, container bboxes).
    const elementId = resolveRenderedClickTarget(e.target)
      ?? e.target.closest(".paged-el-slot")?.getAttribute("data-element-id");
    if (elementId) selectElement(elementId);
  });
  applyReadingLayerClasses(canvas);
  applyPagedLiveProgress(canvas, segment, elementIds, boxes);

  // Initial fit happens synchronously via fitPagedCanvas(), called by renderPage()
  // right after this canvas is appended to the DOM (and again whenever the canvas
  // is resized or its aspect ratio is corrected once the real page image loads).
  if (canvas.querySelector(".paged-el-slot-quad")) quadSlotObserver.observe(canvas);

  return canvas;
}

/** Fits found by fitSlotContent(), by the box's size and content; the oldest go first past the limit. */
const slotFitCache = new Map();
const SLOT_FIT_CACHE_MAX = 4000;

/**
 * Sizes a paged-view slot's content to use the maximum space its bbox allows, by
 * binary-searching a CSS `zoom` factor (not `transform: scale`) so text re-wraps at
 * each candidate size instead of being scaled after wrapping at a fixed size — this
 * both shrinks content that overflows and grows content that has room to spare, up
 * to whatever the box's width and height allow without overflowing either (including a
 * single word that is wider than the box and so cannot wrap).
 */
function fitSlotContent(slot) {
  const content = slot.firstElementChild;
  if (!content) return;
  // A turned or slanted slot is measured upright: on screen, its box and its text's would be their upright bounds.
  if (slot.classList.contains("paged-el-slot-quad")) {
    const placed = slot.style.transform;
    slot.style.transform = "none";
    try {
      fitSlotContentUpright(slot, content);
    } finally {
      slot.style.transform = placed;
    }
    return;
  }
  fitSlotContentUpright(slot, content);
}

function fitSlotContentUpright(slot, content) {
  const slotRect = slot.getBoundingClientRect();
  const targetW = slotRect.width;
  const targetH = slotRect.height;
  if (!(targetW > 0 && targetH > 0)) return;

  // The same content in a box of the same size fits the same: a page built again (a live document's next version,
  // say) takes its fits from the last time instead of searching each again.
  content.style.zoom = "";
  if (!content.getAttribute("style")) content.removeAttribute("style"); // fitted before or not, the same content
  const key = `${Math.round(targetW * 2)}x${Math.round(targetH * 2)}|${content.outerHTML}`;
  const known = slotFitCache.get(key);
  if (known !== undefined) {
    content.style.zoom = String(known);
    return;
  }

  // A block fills its slot's width however long its text is, so its own box never reveals horizontal overflow
  // (a word wider than the box, e.g. a chart label). The extent of the text itself does, but only what is
  // visible counts: KaTeX's hidden MathML can run past the box next to a formula at the end of a line.
  slot.classList.add("paged-el-slot-fitting");
  const range = document.createRange();
  range.selectNodeContents(content);
  const fitsAt = (zoom) => {
    content.style.zoom = String(zoom);
    const rect = content.getBoundingClientRect();
    const text = range.getBoundingClientRect();
    return (
      rect.height <= targetH + 0.5 &&
      Math.max(rect.width, text.width) <= targetW + 0.5 &&
      text.height <= targetH + 0.5
    );
  };

  let lo = 0.02;
  let hi = content.querySelector(".rendered-picture-unavailable") ? 1 : 8; // an icon stays its size, whatever the room
  for (let i = 0; i < 16; i++) {
    const mid = (lo + hi) / 2;
    if (fitsAt(mid)) lo = mid;
    else hi = mid;
  }
  fitsAt(lo);
  slot.classList.remove("paged-el-slot-fitting");
  if (slotFitCache.size >= SLOT_FIT_CACHE_MAX) slotFitCache.delete(slotFitCache.keys().next().value);
  slotFitCache.set(key, lo);
}

function wrapRendered(el, node, elementId, extraClass) {
  const tag = localName(el);
  const wrap = document.createElement("div");
  wrap.className = `rendered-el rendered-${tag}${extraClass ? ` ${extraClass}` : ""}`;
  if (elementId) wrap.setAttribute("data-element-id", elementId);
  applyElementLayerAttr(el, wrap);
  wrap.appendChild(node);
  return wrap;
}

function renderBlockElement(el, elementIds, ctx) {
  const tag = localName(el);
  const elementId = elementIds.get(el);

  switch (tag) {
    case "text": {
      const linkUri = safeLinkUri(readHrefUri(el));
      if (ctx?.inline) {
        // a <text> nested inside a <text> flows inline; with an <href> head it
        // is a hyperlink (DocLang: <text><href uri="…"/>label</text>).
        const span = document.createElement(linkUri ? "a" : "span");
        if (linkUri) {
          span.href = linkUri;
          span.target = "_blank";
          span.rel = "noopener noreferrer";
          span.className = "rendered-link";
        }
        appendRenderedBody(span, el, elementIds, { inline: true });
        return span;
      }
      const p = document.createElement("p");
      appendRenderedBody(p, el, elementIds, { inline: true });
      if (linkUri) {
        const a = document.createElement("a");
        a.href = linkUri;
        a.target = "_blank";
        a.rel = "noopener noreferrer";
        a.className = "rendered-link";
        a.appendChild(p);
        return wrapRendered(el, a, elementId);
      }
      return wrapRendered(el, p, elementId);
    }
    case "heading": {
      const h = document.createElement(`h${headingLevel(el)}`);
      appendRenderedBody(h, el, elementIds, { inline: true });
      return wrapRendered(el, h, elementId);
    }
    case "field_heading": {
      const h = document.createElement(`h${headingLevel(el)}`);
      h.className = "rendered-field-heading";
      appendRenderedBody(h, el, elementIds, { inline: true });
      return wrapRendered(el, h, elementId);
    }
    case "footnote": {
      const aside = document.createElement("aside");
      appendRenderedBody(aside, el, elementIds, { inline: true });
      return wrapRendered(el, aside, elementId);
    }
    case "page_header": {
      const header = document.createElement("header");
      header.className = "rendered-page-header";
      appendRenderedBody(header, el, elementIds, { inline: true });
      return wrapRendered(el, header, elementId);
    }
    case "page_footer": {
      const footer = document.createElement("footer");
      footer.className = "rendered-page-footer";
      appendRenderedBody(footer, el, elementIds, { inline: true });
      return wrapRendered(el, footer, elementId);
    }
    case "custom":
      return null;
    case "list":
      return renderList(el, elementIds);
    case "table":
    case "index":
    case "tabular":
      return renderOtslContainer(el, elementIds, ctx);
    case "code":
      return renderCode(el, elementIds, ctx);
    case "formula":
      return renderFormula(el, elementIds, ctx);
    case "picture":
      return renderPicture(el, elementIds, ctx);
    case "track":
      return renderTrack(el, elementIds, ctx);
    case "surface": {
      const div = document.createElement("div");
      div.className = "rendered-surface";
      appendRenderedBodyBlocks(div, el, elementIds);
      return wrapRendered(el, div, elementId);
    }
    case "group": {
      const figure = document.createElement("figure");
      figure.className = "rendered-group";
      appendRenderedBodyBlocks(figure, el, elementIds);
      const captionEl = readCaptionElement(el);
      if (captionEl && !ctx?.paged) {
        figure.appendChild(renderEmbeddedCaption(captionEl, elementIds, "figcaption"));
      }
      return wrapRendered(el, figure, elementId);
    }
    case "field_region": {
      const div = document.createElement("div");
      div.className = "rendered-field-region";
      appendRenderedBodyBlocks(div, el, elementIds);
      return wrapRendered(el, div, elementId);
    }
    case "field_item": {
      const div = document.createElement("div");
      div.className = "rendered-field-item";
      appendRenderedBodyBlocks(div, el, elementIds);
      return wrapRendered(el, div, elementId);
    }
    default:
      return renderUnsupported(el, elementIds);
  }
}

function renderUnsupported(el, elementIds) {
  const stub = document.createElement("div");
  stub.className = "rendered-unsupported";
  stub.textContent = `<${localName(el)}> — not yet rendered`;
  return wrapRendered(el, stub, elementIds.get(el));
}

function skipElementHeadNodes(nodes, startIdx) {
  let i = startIdx;
  while (i < nodes.length && isWhitespaceOnlyText(nodes[i])) i += 1;
  while (i < nodes.length) {
    const node = nodes[i];
    if (node.nodeType === Node.ELEMENT_NODE && HEAD_TAGS.has(localName(node))) {
      i += 1;
      while (i < nodes.length && isWhitespaceOnlyText(nodes[i])) i += 1;
      continue;
    }
    break;
  }
  return i;
}

function readCaptionElement(el) {
  return childElements(el).find((c) => localName(c) === "caption") ?? null;
}

function renderEmbeddedCaption(captionEl, elementIds, tagName) {
  const node = document.createElement(tagName);
  node.classList.add("rendered-el", "rendered-caption");
  const elementId = elementIds.get(captionEl);
  if (elementId) node.setAttribute("data-element-id", elementId);
  appendRenderedBody(node, captionEl, elementIds, { inline: true });
  return node;
}

/** Whether raw text in `el`'s body belongs to a text block, where whitespace between inline pieces reads as a space. */
function isTextBlockBody(el) {
  if (!el) return false;
  const tag = localName(el);
  return WS_RAW_TEXT_TAGS.has(tag) || WS_VIRTUAL_TEXT_TAGS.has(tag);
}

function appendRenderedBody(parent, el, elementIds, ctx) {
  // A text block's body is running text: text-like elements nested in it flow inline (e.g. a link in a footnote).
  if (!ctx.inline && WS_RAW_TEXT_TAGS.has(localName(el))) ctx = { ...ctx, inline: true };
  const nodes = [...el.childNodes];
  let i = skipElementHeadNodes(nodes, 0);
  // The element head is read as if removed: the whitespace around it is still there.
  if (ctx.inline && !ctx.trimLeading && isTextBlockBody(el) && nodes.slice(0, i).some(isWhitespaceOnlyText)) {
    parent.appendChild(document.createTextNode(" "));
  }
  while (i < nodes.length) {
    appendRenderedNode(parent, nodes[i], elementIds, ctx);
    i += 1;
  }
}

/** The joins of the Flowing Preview being built (see computeFlowJoins), for the blocks of its surfaces. */
let flowJoins = null;

function appendRenderedBodyBlocks(parent, el, elementIds) {
  const nodes = [...el.childNodes];
  let i = skipElementHeadNodes(nodes, 0);
  while (i < nodes.length) {
    const node = nodes[i];
    if (flowJoins?.skip.has(node)) {
      i += 1;
      continue;
    }
    const continuations = flowJoins?.into.get(node);
    if (continuations) {
      parent.appendChild(renderMergedIntraPageFragments([node], elementIds, continuations));
    } else if (node.nodeType === Node.ELEMENT_NODE && RENDER_BLOCK_TAGS.has(localName(node))) {
      const rendered = renderBlockElement(node, elementIds, { inline: false });
      if (rendered) parent.appendChild(rendered);
    } else {
      appendRenderedNode(parent, node, elementIds, { inline: false });
    }
    i += 1;
  }
}

function renderMarkerElement(el, elementIds, ctx) {
  const marker = document.createElement("span");
  marker.className = "rendered-marker rendered-el";
  const elementId = elementIds.get(el);
  if (elementId) marker.setAttribute("data-element-id", elementId);
  appendRenderedBody(marker, el, elementIds, ctx);
  return marker;
}

function renderCheckboxElement(el, elementIds) {
  const cb = document.createElement("input");
  cb.type = "checkbox";
  cb.disabled = true;
  cb.checked = (el.getAttribute("class") ?? "unselected") === "selected";
  cb.className = "rendered-checkbox";

  const wrap = document.createElement("span");
  wrap.className = "rendered-checkbox-wrap rendered-el";
  const elementId = elementIds.get(el);
  if (elementId) wrap.setAttribute("data-element-id", elementId);
  applyElementLayerAttr(el, wrap);
  wrap.appendChild(cb);
  return wrap;
}

function renderFieldKeyElement(el, elementIds, ctx) {
  const node = document.createElement("span");
  node.className = "rendered-field-key rendered-el";
  const elementId = elementIds.get(el);
  if (elementId) node.setAttribute("data-element-id", elementId);
  applyElementLayerAttr(el, node);
  appendRenderedBody(node, el, elementIds, { ...ctx, inline: true });
  return node;
}

function renderFieldValueElement(el, elementIds, ctx) {
  const valueClass = el.getAttribute("class") ?? "read_only";
  const node = document.createElement("span");
  node.className = `rendered-field-value rendered-field-value-${valueClass} rendered-el`;
  const elementId = elementIds.get(el);
  if (elementId) node.setAttribute("data-element-id", elementId);
  applyElementLayerAttr(el, node);
  appendRenderedBody(node, el, elementIds, { ...ctx, inline: true });
  if (
    valueClass === "fillable"
    && !node.textContent.trim()
    && !node.querySelector(".rendered-checkbox-wrap, img, .rendered-marker")
  ) {
    const slot = document.createElement("span");
    slot.className = "rendered-field-fillable-slot";
    slot.setAttribute("aria-hidden", "true");
    node.appendChild(slot);
  }
  return node;
}

function renderFieldHintElement(el, elementIds, ctx) {
  const node = document.createElement("span");
  node.className = "rendered-field-hint rendered-el";
  const elementId = elementIds.get(el);
  if (elementId) node.setAttribute("data-element-id", elementId);
  applyElementLayerAttr(el, node);
  appendRenderedBody(node, el, elementIds, { ...ctx, inline: true });
  return node;
}

const INLINE_NESTABLE_TAGS = new Set([
  "text", "heading", "field_heading", "footnote", "page_header", "page_footer", "field_region", "field_item",
]);

function appendRenderedNode(parent, node, elementIds, ctx) {
  if (isTextLikeNode(node)) {
    let text = node.textContent;
    if (!text) return;
    if (!text.trim()) {
      // Between inline pieces of a text block it reads as a space; CSS collapses it with its neighbours and at the edges.
      if (!ctx.trimLeading && isTextBlockBody(node.parentElement)) parent.appendChild(document.createTextNode(" "));
      return;
    }
    if (ctx.trimLeading) {
      text = text.replace(/^\s+/u, "");
      ctx.trimLeading = false;
    }
    parent.appendChild(document.createTextNode(text));
    return;
  }
  if (node.nodeType !== Node.ELEMENT_NODE) return;

  const tag = localName(node);
  if (HEAD_TAGS.has(tag)) return;

  if (RENDER_FORMAT_TAGS.has(tag)) {
    parent.appendChild(renderFormatElement(node, elementIds, ctx));
    return;
  }

  if (tag === "code" || tag === "formula") {
    // A formula's source goes to KaTeX, so the space at its edges has to go around it.
    const edges = tag === "formula" && isTextBlockBody(node.parentElement) ? textEdgeSpaces(node) : null;
    if (edges?.start && !ctx.trimLeading) parent.appendChild(document.createTextNode(" "));
    const rendered = renderBlockElement(node, elementIds, { inline: true });
    if (rendered) parent.appendChild(rendered);
    if (edges?.end) parent.appendChild(document.createTextNode(" "));
    return;
  }

  // Text-like elements and field regions nested in running text (a footer, caption, text…)
  // are part of that text: render them inline, like code and formulas.
  if (ctx.inline && INLINE_NESTABLE_TAGS.has(tag)) {
    // A <text> with an <href> head is a hyperlink.
    const linkUri = tag === "text" ? safeLinkUri(readHrefUri(node)) : null;
    const span = document.createElement(linkUri ? "a" : "span");
    span.className = `rendered-el rendered-inline rendered-${tag}${linkUri ? " rendered-link" : ""}`;
    if (linkUri) {
      span.href = linkUri;
      span.target = "_blank";
      span.rel = "noopener noreferrer";
    }
    const elementId = elementIds.get(node);
    if (elementId) span.setAttribute("data-element-id", elementId);
    applyElementLayerAttr(node, span);
    appendRenderedBody(span, node, elementIds, ctx);
    parent.appendChild(span);
    return;
  }

  // A picture nested in running text sits in the line like an inline image.
  if (ctx.inline && tag === "picture") {
    const rendered = renderBlockElement(node, elementIds, ctx);
    if (rendered) {
      rendered.classList.add("rendered-inline-picture");
      parent.appendChild(rendered);
    }
    return;
  }

  if (RENDER_BLOCK_TAGS.has(tag)) {
    const rendered = renderBlockElement(node, elementIds, ctx);
    if (rendered) parent.appendChild(rendered);
    return;
  }

  if (tag === "marker") {
    parent.appendChild(renderMarkerElement(node, elementIds, ctx));
    return;
  }

  if (tag === "checkbox") {
    parent.appendChild(renderCheckboxElement(node, elementIds));
    return;
  }

  if (tag === "key") {
    parent.appendChild(renderFieldKeyElement(node, elementIds, ctx));
    return;
  }

  if (tag === "value") {
    parent.appendChild(renderFieldValueElement(node, elementIds, ctx));
    return;
  }

  if (tag === "hint") {
    parent.appendChild(renderFieldHintElement(node, elementIds, ctx));
    return;
  }

  if (tag === "ldiv") return;
  if (isCellToken(tag) || tag === "src" || tag === "tabular") return;

  appendRenderedBody(parent, node, elementIds, ctx);
}

function renderFormatElement(el, elementIds, ctx) {
  const tag = localName(el);
  if (tag === "content") {
    const span = document.createElement("span");
    span.className = "rendered-content";
    span.textContent = el.textContent ?? "";
    return span;
  }

  let node;
  if (tag === "handwriting") {
    node = document.createElement("span");
    node.className = "rendered-handwriting";
  } else if (tag === "rtl") {
    node = document.createElement("bdi");
    node.setAttribute("dir", "rtl");
  } else {
    node = document.createElement(FORMAT_HTML_TAG[tag] ?? "span");
  }

  appendRenderedBody(node, el, elementIds, ctx);
  return node;
}

function renderCode(el, elementIds, ctx) {
  const labelEl = childElements(el).find((c) => localName(c) === "label");
  const labelValue = labelEl?.getAttribute("value");

  const code = document.createElement("code");
  appendRenderedBody(code, el, elementIds, { inline: ctx.inline });

  if (ctx.inline) {
    code.classList.add("rendered-el");
    const id = elementIds.get(el);
    if (id) code.setAttribute("data-element-id", id);
    return code;
  }

  // The code's language: Paged, a chip at the block's corner, as a picture's (makeSlot adds it outside the box its
  // content is scaled in); Flowing, a tag in a strip above the code, apart from it (and left out when it is copied).
  const language = labelValue && labelValue !== "undefined" ? labelValue : "";
  const pre = document.createElement("pre");
  if (language && !ctx?.paged) {
    const head = pre.appendChild(document.createElement("div"));
    head.className = "rendered-code-head";
    const tag = head.appendChild(document.createElement("span"));
    tag.className = "code-tag";
    tag.textContent = language;
  }
  pre.appendChild(code);
  const wrap = wrapRendered(el, pre, elementIds.get(el));
  if (language && ctx?.paged) {
    const chip = document.createElement("span");
    chip.className = "code-chip";
    chip.textContent = language;
    chip.setAttribute("aria-label", `language: ${language}`);
    wrap.cornerChip = chip;
  }
  return wrap;
}

function formulaSourceText(el) {
  const nodes = [...el.childNodes];
  let text = "";
  for (let i = skipElementHeadNodes(nodes, 0); i < nodes.length; i += 1) {
    text += nodes[i].textContent ?? "";
  }
  return text.trim();
}

/** Whether the element's body starts or ends with whitespace, also around its element head. */
function textEdgeSpaces(el) {
  const nodes = [...el.childNodes];
  const bodyStart = skipElementHeadNodes(nodes, 0);
  const first = nodes[bodyStart];
  const last = nodes[nodes.length - 1];
  return {
    start: nodes.slice(0, bodyStart).some(isWhitespaceOnlyText) || (!!first && isTextLikeNode(first) && /^\s/.test(first.textContent)),
    end: bodyStart < nodes.length && isTextLikeNode(last) && /\s$/.test(last.textContent),
  };
}

// KaTeX has no eqnarray; align is its closest (numbered) equivalent.
function normalizeFormulaSource(source) {
  return source.replace(/\\(begin|end)\{eqnarray(\*?)\}/g, "\\$1{align$2}");
}

const equationNumberCounts = new WeakMap();

/** How many equation numbers KaTeX assigns to one formula (rows of align/equation without \\tag, \\nonumber, or a star). */
function formulaEquationNumberCount(el) {
  let count = equationNumberCounts.get(el);
  if (count === undefined) {
    count = 0;
    if (window.katex?.renderToString) {
      try {
        const html = window.katex.renderToString(normalizeFormulaSource(formulaSourceText(el)), {
          displayMode: true,
          throwOnError: true,
        });
        count = html.split('class="eqn-num"').length - 1;
      } catch {
        // Unrenderable formulas show no number.
      }
    }
    equationNumberCounts.set(el, count);
  }
  return count;
}

/** Equation numbers consumed by the display formulas in a page segment (formulas inside running text are inline). */
function countEquationNumbers(segment) {
  let total = 0;
  for (const top of segment) {
    if (top.nodeType !== Node.ELEMENT_NODE) continue;
    const formulas = localName(top) === "formula" ? [top] : [...top.getElementsByTagName("*")].filter((e) => localName(e) === "formula");
    for (const f of formulas) {
      const parent = localName(f.parentNode);
      if (parent === "text" || parent === "heading") continue;
      total += formulaEquationNumberCount(f);
    }
  }
  return total;
}

/** Renders the formula; returns the LaTeX actually fed to KaTeX when it differs from the source. */
function renderFormulaContent(target, el, displayMode) {
  const original = formulaSourceText(el);
  const source = normalizeFormulaSource(original);
  const rewritten = source !== original ? source : null;
  if (source && window.katex?.render) {
    try {
      window.katex.render(source, target, { displayMode, throwOnError: false });
      return rewritten;
    } catch {
      // Fall through to the raw-source fallback below.
    }
  }
  target.textContent = source;
  target.classList.add("rendered-formula-fallback");
  return rewritten;
}

function renderFormula(el, elementIds, ctx) {
  const span = document.createElement("span");
  span.className = ctx.inline ? "rendered-formula-inline" : "rendered-formula";
  const rewritten = renderFormulaContent(span, el, !ctx.inline);

  if (ctx.inline) {
    span.classList.add("rendered-el");
    const id = elementIds.get(el);
    if (id) span.setAttribute("data-element-id", id);
    return span;
  }

  const captionEl = readCaptionElement(el);
  if (!captionEl || ctx?.paged) return withRewriteBadge(wrapRendered(el, span, elementIds.get(el)), rewritten, ctx);

  const figure = document.createElement("figure");
  figure.className = "rendered-formula-figure";
  figure.appendChild(span);
  figure.appendChild(renderEmbeddedCaption(captionEl, elementIds, "figcaption"));
  return withRewriteBadge(wrapRendered(el, figure, elementIds.get(el)), rewritten, ctx);
}

function makeFormulaRewriteBadge(latex) {
  const badge = document.createElement("span");
  badge.className = "formula-rewrite-badge";
  badge.textContent = "i";
  badge.dataset.latex = latex;
  return badge;
}

/** Flags a wrapper whose LaTeX was rewritten before rendering, with a hover badge showing the result. */
function withRewriteBadge(wrapper, rewritten, ctx) {
  if (!rewritten) return wrapper;
  // Paged slots scale their content to fit, so makeSlot adds the badge outside the scaled box.
  if (ctx?.paged) wrapper.dataset.rewrittenLatex = rewritten;
  else wrapper.appendChild(makeFormulaRewriteBadge(rewritten));
  return wrapper;
}

/** A head child's text, whitespace collapsed; empty without one. */
function headChildText(el, tag) {
  return firstHeadChild(el, tag)?.textContent.replace(/\s+/g, " ").trim() ?? "";
}

/** What a picture says about itself: its label and class (not the defaults), description, summary, custom. */
function pictureDetails(el) {
  const label = firstHeadChild(el, "label")?.getAttribute("value");
  const cls = el.getAttribute("class");
  return {
    label: label && label !== "undefined" ? label : "",
    class: cls && cls !== "undefined" ? cls : "",
    description: headChildText(el, "description"),
    summary: headChildText(el, "summary"),
    custom: headChildText(el, "custom"),
  };
}

/**
 * A chip at a picture's top corner in the Preview: its label and class, and a card with all its details on hover
 * (initPictureDetailsHints()). None for a picture that says nothing about itself.
 */
function pictureDetailsChip(el) {
  const details = pictureDetails(el);
  if (!Object.values(details).some(Boolean)) return null;
  const chip = document.createElement("span");
  chip.className = "picture-chip";
  chip.textContent = [details.label, details.class].filter(Boolean).join(" · ") || "i";
  chip.classList.toggle("picture-chip-info", !details.label && !details.class);
  chip.setAttribute("aria-label", Object.entries(details).filter(([, v]) => v).map(([k, v]) => `${k}: ${v}`).join("; "));
  chip.pictureEl = el;
  return chip;
}

function pictureDetailsHtml(el) {
  const rows = Object.entries(pictureDetails(el))
    .filter(([, value]) => value)
    .map(([key, value]) => `<tr><th scope="row">${escapeHtml(key)}</th><td>${escapeHtml(value)}</td></tr>`)
    .join("");
  return `<table class="head-tooltip picture-details"><tbody>${rows}</tbody></table>`;
}

/** Text longer than this is clamped in the details line, with "more" to see all of it. */
const PICTURE_DETAILS_CLAMP_CHARS = 160;

/**
 * Under a picture in the Flowing preview, what it says about itself, to read: its label and class as tags, then its
 * description, summary and custom text, clamped to two lines when long. None for a picture that says nothing.
 */
function pictureDetailsLine(el) {
  const details = pictureDetails(el);
  if (!Object.values(details).some(Boolean)) return null;
  const line = document.createElement("div");
  line.className = "picture-details-line";
  for (const tag of [details.label, details.class].filter(Boolean)) {
    line.appendChild(document.createElement("span")).className = "picture-tag";
    line.lastChild.textContent = tag;
  }
  const texts = [["", details.description], ["Summary", details.summary], ["Custom", details.custom]].filter(([, t]) => t);
  if (texts.length) {
    const body = line.appendChild(document.createElement("span"));
    body.className = "picture-details-text";
    for (const [name, text] of texts) {
      const part = body.appendChild(document.createElement("span"));
      if (name) part.appendChild(document.createElement("strong")).textContent = `${name}: `;
      part.append(text);
    }
    if (texts.reduce((n, [, t]) => n + t.length, 0) > PICTURE_DETAILS_CLAMP_CHARS) {
      body.classList.add("is-clamped");
      const more = line.appendChild(document.createElement("button"));
      more.type = "button";
      more.className = "picture-details-more";
      more.textContent = "more";
      more.addEventListener("click", (e) => {
        e.stopPropagation(); // not a click on the picture: it selects nothing
        const clamped = body.classList.toggle("is-clamped");
        more.textContent = clamped ? "more" : "less";
      });
    }
  }
  return line;
}

/** The card a chip's click pins, to read (and select, copy) a picture's details; closed by a click elsewhere, Esc, or scrolling. */
let pinnedPictureCard = null;

function closePictureCard() {
  pinnedPictureCard?.card.remove();
  pinnedPictureCard = null;
}

function pinPictureCard(chip) {
  closePictureCard();
  const card = document.createElement("div");
  card.className = "cursor-hint cursor-hint-detail picture-card";
  card.setAttribute("role", "dialog");
  card.setAttribute("aria-label", "Picture details");
  card.innerHTML = pictureDetailsHtml(chip.pictureEl);
  document.body.appendChild(card);
  const r = chip.getBoundingClientRect();
  const c = card.getBoundingClientRect();
  const left = Math.max(8, Math.min(r.right - c.width, window.innerWidth - c.width - 8));
  const top = r.bottom + 4 + c.height <= window.innerHeight - 8 ? r.bottom + 4 : Math.max(8, r.top - 4 - c.height);
  Object.assign(card.style, { left: `${left}px`, top: `${top}px` });
  pinnedPictureCard = { card, el: chip.pictureEl };
}

function initPictureDetailsHints() {
  els.renderedPane?.addEventListener("mousemove", (e) => {
    const chip = e.target.closest?.(".picture-chip");
    if (chip?.pictureEl && pinnedPictureCard?.el !== chip.pictureEl) {
      showCursorHintHtml(pictureDetailsHtml(chip.pictureEl), e.clientX, e.clientY);
    }
  });
  // Capture phase: a click on a chip pins its card, and does not also select the picture under it.
  els.renderedPane?.addEventListener("click", (e) => {
    const chip = e.target.closest?.(".picture-chip");
    if (!chip?.pictureEl) return;
    e.stopPropagation();
    hideCursorHint();
    if (pinnedPictureCard?.el === chip.pictureEl) closePictureCard();
    else pinPictureCard(chip);
  }, true);
  document.addEventListener("mousedown", (e) => {
    if (pinnedPictureCard && !e.target.closest?.(".picture-card, .picture-chip")) closePictureCard();
  }, true);
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && pinnedPictureCard) closePictureCard();
  });
  // It is placed where its chip was: scrolled away, it would be next to something else.
  document.addEventListener("scroll", (e) => {
    if (pinnedPictureCard && !pinnedPictureCard.card.contains(e.target)) closePictureCard();
  }, true);
}

/**
 * A picture without an image shows its description in its box in the Paged Preview, where it has one, instead of
 * nothing but an icon (the Flowing preview has it under the picture already, in its details line).
 */
function showPictureDescriptionInstead(img, el) {
  const text = el ? headChildText(el, "description") : "";
  if (!text || !img.closest(".paged-el-slot") || img.nextElementSibling?.classList.contains("rendered-picture-description")) return;
  const desc = document.createElement("span");
  desc.className = "rendered-picture-description";
  desc.textContent = text;
  img.after(desc);
  const slot = img.closest(".paged-el-slot");
  if (slot) fitSlotContent(slot);
}

function markPictureUnavailable(img) {
  img.classList.add("rendered-picture-unavailable");
  img.alt = "\u00A0";
  img.setAttribute("aria-label", PICTURE_UNAVAILABLE_ALT);
}

/** @type {Map<string, Promise<HTMLImageElement | null>>} */
const pageImageElementCache = new Map();

function loadPageImageElement(url) {
  if (!url) return Promise.resolve(null);
  let promise = pageImageElementCache.get(url);
  if (!promise) {
    promise = new Promise((resolve) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => resolve(null);
      img.src = url;
    });
    pageImageElementCache.set(url, promise);
  }
  return promise;
}

/** The part of the page image (in its pixels) that the upright bounds of `box` cover. */
function pageCropRect(pageImg, box) {
  const scaleX = pageImg.naturalWidth / (box.resW || pageImg.naturalWidth);
  const scaleY = pageImg.naturalHeight / (box.resH || pageImg.naturalHeight);
  const sx = Math.max(0, box.x0 * scaleX);
  const sy = Math.max(0, box.y0 * scaleY);
  return { sx, sy, sw: Math.min(pageImg.naturalWidth, box.x1 * scaleX) - sx, sh: Math.min(pageImg.naturalHeight, box.y1 * scaleY) - sy };
}

/** Crops the upright bounds of `box` (in its own resW\u00D7resH document space) out of the full page image. */
function cropPageRegionToDataUrl(pageImg, box) {
  const { sx, sy, sw, sh } = pageCropRect(pageImg, box);
  if (!(sw > 0) || !(sh > 0)) return null;

  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(sw));
  canvas.height = Math.max(1, Math.round(sh));
  const ctx2d = canvas.getContext("2d");
  ctx2d.drawImage(pageImg, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL("image/png");
}

/**
 * Undoes a quadrilateral's homography: the upright content it holds, each pixel sampled (bilinearly) where the quadrilateral
 * puts it on the page. Its size is the average of opposite edges, exact for a turn or a slant; under perspective the
 * quadrilateral alone does not tell the content's proportions. Where it reaches off the page stays transparent.
 */
function cropPageQuadToDataUrl(pageImg, box) {
  const pw = pageImg.naturalWidth;
  const ph = pageImg.naturalHeight;
  const pts = box.quad.map(([x, y]) => [(x / box.resW) * pw, (y / box.resH) * ph]);
  const dist = (p, q) => Math.hypot(q[0] - p[0], q[1] - p[1]);
  const w = Math.max(1, Math.round((dist(pts[0], pts[1]) + dist(pts[3], pts[2])) / 2));
  const h = Math.max(1, Math.round((dist(pts[0], pts[3]) + dist(pts[1], pts[2])) / 2));

  // Only the part of the page under the quadrilateral is read.
  const sx = Math.max(0, Math.floor(Math.min(...pts.map((p) => p[0]))));
  const sy = Math.max(0, Math.floor(Math.min(...pts.map((p) => p[1]))));
  const sw = Math.min(pw, Math.ceil(Math.max(...pts.map((p) => p[0])))) - sx;
  const sh = Math.min(ph, Math.ceil(Math.max(...pts.map((p) => p[1])))) - sy;
  if (!(sw > 0) || !(sh > 0)) return null;
  const src = document.createElement("canvas");
  src.width = sw;
  src.height = sh;
  const srcCtx = src.getContext("2d", { willReadFrequently: true });
  srcCtx.drawImage(pageImg, sx, sy, sw, sh, 0, 0, sw, sh);
  const from = srcCtx.getImageData(0, 0, sw, sh).data;

  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx2d = canvas.getContext("2d");
  const out = ctx2d.createImageData(w, h);
  const { a, b, d, e, g, k, x0, y0 } = unitSquareToQuad(pts);
  for (let j = 0; j < h; j += 1) {
    const v = (j + 0.5) / h;
    for (let i = 0; i < w; i += 1) {
      const u = (i + 0.5) / w;
      const z = g * u + k * v + 1;
      // Pixel centres sit at half steps: the sample point among them.
      const x = (a * u + b * v + x0) / z - sx - 0.5;
      const y = (d * u + e * v + y0) / z - sy - 0.5;
      if (x < -0.5 || y < -0.5 || x > sw - 0.5 || y > sh - 0.5) continue;
      const xa = Math.min(Math.max(Math.floor(x), 0), sw - 1);
      const ya = Math.min(Math.max(Math.floor(y), 0), sh - 1);
      const xb = Math.min(xa + 1, sw - 1);
      const yb = Math.min(ya + 1, sh - 1);
      const fx = Math.min(Math.max(x - xa, 0), 1);
      const fy = Math.min(Math.max(y - ya, 0), 1);
      const o = (j * w + i) * 4;
      for (let c = 0; c < 4; c += 1) {
        const top = from[(ya * sw + xa) * 4 + c] * (1 - fx) + from[(ya * sw + xb) * 4 + c] * fx;
        const bottom = from[(yb * sw + xa) * 4 + c] * (1 - fx) + from[(yb * sw + xb) * 4 + c] * fx;
        out.data[o + c] = top * (1 - fy) + bottom * fy;
      }
    }
  }
  ctx2d.putImageData(out, 0, 0);
  return canvas.toDataURL("image/png");
}

/**
 * Fallback for a picture with no usable embedded asset: crop its region straight out of
 * its page's scanned image (using the same element bbox the page-view overlay
 * draws), rather than showing the "unavailable" placeholder. Falls back to that
 * placeholder itself when no page image or bbox is available for this element.
 * The page is the picture's own, not necessarily the current one (a continuous view renders every page).
 */
async function applyPictureCropFallback(img, el, elementIds) {
  const host = el && cropPictures && state ? pageHostElement(el) : null;
  const page = host ? state.elementPageByEl.get(host) : null;
  const ctx = page ? pageContextFor(page) : null;
  const elementId = ctx?.elementIds.get(el);
  const box = elementId ? ctx.boxes.find((b) => b.elementId === elementId) : null;
  const pageUrl = box ? state?.pageImages?.get(page) : null;
  const pageImg = pageUrl ? await loadPageImageElement(pageUrl) : null;
  // A quadrilateral's picture comes out upright, as it holds it (the Paged preview's slot turns it back as on the page).
  const dataUrl = pageImg && box ? (box.quad ? cropPageQuadToDataUrl : cropPageRegionToDataUrl)(pageImg, box) : null;

  if (!dataUrl) {
    markPictureUnavailable(img);
    img.src = PICTURE_UNAVAILABLE_SRC;
    showPictureDescriptionInstead(img, el);
    return;
  }

  img.classList.remove("rendered-picture-unavailable");
  img.removeAttribute("aria-label");
  img.alt = el ? headChildText(el, "description") : "";
  img.src = dataUrl;
  img.addEventListener(
    "load",
    () => {
      const slot = img.closest(".paged-el-slot");
      if (slot) fitSlotContent(slot);
    },
    { once: true },
  );
}

function appendPictureFigureImage(figure, uri, captionEl, elementIds, ctx, el) {
  const img = document.createElement("img");
  figure.appendChild(img);

  const resolved = uri ? resolveArchiveUri(uri) : null;
  if (resolved) {
    img.alt = headChildText(el, "description"); // what it shows, for screen readers and copying
    img.src = resolved;
    img.addEventListener("error", () => applyPictureCropFallback(img, el, elementIds), { once: true });
  } else {
    applyPictureCropFallback(img, el, elementIds);
  }

  if (captionEl && !ctx?.paged) {
    figure.appendChild(renderEmbeddedCaption(captionEl, elementIds, "figcaption"));
  }
}

function renderPicture(el, elementIds, ctx) {
  const figure = document.createElement("figure");
  const captionEl = readCaptionElement(el);
  const srcEl = childElements(el).find((c) => localName(c) === "src") ?? null;
  const uri = srcEl?.getAttribute("uri")?.trim() || null;

  appendPictureFigureImage(figure, uri, captionEl, elementIds, ctx, el);

  const nodes = [...el.childNodes];
  let i = skipElementHeadNodes(nodes, 0);
  while (i < nodes.length) {
    const node = nodes[i];
    if (node.nodeType !== Node.ELEMENT_NODE) {
      i += 1;
      continue;
    }
    const tag = localName(node);
    if (tag === "src") {
      i += 1;
      continue;
    }
    if (tag === "tabular") {
      const rendered = renderOtslContainer(node, elementIds, ctx);
      if (rendered) figure.appendChild(rendered);
      i += 1;
      continue;
    }
    break;
  }

  if (!ctx?.paged) {
    const bodyInner = document.createElement("div");
    bodyInner.className = "rendered-picture-contents-body";
    appendPictureBodyContent(bodyInner, nodes, i, elementIds);
    if (bodyInner.textContent.trim()) {
      const details = document.createElement("details");
      details.className = "rendered-picture-contents";
      details.open = showReadingPictureContents;
      const summary = document.createElement("summary");
      summary.textContent = "Picture contents";
      details.appendChild(summary);
      details.appendChild(bodyInner);
      figure.appendChild(details);
    }
  }

  const wrap = wrapRendered(el, figure, elementIds.get(el));
  // Paged: a chip at the picture's corner (makeSlot adds it outside the box its content is scaled in);
  // Flowing, with room to read: a line under the picture, after its caption.
  if (ctx?.paged) {
    wrap.cornerChip = pictureDetailsChip(el);
  } else {
    const line = pictureDetailsLine(el);
    const after = figure.querySelector(":scope > figcaption") ?? figure.querySelector(":scope > img");
    if (line) after.after(line);
  }
  return wrap;
}

function appendPictureBodyContent(container, nodes, startIdx, elementIds) {
  let i = startIdx;
  while (i < nodes.length) {
    const node = nodes[i];
    if (node.nodeType === Node.ELEMENT_NODE && RENDER_BLOCK_TAGS.has(localName(node))) {
      const rendered = renderBlockElement(node, elementIds, { inline: false });
      if (rendered) container.appendChild(rendered);
    } else {
      appendRenderedNode(container, node, elementIds, { inline: false });
    }
    i += 1;
  }
}

/* ------------------------------------------------------------------ *
 * <track> — cue blocks, timed or not: a media transcript, a conversation (DocLang 0.11).
 * Barebones widget: native <video> + a derived chapter index + a
 * collapsible transcript. Cue blocks drive both; whole-track media is
 * resolved by track order (see buildTrackMedia).
 * ------------------------------------------------------------------ */

const TRACK_TS_RANK = { hours: 0, minutes: 1, seconds: 2, msecs: 3 };

/** Split a <track> body into cue blocks delimited by <bdiv/>. */
function parseTrackCues(el) {
  const cues = [];
  let cue = null;
  for (const node of el.childNodes) {
    const isEl = node.nodeType === Node.ELEMENT_NODE;
    if (isEl && localName(node) === "bdiv") {
      cue = {
        bdivEl: node, startEls: [], endEls: [], chapterEl: null, frameEl: null, audioEl: null,
        turns: [], phase: "start", lastRank: -1,
      };
      cues.push(cue);
      continue;
    }
    if (!cue) continue; // element head / whitespace before the first cue block
    if (isWhitespaceOnlyText(node)) continue;
    if (node.nodeType === Node.COMMENT_NODE) continue; // don't let comments break the timestamp runs

    if (isEl && TRACK_TS_TAGS.has(localName(node))) {
      const rank = TRACK_TS_RANK[localName(node)];
      if (cue.phase === "start") {
        // A non-increasing magnitude rank starts the (optional) end-time run.
        if (cue.startEls.length && rank <= cue.lastRank) {
          cue.phase = "end";
          cue.endEls.push(node);
        } else {
          cue.startEls.push(node);
        }
      } else if (cue.phase === "end") {
        cue.endEls.push(node);
      } else {
        cue.turns.push(node);
      }
      cue.lastRank = rank;
      continue;
    }

    // First non-timestamp node closes any timestamp run.
    if (cue.phase === "start" || cue.phase === "end") cue.phase = "body";
    if (isEl) {
      const tag = localName(node);
      if (tag === "chapter") { cue.chapterEl = node; continue; }
      if (tag === "frame") { cue.frameEl = node; continue; }
      if (tag === "audio") { cue.audioEl = node; continue; }
    }
    cue.turns.push(node);
  }
  return cues;
}

/** Sum <hours|minutes|seconds|msecs value=…/> elements to seconds. */
function trackTimestampSeconds(tsEls) {
  if (!tsEls?.length) return null;
  let seconds = 0;
  for (const tsEl of tsEls) {
    const v = Number(tsEl.getAttribute("value"));
    if (!Number.isFinite(v)) continue;
    switch (localName(tsEl)) {
      case "hours": seconds += v * 3600; break;
      case "minutes": seconds += v * 60; break;
      case "seconds": seconds += v; break;
      case "msecs": seconds += v / 1000; break;
      default: break;
    }
  }
  return seconds;
}

function formatTrackTime(seconds) {
  if (!Number.isFinite(seconds)) return "";
  const total = Math.max(0, Math.round(seconds));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const mm = h ? String(m).padStart(2, "0") : String(m);
  return `${h ? `${h}:` : ""}${mm}:${String(s).padStart(2, "0")}`;
}

/** Cues in document order, except that among consecutive cues starting at the same time those with a frame come first. */
function framesFirstAtSameTime(cues) {
  const out = [];
  for (let i = 0; i < cues.length;) {
    let j = i + 1;
    while (j < cues.length && Number.isFinite(cues[i].start) && cues[j].start === cues[i].start) j += 1;
    const run = cues.slice(i, j);
    out.push(...run.filter((c) => c.frameEl), ...run.filter((c) => !c.frameEl));
    i = j;
  }
  return out;
}

/** The `<src>` URI of a track's `<cover>`, `<frame>` or `<audio>`. */
function trackSrcUri(partEl) {
  if (!partEl) return null;
  const src = childElements(partEl).find((c) => localName(c) === "src");
  return src?.getAttribute("uri")?.trim() || null;
}

/* ---- WebVTT: cue blocks -> native <track kind="captions"> overlay ---- */

const VTT_INLINE_TAG = { bold: "b", italic: "i", underline: "u" };

function vttEscape(text) {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function vttTimestamp(seconds) {
  const s = Math.max(0, seconds);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = (s % 60).toFixed(3).padStart(6, "0");
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${ss}`;
}

/** Serialize a transcript node to the WebVTT cue-text tag subset (b/i/u + text). */
function nodeToVttInline(node) {
  if (isTextLikeNode(node)) return vttEscape(node.textContent.replace(/\s+/g, " "));
  if (node.nodeType !== Node.ELEMENT_NODE) return "";
  const inner = [...node.childNodes].map(nodeToVttInline).join("");
  const tag = VTT_INLINE_TAG[localName(node)];
  return tag ? `<${tag}>${inner}</${tag}>` : inner;
}

/**
 * One cue block -> cue payload: a line per <voice> segment, wrapped in `<v Name>`
 * and prefixed with a visible `[Name] ` so the speaker shows in the overlay.
 */
function trackCuePayload(cue) {
  const lines = [];
  let voiceName = "";
  let buf = "";
  const flush = () => {
    const body = buf.replace(/\s+/g, " ").trim();
    if (!body) {
      buf = "";
      return;
    }
    lines.push(
      voiceName
        ? `<v ${vttEscape(voiceName)}>[${vttEscape(voiceName)}] ${body}`
        : body,
    );
    buf = "";
  };
  for (const node of cue.turns) {
    if (node.nodeType === Node.ELEMENT_NODE && localName(node) === "voice") {
      flush();
      voiceName = node.textContent.trim().replace(/\s+/g, " ");
      continue;
    }
    if (isVirtualTextSkippableNode(node)) continue;
    const isBlock = node.nodeType === Node.ELEMENT_NODE && RENDER_BLOCK_TAGS.has(localName(node));
    buf += isBlock ? ` ${nodeToVttInline(node)} ` : nodeToVttInline(node);
  }
  flush();
  return lines.join("\n");
}

/** @returns {string | null} WebVTT document, or null if no timed text. */
function trackCuesToWebVTT(cues) {
  // Untimed cue blocks have no place on the timeline; the others need not be in order (spec, Annex C).
  const timed = cues
    .map((cue) => ({
      start: trackTimestampSeconds(cue.startEls),
      end: trackTimestampSeconds(cue.endEls),
      payload: trackCuePayload(cue),
    }))
    .filter((cue) => Number.isFinite(cue.start))
    .sort((a, b) => a.start - b.start);
  const GAP = 0.001; // keep a hair before the next cue so a seek to a
                     // shared boundary never lights up two cues at once
  const out = ["WEBVTT", ""];
  let any = false;
  timed.forEach((cue, i) => {
    if (!cue.payload) return;
    const next = timed.slice(i + 1).find((c) => c.start > cue.start);
    let end = cue.end;
    if (!Number.isFinite(end) || end <= cue.start) {
      end = next ? next.start : cue.start + 4;
    }
    if (next && end >= next.start - GAP) end = next.start - GAP;
    if (end <= cue.start) end = cue.start + GAP;
    out.push(`${vttTimestamp(cue.start)} --> ${vttTimestamp(end)}`, cue.payload, "");
    any = true;
  });
  return any ? out.join("\n") : null;
}

/** Returns a seek(seconds) fn that waits for metadata and then plays. */
function makeTrackSeeker(video, enabled) {
  return (seconds) => {
    if (!enabled || !Number.isFinite(seconds)) return;
    const doSeek = () => {
      try {
        video.currentTime = seconds;
      } catch {
        /* not seekable yet — ignore */
      }
      const played = video.play?.();
      if (played?.catch) played.catch(() => {});
    };
    if (video.readyState >= 1 /* HAVE_METADATA */) doSeek();
    else video.addEventListener("loadedmetadata", doSeek, { once: true });
  };
}

/** Entries with a start time, in order of it: cue blocks may have none, and need not be in order (spec, Annex C). */
function timedInOrder(entries) {
  return entries.filter((e) => Number.isFinite(e.start)).sort((a, b) => a.start - b.start);
}

/** Highlight the chapter button whose start time contains the playhead. */
function wireActiveChapter(video, entries) {
  entries = timedInOrder(entries);
  if (!entries.length) return;
  let active = -1;
  const update = () => {
    const t = video.currentTime + 0.25;
    let idx = -1;
    for (let i = 0; i < entries.length; i += 1) {
      if (t >= entries[i].start) idx = i;
      else break;
    }
    if (idx === active) return;
    if (active >= 0) {
      entries[active].btn.classList.remove("is-active");
      entries[active].btn.removeAttribute("aria-current");
    }
    if (idx >= 0) {
      entries[idx].btn.classList.add("is-active");
      entries[idx].btn.setAttribute("aria-current", "true");
    }
    active = idx;
  };
  video.addEventListener("timeupdate", update);
  video.addEventListener("seeked", update);
}

/** Mark the frame on screen: the last scene (frame) that starts at or before the playhead. */
function wireActiveScene(media, entries) {
  entries = timedInOrder(entries);
  if (!entries.length) return;
  let active = -1;
  const update = () => {
    const t = media.currentTime + 0.1;
    let idx = -1;
    for (let i = 0; i < entries.length; i += 1) {
      if (entries[i].start <= t) idx = i;
      else break;
    }
    if (idx === active) return;
    if (active >= 0) entries[active].row.classList.remove("is-current-scene");
    if (idx >= 0) entries[idx].row.classList.add("is-current-scene");
    active = idx;
  };
  media.addEventListener("timeupdate", update);
  media.addEventListener("seeked", update);
}

/**
 * Highlight the transcript row whose [start, end) contains the playhead and,
 * unless the viewer is scrolling the transcript by hand, keep it in view inside
 * the transcript's own scroll box (never scrolls the page/reading pane).
 */
function wireActiveTranscriptRow(media, entries, scrollBox) {
  entries = timedInOrder(entries);
  if (!entries.length) return;
  for (let i = 0; i < entries.length; i += 1) {
    const e = entries[i];
    let end = e.end;
    if (!Number.isFinite(end) || end <= e.start) {
      const next = entries.slice(i + 1).find((n) => n.start > e.start);
      end = next ? next.start : e.start + 4;
    }
    e.effEnd = end;
  }

  let active = -1;
  // Pause auto-scroll for a while after the viewer scrolls the box by hand.
  // Only real input gestures count — programmatic scrollTo fires "scroll" too.
  let userScrolledAt = 0;
  const markUserScroll = () => { userScrolledAt = performance.now(); };
  scrollBox.addEventListener("wheel", markUserScroll, { passive: true });
  scrollBox.addEventListener("touchmove", markUserScroll, { passive: true });
  scrollBox.addEventListener("keydown", (e) => {
    if (["ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End", " "].includes(e.key)) {
      markUserScroll();
    }
  });

  const update = () => {
    const t = media.currentTime + 0.1;
    let idx = -1;
    for (let i = 0; i < entries.length; i += 1) {
      if (entries[i].start > t) break;
      if (t < entries[i].effEnd) { idx = i; break; }
    }
    if (idx === active) return;
    if (active >= 0) {
      entries[active].row.classList.remove("is-active");
      entries[active].row.removeAttribute("aria-current");
    }
    active = idx;
    syncMarkupPlayhead(idx < 0 ? null : entries[idx].elementId);
    if (idx < 0) return;
    const row = entries[idx].row;
    row.classList.add("is-active");
    row.setAttribute("aria-current", "true");

    if (performance.now() - userScrolledAt < 4000) return;
    scrollRowIntoView(row, scrollBox);
  };
  media.addEventListener("timeupdate", update);
  media.addEventListener("seeked", update);
}

els.markupPane?.addEventListener("copy", onMarkupCopy);

// A click on the bar of the pane goes to its content, showing where the caret or the selection is.
document.querySelector(".pane-markup-header")?.addEventListener("click", (e) => {
  if (e.target.closest?.("button, input, select, label, a")) return;
  if (markupEditor) return focusEditor();
  els.markupPane?.focus({ preventScroll: true });
  if (selectedElementId) findMarkupElementForSelection(selectedElementId)?.scrollIntoView({ block: "nearest" });
});

let markupUserScrolledAt = 0;
{
  // Same courtesy as the transcript: stop following the playhead briefly after a
  // manual scroll of the source view.
  const mark = () => { markupUserScrolledAt = performance.now(); };
  els.markupPane?.addEventListener("wheel", mark, { passive: true });
  els.markupPane?.addEventListener("touchmove", mark, { passive: true });
  els.markupPane?.addEventListener("keydown", (e) => {
    if (["ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End", " "].includes(e.key)) mark();
  });
}

/** Mirror the playing cue block into the source view (highlight, and follow it unless the viewer is scrolling). */
function syncMarkupPlayhead(elementId) {
  const pane = els.markupPane;
  if (!pane) return;
  pane.querySelectorAll(".markup-el-cue.is-playing").forEach((b) => b.classList.remove("is-playing"));
  if (!elementId) return;
  const block = livePaneRoot(pane).querySelector(`.markup-el-cue[data-element-id="${elementId}"]`);
  if (!block) return;
  block.classList.add("is-playing");
  if (performance.now() - markupUserScrolledAt < 4000) return;
  scrollRowIntoView(block, pane);
}

/** Center a transcript row within its own scroll box; no-op if already visible. */
function scrollRowIntoView(row, box) {
  const boxRect = box.getBoundingClientRect();
  const rowRect = row.getBoundingClientRect();
  if (rowRect.top >= boxRect.top && rowRect.bottom <= boxRect.bottom) return;
  const rowTop = rowRect.top - boxRect.top + box.scrollTop;
  box.scrollTop = Math.max(0, rowTop - (box.clientHeight - rowRect.height) / 2);
}

/** Transcript turns of a cue block: each an optional <voice> and the content up to the next one. */
function splitTrackTurns(nodes) {
  const turns = [];
  let turn = null;
  for (const node of nodes) {
    if (node.nodeType === Node.ELEMENT_NODE && localName(node) === "voice") {
      turn = { voiceEl: node, nodes: [] };
      turns.push(turn);
      continue;
    }
    if (!turn) {
      turn = { voiceEl: null, nodes: [] };
      turns.push(turn);
    }
    turn.nodes.push(node);
  }
  return turns;
}

/**
 * A turn's content is, as in a list item, a virtual <text> (an optional element head and
 * running text) or semantic elements. Running text stays one paragraph with the voice
 * leading it; block content goes below the voice.
 */
function appendTrackTurns(container, cue, elementIds) {
  for (const { voiceEl, nodes } of splitTrackTurns(cue.turns)) {
    const hasContent = sliceHasMarkupContent(nodes.filter((n) => !isVirtualTextSkippableNode(n)));
    if (!voiceEl && !hasContent) continue;
    let voice = null;
    if (voiceEl) {
      voice = document.createElement("b");
      voice.className = "rendered-track-voice";
      appendRenderedBody(voice, voiceEl, elementIds, { inline: true });
    }
    const content = hasContent ? renderVirtualTextInner(nodes, elementIds) : null;
    if (!content || content.localName === "p") {
      const para = content ?? document.createElement("p");
      para.classList.add("rendered-track-turn");
      if (voice) para.prepend(voice, document.createTextNode(" "));
      container.appendChild(para);
      continue;
    }
    const turn = document.createElement("div");
    turn.className = "rendered-track-turn is-block";
    if (voice) turn.appendChild(voice);
    turn.appendChild(content);
    container.appendChild(turn);
  }
}

function renderTrack(el, elementIds) {
  const figure = document.createElement("figure");
  figure.className = "rendered-track-figure";

  const cues = parseTrackCues(el);
  for (const cue of cues) {
    cue.start = trackTimestampSeconds(cue.startEls);
    cue.end = trackTimestampSeconds(cue.endEls);
  }

  const media = state?.trackMedia?.get(el) ?? null;
  const videoUrl = media?.videoUrl ?? null;
  const audioUrl = media?.audioUrl ?? null;
  const mediaUrl = videoUrl || audioUrl;

  // A track may carry both video/ and audio/. Video wins (it already carries
  // its own audio); the standalone audio file is kept as a fallback wired up
  // below in case the video can't be decoded.
  let mediaEl = document.createElement(videoUrl ? "video" : "audio");
  mediaEl.className = videoUrl ? "rendered-track-video" : "rendered-track-audio";
  mediaEl.controls = true;
  mediaEl.preload = "metadata";

  // <track> cover: the track's identity image (podcast art / title card). With
  // video it is a small avatar beside the caption (the video's own frames are
  // its poster, so the cover never gets stretched into the player); without a
  // video (audio-only, or no media at all) it is shown as its own centered
  // figure above the player — and, for audio, clicking it toggles playback.
  const coverEl = childElements(el).find((c) => localName(c) === "cover") ?? null;
  const coverSrc = coverEl ? childElements(coverEl).find((c) => localName(c) === "src") : null;
  const coverUri = coverSrc ? resolveArchiveUri(coverSrc.getAttribute("uri")?.trim() || "") : null;
  if (coverUri && !videoUrl) {
    const coverFig = document.createElement("figure");
    coverFig.className = "rendered-el rendered-track-cover";
    const coverId = elementIds.get(coverEl);
    if (coverId) coverFig.setAttribute("data-element-id", coverId);
    const img = document.createElement("img");
    img.src = coverUri;
    img.alt = "";
    img.loading = "lazy";
    if (audioUrl) {
      coverFig.classList.add("is-playable");
      img.addEventListener("click", () => {
        if (mediaEl.paused) {
          const played = mediaEl.play?.();
          if (played?.catch) played.catch(() => {});
        } else {
          mediaEl.pause();
        }
      });
    }
    coverFig.appendChild(img);
    const coverCaption = coverEl && childElements(coverEl).find((c) => localName(c) === "caption");
    if (coverCaption) {
      coverFig.appendChild(renderEmbeddedCaption(coverCaption, elementIds, "figcaption"));
    }
    figure.appendChild(coverFig);
  }

  if (videoUrl) {
    mediaEl.playsInline = true;
    const posterCue = cues.find((c) => c.frameEl);
    const posterUri = posterCue ? resolveArchiveUri(trackSrcUri(posterCue.frameEl)) : null;
    if (posterUri) mediaEl.poster = posterUri;
    if (media?.vttUrl) {
      const textTrack = document.createElement("track");
      textTrack.kind = "captions";
      textTrack.label = "Transcript";
      textTrack.srclang = el.getAttribute("lang") || "en";
      textTrack.default = true;
      textTrack.src = media.vttUrl;
      mediaEl.appendChild(textTrack);
    }
  }
  if (mediaUrl) mediaEl.src = mediaUrl;
  else mediaEl.hidden = true;
  figure.appendChild(mediaEl);

  // The track <caption> is the track's title, shown right under the player
  // (YouTube-style) — with the cover as an avatar beside it for video.
  const captionEl = readCaptionElement(el);
  if (captionEl || (coverUri && videoUrl)) {
    const info = document.createElement("div");
    info.className = "rendered-track-info";
    if (coverUri && videoUrl) {
      const avatar = document.createElement("img");
      avatar.className = "rendered-el rendered-track-avatar";
      const coverId = elementIds.get(coverEl);
      if (coverId) avatar.setAttribute("data-element-id", coverId);
      avatar.src = coverUri;
      avatar.alt = "";
      avatar.loading = "lazy";
      info.appendChild(avatar);
    }
    if (captionEl) info.appendChild(renderEmbeddedCaption(captionEl, elementIds, "figcaption"));
    figure.appendChild(info);
  }

  let seekTo = makeTrackSeeker(mediaEl, Boolean(mediaUrl));

  // --- transcript scaffold (rows filled in below) ---
  const details = document.createElement("details");
  details.className = "rendered-track-transcript";
  details.open = true;
  const summary = document.createElement("summary");
  summary.textContent = "Transcript";
  details.appendChild(summary);
  const body = document.createElement("div");
  body.className = "rendered-track-transcript-body is-seekable";
  const rowEntries = [];

  /**
   * The one navigation primitive used by every timed control (chapter buttons,
   * transcript timecodes, transcript rows) across all three variants: seek the
   * media if there is any, and always bring the matching transcript row into
   * view with a brief flash so the jump is visible without a playhead.
   * A cue block without a start time has no place to seek to (spec: Timing).
   */
  const revealCue = (cue) => {
    if (mediaUrl && Number.isFinite(cue.start)) seekTo(cue.start);
    const entry = rowEntries.find((e) => e.cue === cue);
    if (!entry) return;
    details.open = true;
    scrollRowIntoView(entry.row, body);
    entry.row.classList.add("is-cue-target");
    clearTimeout(entry.pulseTimer);
    entry.pulseTimer = setTimeout(() => entry.row.classList.remove("is-cue-target"), 1100);
  };

  /*
   * A cue block's own <audio> clip: its recording, timed or not (spec: Tracks). One clip
   * plays at a time, and never together with the track's player.
   */
  const clip = { audio: null, btn: null };
  const stopClip = () => {
    if (!clip.audio) return;
    clip.audio.pause();
    clip.btn.textContent = "▶";
    clip.btn.setAttribute("aria-pressed", "false");
    clip.audio = clip.btn = null;
  };
  const makeClipButton = (uri) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "rendered-track-time-btn rendered-track-clip-btn";
    btn.textContent = "▶";
    btn.title = "Play the recording of this cue block";
    btn.setAttribute("aria-label", btn.title);
    btn.setAttribute("aria-pressed", "false");
    btn.addEventListener("click", () => {
      const wasPlaying = clip.btn === btn;
      stopClip();
      if (wasPlaying) return;
      mediaEl.pause();
      const audio = new Audio(uri);
      clip.audio = audio;
      clip.btn = btn;
      btn.textContent = "■";
      btn.setAttribute("aria-pressed", "true");
      audio.addEventListener("ended", () => { if (clip.audio === audio) stopClip(); });
      audio.play()?.catch(() => { if (clip.audio === audio) stopClip(); });
    });
    return btn;
  };
  mediaEl.addEventListener("play", stopClip);

  const chapterCues = cues.filter((c) => c.chapterEl);
  const chapterEntries = [];
  if (chapterCues.length) {
    const chaptersLabel = document.createElement("p");
    chaptersLabel.className = "rendered-track-chapters-label";
    chaptersLabel.textContent = "Chapters";
    figure.appendChild(chaptersLabel);

    const list = document.createElement("ol");
    list.className = "rendered-track-chapters";
    for (const cue of chapterCues) {
      const li = document.createElement("li");
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "rendered-track-chapter";

      const thumbUri = cue.frameEl ? resolveArchiveUri(trackSrcUri(cue.frameEl)) : null;
      if (thumbUri) {
        const img = document.createElement("img");
        img.className = "rendered-track-thumb";
        img.src = thumbUri;
        img.alt = "";
        img.loading = "lazy";
        btn.appendChild(img);
      }

      if (Number.isFinite(cue.start)) {
        const time = document.createElement("span");
        time.className = "rendered-track-time";
        time.textContent = formatTrackTime(cue.start);
        btn.appendChild(time);
      }

      const name = document.createElement("span");
      name.className = "rendered-track-chapter-name";
      appendRenderedBody(name, cue.chapterEl, elementIds, { inline: true });
      btn.appendChild(name);

      btn.addEventListener("click", () => {
        revealCue(cue);
        const cueId = elementIds.get(cue.bdivEl);
        if (cueId) selectElement(cueId);
      });
      li.appendChild(btn);
      list.appendChild(li);
      chapterEntries.push({ start: cue.start, btn });
    }
    figure.appendChild(list);
    wireActiveChapter(mediaEl, chapterEntries);
  }

  const sceneEntries = [];
  for (const cue of framesFirstAtSameTime(cues)) {
    const row = document.createElement("div");
    row.className = "rendered-el rendered-track-cue";
    const cueId = elementIds.get(cue.bdivEl);
    if (cueId) row.setAttribute("data-element-id", cueId);
    row.trackSeek = () => revealCue(cue);
    // Click anywhere on the row navigates — but leave text selection and any
    // nested control (the timecode button) to do their own thing.
    row.addEventListener("click", (e) => {
      if (e.target.closest("button, a")) return;
      if (!window.getSelection()?.isCollapsed) return;
      revealCue(cue);
    });

    if (Number.isFinite(cue.start)) {
      const time = document.createElement("button");
      time.type = "button";
      time.className = "rendered-track-time rendered-track-time-btn";
      time.textContent = formatTrackTime(cue.start);
      time.addEventListener("click", () => revealCue(cue));
      row.appendChild(time);
    }
    const clipUri = cue.audioEl ? resolveArchiveUri(trackSrcUri(cue.audioEl)) : null;
    if (clipUri) row.appendChild(makeClipButton(clipUri));

    const turns = document.createElement("div");
    turns.className = "rendered-track-turns";
    // Storyboard: a cue's frame opens a scene, the text up to the next frame is what is said over it.
    const frameUri = cue.frameEl ? resolveArchiveUri(trackSrcUri(cue.frameEl)) : null;
    if (frameUri) {
      row.classList.add("has-frame");
      const img = document.createElement("img");
      img.className = "rendered-track-frame";
      img.src = frameUri;
      img.alt = Number.isFinite(cue.start) ? `Frame at ${formatTrackTime(cue.start)}` : "Frame";
      img.loading = "lazy";
      turns.appendChild(img);
      sceneEntries.push({ start: cue.start, row });
    }
    if (cue.chapterEl) {
      const ch = document.createElement("p");
      ch.className = "rendered-track-cue-chapter";
      appendRenderedBody(ch, cue.chapterEl, elementIds, { inline: true });
      turns.appendChild(ch);
    }
    appendTrackTurns(turns, cue, elementIds);
    if (frameUri && !cue.chapterEl && !turns.querySelector(".rendered-track-turn")) row.classList.add("is-frame-only");
    row.appendChild(turns);

    body.appendChild(row);
    rowEntries.push({ cue, start: cue.start, end: cue.end, row, elementId: elementIds.get(cue.bdivEl) });
  }
  details.appendChild(body);
  figure.appendChild(details);
  if (sceneEntries.length) {
    // Frames show by default (storyboard); the toggle folds the transcript back to text only.
    body.classList.add("is-storyboard");
    const toggle = document.createElement("button");
    toggle.type = "button";
    toggle.className = "rendered-track-frames-toggle";
    toggle.textContent = "Frames";
    toggle.title = "Show the frames along the transcript";
    toggle.setAttribute("aria-pressed", "true");
    toggle.addEventListener("click", (e) => {
      e.preventDefault(); // inside <summary>: don't fold the transcript
      e.stopPropagation(); // nor select the track
      const on = body.classList.toggle("is-storyboard");
      toggle.setAttribute("aria-pressed", String(on));
    });
    summary.appendChild(toggle);
  }
  if (mediaUrl) {
    wireActiveTranscriptRow(mediaEl, rowEntries, body);
    wireActiveScene(mediaEl, sceneEntries);
  }

  // Fall back to the standalone audio file if the video element errors out.
  if (videoUrl && audioUrl) {
    mediaEl.addEventListener("error", () => {
      const fallback = document.createElement("audio");
      fallback.className = "rendered-track-audio";
      fallback.controls = true;
      fallback.preload = "metadata";
      fallback.src = audioUrl;
      mediaEl.replaceWith(fallback);
      mediaEl = fallback;
      fallback.addEventListener("play", stopClip);
      seekTo = makeTrackSeeker(fallback, true);
      wireActiveChapter(fallback, chapterEntries);
      wireActiveTranscriptRow(fallback, rowEntries, body);
      wireActiveScene(fallback, sceneEntries);
    }, { once: true });
  }

  return wrapRendered(el, figure, elementIds.get(el));
}

function renderVirtualTextBlock(hostEl, contentNodes, elementIds) {
  const wrap = document.createElement("div");
  wrap.className = "rendered-el rendered-text rendered-el-virtual-text";
  const elementId = elementIds.get(hostEl);
  if (elementId) wrap.setAttribute("data-element-id", elementId);
  applyElementLayerAttr(hostEl, wrap);
  wrap.appendChild(renderVirtualTextInner(contentNodes, elementIds));
  return wrap;
}

/** Content of a virtual <text>, or semantic elements: a <p> if it all runs inline, else a <div> of blocks. */
function renderVirtualTextInner(contentNodes, elementIds) {
  // Anything inlinable among running text stays inline, as in an explicit <text>.
  const hasRunningText = contentNodes.some((n) => isTextLikeNode(n) && !isWhitespaceOnlyText(n));
  const isBlock = (n) =>
    n.nodeType === Node.ELEMENT_NODE &&
    RENDER_BLOCK_TAGS.has(localName(n)) &&
    !(hasRunningText && (["code", "formula", "picture"].includes(localName(n)) || INLINE_NESTABLE_TAGS.has(localName(n))));
  const hasBlock = contentNodes.some(isBlock);
  const inner = document.createElement(hasBlock ? "div" : "p");
  for (const node of contentNodes) {
    if (isBlock(node)) {
      const rendered = renderBlockElement(node, elementIds, { inline: false });
      if (rendered) inner.appendChild(rendered);
    } else {
      appendRenderedNode(inner, node, elementIds, { inline: true });
    }
  }
  return inner;
}

/** @returns {{ ldiv: Element, li: HTMLLIElement }[]} */
function collectListItems(el, elementIds) {
  const nodes = [...el.childNodes];
  let i = skipContainerLevelHead(nodes, 0);
  /** @type {{ ldiv: Element, li: HTMLLIElement }[]} */
  const items = [];

  while (i < nodes.length) {
    const node = nodes[i];
    if (node.nodeType !== Node.ELEMENT_NODE || localName(node) !== "ldiv") {
      i += 1;
      continue;
    }

    const ldiv = node;
    i += 1;
    const li = document.createElement("li");

    for (const child of childElements(ldiv)) {
      const childTag = localName(child);
      if (childTag === "marker") {
        // An explicit marker replaces the browser's own list numbering/bullet.
        li.classList.add("has-marker");
        li.style.listStyle = "none";
        const marker = renderMarkerElement(child, elementIds, { inline: true });
        marker.classList.add("rendered-list-marker");
        li.appendChild(marker);
      } else if (childTag === "checkbox") {
        li.appendChild(renderCheckboxElement(child, elementIds));
      }
    }

    const contentStart = i;
    const head = parseElementHeadAt(nodes, i);
    if (head) i = head.nextIndex;

    while (i < nodes.length) {
      const contentNode = nodes[i];
      if (contentNode.nodeType === Node.ELEMENT_NODE && localName(contentNode) === "ldiv") break;
      i += 1;
    }

    const contentNodes = nodes.slice(contentStart, i);
    // With a marker the <li> is a flex row: keep the content in one block body so its
    // components (text, formula, …) stack instead of becoming side-by-side flex items.
    let host = li;
    if (li.classList.contains("has-marker")) {
      host = document.createElement("div");
      host.className = "rendered-li-body";
      li.appendChild(host);
    }
    appendRenderedSliceContent(host, ldiv, contentNodes, elementIds);

    items.push({ ldiv, li });
  }

  return items;
}

/** Block elements following `ldiv` in `list`, up to the next `ldiv`. */
function listItemBlockElements(list, ldiv) {
  const blocks = [];
  for (let n = ldiv.nextSibling; n && n.parentNode === list; n = n.nextSibling) {
    if (n.nodeType !== Node.ELEMENT_NODE) continue;
    const tag = localName(n);
    if (tag === "ldiv") break;
    if (RENDER_BLOCK_TAGS.has(tag)) blocks.push(n);
  }
  return blocks;
}

function appendListItemsFromElement(list, el, elementIds) {
  for (const { li } of collectListItems(el, elementIds)) {
    list.appendChild(li);
  }
}

function renderList(el, elementIds) {
  const listClass = el.getAttribute("class") ?? "unordered";
  const list = document.createElement(listClass === "ordered" ? "ol" : "ul");
  appendListItemsFromElement(list, el, elementIds);
  return wrapRendered(el, list, elementIds.get(el));
}

function isHeaderCellKind(kind) {
  return kind === "ched" || kind === "rhed" || kind === "corn" || kind === "srow";
}

function skipOtslContainerHead(nodes, startIdx) {
  let i = startIdx;
  while (i < nodes.length) {
    const node = nodes[i];
    if (node.nodeType !== Node.ELEMENT_NODE) {
      i += 1;
      continue;
    }
    const tag = localName(node);
    if (isCellToken(tag)) break;
    if (HEAD_TAGS.has(tag) || tag === "h_thread" || tag === "location") {
      i += 1;
      continue;
    }
    break;
  }
  return i;
}

/** @returns {{ kind: string, token: Element, contentNodes: Node[] }[][]} */
function parseOtslRows(container) {
  const nodes = [...container.childNodes];
  let i = skipOtslContainerHead(nodes, 0);
  /** @type {{ kind: string, token: Element, contentNodes: Node[] }[][]} */
  const rows = [];
  /** @type {{ kind: string, token: Element, contentNodes: Node[] }[]} */
  let currentRow = [];

  while (i < nodes.length) {
    const node = nodes[i];
    if (node.nodeType !== Node.ELEMENT_NODE) {
      i += 1;
      continue;
    }
    const tag = localName(node);
    if (tag === "nl") {
      rows.push(currentRow);
      currentRow = [];
      i += 1;
      continue;
    }
    if (!isCellToken(tag)) {
      i += 1;
      continue;
    }

    if (CELL_SPAN_TAGS.has(tag)) {
      currentRow.push({ kind: tag, token: node, contentNodes: [] });
      i += 1;
      continue;
    }

    i += 1;
    const head = parseElementHeadAt(nodes, i);
    if (head) i = head.nextIndex;
    const contentStart = i;
    i = skipUntilCellBoundary(nodes, i);
    currentRow.push({ kind: tag, token: node, contentNodes: nodes.slice(contentStart, i) });
  }

  if (currentRow.length) rows.push(currentRow);
  return rows;
}

/**
 * The cell that actually occupies (row, col): the cell itself, or — for a covered
 * lcel/ucel/xcel position — the origin cell that spans over it.
 */
function otslOwnerAt(grid, row, col) {
  const cell = grid[row]?.[col];
  if (!cell) return null;
  return cell.covered ? cell.owner : { cell, row, col };
}

/** @returns {{ kind: string, token: Element, contentNodes: Node[], colspan: number, rowspan: number, covered?: boolean, owner?: object }[][]} */
function buildOtslGrid(rows) {
  const grid = [];

  for (let rowIdx = 0; rowIdx < rows.length; rowIdx += 1) {
    if (!grid[rowIdx]) grid[rowIdx] = [];
    let col = 0;

    for (const parsed of rows[rowIdx]) {
      const kind = parsed.kind;
      if (kind === "lcel" || kind === "ucel" || kind === "xcel") {
        // A span token continues whichever cell covers its left (lcel) or upper (ucel)
        // neighbour; xcel continues both. Following the neighbour's *owner* (not just
        // the nearest uncovered cell) keeps a span from leaking into unrelated cells
        // above when a merged cell is itself covered by a rowspan/colspan.
        const owner = kind === "ucel"
          ? otslOwnerAt(grid, rowIdx - 1, col)
          : otslOwnerAt(grid, rowIdx, col - 1) ?? otslOwnerAt(grid, rowIdx - 1, col);
        if (owner) {
          owner.cell.colspan = Math.max(owner.cell.colspan, col - owner.col + 1);
          owner.cell.rowspan = Math.max(owner.cell.rowspan, rowIdx - owner.row + 1);
        }
        grid[rowIdx][col] = { kind, token: parsed.token, contentNodes: [], colspan: 0, rowspan: 0, covered: true, owner };
        col += 1;
        continue;
      }

      grid[rowIdx][col] = {
        kind,
        token: parsed.token,
        contentNodes: parsed.contentNodes,
        colspan: 1,
        rowspan: 1,
        covered: false,
      };
      col += 1;
    }
  }

  return grid;
}

function appendTableCellContent(container, nodes, elementIds, cellToken) {
  appendRenderedSliceContent(container, cellToken, nodes, elementIds);
}

function renderOtslContainer(el, elementIds, ctx) {
  const table = document.createElement("table");
  table.className = "rendered-table";

  const captionEl = readCaptionElement(el);
  if (captionEl && !ctx?.paged) {
    table.appendChild(renderEmbeddedCaption(captionEl, elementIds, "caption"));
  }

  const grid = buildOtslGrid(parseOtslRows(el));
  const tbody = document.createElement("tbody");

  for (const row of grid) {
    const tr = document.createElement("tr");
    for (const cell of row) {
      if (!cell || cell.covered) continue;
      const cellTag = isHeaderCellKind(cell.kind) ? "th" : "td";
      const td = document.createElement(cellTag);
      if (cell.colspan > 1) td.colSpan = cell.colspan;
      if (cell.rowspan > 1) td.rowSpan = cell.rowspan;
      appendTableCellContent(td, cell.contentNodes, elementIds, cell.token);
      tr.appendChild(td);
    }
    // Keep fully covered rows: rowspans above still count them.
    tbody.appendChild(tr);
  }

  if (tbody.childNodes.length) table.appendChild(tbody);
  return wrapRendered(el, table, elementIds.get(el));
}

function serializeSegment(segment) {
  return segment.map((el) => serializeElement(el, 0)).join("\n");
}

function serializeElement(el, depth) {
  const pad = "  ".repeat(depth);
  const tag = localName(el);
  const attrs = [...el.attributes]
    .filter((a) => a.name !== "xmlns" || a.value !== DOCLANG_NS)
    .map((a) => `${a.name}="${a.value}"`)
    .join(" ");
  const attrStr = attrs ? ` ${attrs}` : "";

  if (!el.childNodes.length) return `${pad}<${tag}${attrStr}/>`;

  const meaningfulText = [...el.childNodes].filter((n) => isTextLikeNode(n) && !isWhitespaceOnlyText(n));
  const textOnly = meaningfulText.length > 0 && meaningfulText.every(isTextLikeNode) && !childElements(el).length;
  if (textOnly) {
    const text = serializeMarkupTextNodes(el.childNodes);
    if (text) {
      return `${pad}<${tag}${attrStr}>${text}</${tag}>`;
    }
  }

  const parts = [`${pad}<${tag}${attrStr}>`];
  for (const child of el.childNodes) {
    if (isTextLikeNode(child)) {
      const text = formatMarkupTextNode(child);
      if (text) parts.push("  ".repeat(depth + 1) + text);
    } else if (child.nodeType === Node.ELEMENT_NODE) {
      parts.push(serializeElement(child, depth + 1));
    }
  }
  parts.push(`${pad}</${tag}>`);
  return parts.join("\n");
}

function childElements(el) {
  return [...el.children];
}

function localName(el) {
  return el.localName || el.tagName.replace(/^.*:/, "");
}

function normalizeArchivePath(path) {
  return path.replace(/\\/g, "/").replace(/^\.\//, "");
}

function archiveRelativeAssetPath(path) {
  const norm = normalizeArchivePath(path);
  const idx = norm.indexOf("assets/");
  return idx === -1 ? null : norm.slice(idx);
}

function mimeFromAssetPath(path) {
  const ext = path.split(".").pop()?.toLowerCase() ?? "";
  switch (ext) {
    case "png":
      return "image/png";
    case "jpg":
    case "jpeg":
      return "image/jpeg";
    case "webp":
      return "image/webp";
    case "gif":
      return "image/gif";
    case "svg":
      return "image/svg+xml";
    case "mp4":
    case "m4v":
      return "video/mp4";
    case "webm":
      return "video/webm";
    case "mkv":
      return "video/x-matroska";
    case "mov":
      return "video/quicktime";
    case "ogv":
      return "video/ogg";
    case "mp3":
      return "audio/mpeg";
    case "m4a":
      return "audio/mp4";
    case "ogg":
    case "opus":
      return "audio/ogg";
    case "wav":
      return "audio/wav";
    default:
      return "application/octet-stream";
  }
}

/**
 * Resolve a picture @uri to a safe img src.
 * Only archive asset blob URLs and small raster data: URIs are allowed.
 * Remote, protocol-relative, blob:, and unresolved relative URIs are rejected.
 * @returns {string | null}
 */
function resolveArchiveUri(uri) {
  if (!uri) return null;
  const trimmed = uri.trim();
  if (!trimmed) return null;

  if (SAFE_DATA_IMAGE_RE.test(trimmed)) {
    return trimmed.length <= MAX_DATA_IMAGE_URI_LENGTH ? trimmed : null;
  }

  // Reject any other scheme (http, https, blob, javascript, …) and protocol-relative URLs.
  if (/^[a-z][a-z0-9+.-]*:/i.test(trimmed) || trimmed.startsWith("//")) return null;

  const assets = state?.assetUrls;
  if (!assets) return null;
  const part = archivePartOfReference(trimmed);
  // An invalid reference is tolerated: as written, it may still name a part (e.g. a space left unencoded).
  return (part && assets.get(part)) ?? assets.get(normalizeArchivePath(trimmed)) ?? null;
}

/**
 * The archive part a relative IRI reference names (DocLang 0.12): resolved from the archive root, without its query
 * and fragment, its dot segments removed and its percent-encoding decoded (`my%20chart.png` → `my chart.png`).
 * Null for one that would leave the archive, or that cannot be decoded.
 */
function archivePartOfReference(ref) {
  const path = normalizeArchivePath(ref.replace(/[?#].*$/s, "")).replace(/^\/+/, "");
  const segments = [];
  for (const seg of path.split("/")) {
    if (seg === "" || seg === ".") continue;
    if (seg === "..") {
      if (!segments.length) return null;
      segments.pop();
      continue;
    }
    try {
      segments.push(decodeURIComponent(seg));
    } catch {
      return null;
    }
  }
  // A decoded segment that is itself a path (an encoded `/` or `..`) names no part.
  if (segments.some((seg) => seg.includes("/") || seg === "..")) return null;
  return segments.length ? segments.join("/") : null;
}

function revokeDocumentState(docState) {
  if (!docState) return;
  for (const url of docState.sharedPageUrls ? [] : docState.pageImages.values()) {
    pageImageElementCache.delete(url);
    if (url.startsWith("blob:")) URL.revokeObjectURL(url);
  }
  for (const url of docState.assetUrls.values()) {
    if (url.startsWith("blob:")) URL.revokeObjectURL(url);
  }
  for (const m of docState.trackMedia?.values() ?? []) {
    if (m.vttUrl?.startsWith("blob:")) URL.revokeObjectURL(m.vttUrl);
  }
}

function revokeArchiveUrls() {
  revokeDocumentState(state);
}

async function extractArchiveFromZipBuffer(buffer) {
  const entries = await unzip(buffer);
  const markupEntry = findArchiveEntry(entries, "document.xml");
  if (!markupEntry) {
    throw new Error("Archive must contain document.xml");
  }
  const markupXml = new TextDecoder().decode(markupEntry.data);
  const pageImages = new Map();
  const assetUrls = new Map();
  for (const e of entries) {
    const m = e.name.match(/^pages\/(\d+)\.(png|jpe?g|webp)$/i);
    if (m) {
      const ext = m[2].toLowerCase().replace("jpeg", "jpg");
      const mime = ext === "png" ? "image/png" : ext === "webp" ? "image/webp" : "image/jpeg";
      pageImages.set(Number(m[1]), URL.createObjectURL(new Blob([e.data], { type: mime })));
      continue;
    }
    if (
      !e.name.endsWith("/")
      && (e.name.startsWith("assets/") || /^(?:audio|video)\/[^/]+$/i.test(e.name))
    ) {
      assetUrls.set(
        e.name,
        URL.createObjectURL(new Blob([e.data], { type: mimeFromAssetPath(e.name) })),
      );
    }
  }
  return { markupXml, pageImages, assetUrls };
}

async function unzip(buffer, { shouldExtract } = {}) {
  if (typeof DecompressionStream === "undefined") {
    throw new Error("ZIP decompression requires a browser with DecompressionStream support");
  }

  const bytes = new Uint8Array(buffer);
  const view = new DataView(buffer);
  const eocdOffset = findEndOfCentralDirectory(bytes);
  const entryCount = view.getUint16(eocdOffset + 10, true);
  const centralDirOffset = view.getUint32(eocdOffset + 16, true);

  if (entryCount > ZIP_MAX_ENTRIES) {
    throw new Error("ZIP archive has too many entries");
  }
  if (centralDirOffset >= bytes.length) {
    throw new Error("Invalid ZIP central directory offset");
  }

  /** @type {{ name: string, data: Uint8Array }[]} */
  const entries = [];
  let offset = centralDirOffset;
  let totalUncompressed = 0;

  for (let i = 0; i < entryCount; i += 1) {
    if (offset + 46 > bytes.length || view.getUint32(offset, true) !== 0x02014b50) {
      throw new Error("Invalid ZIP central directory");
    }

    const compression = view.getUint16(offset + 10, true);
    const compressedSize = view.getUint32(offset + 20, true);
    const uncompressedSize = view.getUint32(offset + 24, true);
    const nameLength = view.getUint16(offset + 28, true);
    const extraLength = view.getUint16(offset + 30, true);
    const commentLength = view.getUint16(offset + 32, true);
    const localHeaderOffset = view.getUint32(offset + 42, true);
    const nameEnd = offset + 46 + nameLength;
    if (nameEnd > bytes.length) {
      throw new Error("Invalid ZIP entry name");
    }
    const rawName = new TextDecoder().decode(bytes.subarray(offset + 46, nameEnd));
    const name = normalizeZipEntryName(rawName);

    offset = nameEnd + extraLength + commentLength;
    if (offset > bytes.length) {
      throw new Error("Invalid ZIP central directory");
    }

    if (!name || name.endsWith("/") || isIgnoredArchiveEntry(name)) continue;
    if (shouldExtract && !shouldExtract(name)) continue;

    if (compressedSize > ZIP_MAX_ENTRY_COMPRESSED_BYTES || uncompressedSize > ZIP_MAX_ENTRY_UNCOMPRESSED_BYTES) {
      throw new Error(`ZIP entry exceeds size limit: ${name}`);
    }
    if (
      compressedSize > 0 &&
      uncompressedSize > 0 &&
      uncompressedSize / compressedSize > ZIP_MAX_COMPRESSION_RATIO
    ) {
      throw new Error(`ZIP entry compression ratio exceeds limit: ${name}`);
    }
    if (totalUncompressed + uncompressedSize > ZIP_MAX_TOTAL_UNCOMPRESSED_BYTES) {
      throw new Error("ZIP archive exceeds total uncompressed size limit");
    }

    if (localHeaderOffset + 30 > bytes.length || view.getUint32(localHeaderOffset, true) !== 0x04034b50) {
      throw new Error(`Invalid ZIP local header: ${name}`);
    }
    const localNameLength = view.getUint16(localHeaderOffset + 26, true);
    const localExtraLength = view.getUint16(localHeaderOffset + 28, true);
    const dataOffset = localHeaderOffset + 30 + localNameLength + localExtraLength;
    if (dataOffset + compressedSize > bytes.length) {
      throw new Error(`ZIP entry data out of bounds: ${name}`);
    }
    const compressed = bytes.subarray(dataOffset, dataOffset + compressedSize);
    const data = await decompressZipEntry(compressed, compression, uncompressedSize);
    totalUncompressed += data.length;
    if (totalUncompressed > ZIP_MAX_TOTAL_UNCOMPRESSED_BYTES) {
      throw new Error("ZIP archive exceeds total uncompressed size limit");
    }
    entries.push({ name, data });
  }

  return entries;
}

function findEndOfCentralDirectory(bytes) {
  for (let i = bytes.length - 22; i >= 0; i -= 1) {
    if (
      bytes[i] === 0x50 &&
      bytes[i + 1] === 0x4b &&
      bytes[i + 2] === 0x05 &&
      bytes[i + 3] === 0x06
    ) {
      return i;
    }
  }
  throw new Error("Invalid ZIP archive");
}

function concatUint8Arrays(chunks, totalLength) {
  const out = new Uint8Array(totalLength);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

async function decompressZipEntry(data, method, uncompressedSize) {
  if (method === 0) {
    if (data.length > ZIP_MAX_ENTRY_UNCOMPRESSED_BYTES) {
      throw new Error("ZIP entry exceeds size limit");
    }
    return data;
  }
  if (method === 8) {
    const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
    const reader = stream.getReader();
    const chunks = [];
    let total = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > ZIP_MAX_ENTRY_UNCOMPRESSED_BYTES) {
          throw new Error("ZIP entry exceeds size limit");
        }
        if (data.length > 0 && total / data.length > ZIP_MAX_COMPRESSION_RATIO) {
          throw new Error("ZIP entry compression ratio exceeds limit");
        }
        chunks.push(value);
      }
    } catch (err) {
      try {
        await reader.cancel();
      } catch {
        /* ignore cancel errors */
      }
      throw err;
    }

    const out = concatUint8Arrays(chunks, total);
    if (uncompressedSize && out.length !== uncompressedSize) {
      return out.slice(0, Math.min(out.length, uncompressedSize));
    }
    return out;
  }
  throw new Error(`Unsupported ZIP compression method ${method}`);
}

function normalizeZipEntryName(name) {
  return name.replace(/\\/g, "/").replace(/^\.\//, "");
}

/** Match archive root files by exact name; skip macOS metadata entries. */
function findArchiveEntry(entries, fileName) {
  return entries.find((e) => e.name === fileName);
}

function isIgnoredArchiveEntry(name) {
  if (name === ".DS_Store" || name.endsWith("/.DS_Store")) return true;
  return name.split("/").some((part) => part.startsWith("._") || part === "__MACOSX");
}

// --- ZIP writing (the counterpart of unzip, just enough to swap document.xml) ---

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(bytes) {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) crc = CRC32_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

async function deflateRaw(bytes) {
  const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream("deflate-raw"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

const ZIP_TEXT_ENTRY = /\.(xml|rels|svg|json|txt|html|css)$/i;

/** @param {{ name: string, data: Uint8Array }[]} entries @returns {Promise<Uint8Array>} */
async function zipEntries(entries) {
  const encoder = new TextEncoder();
  const now = new Date();
  const dosTime = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);
  const dosDate = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
  const canDeflate = typeof CompressionStream !== "undefined";

  const chunks = [];
  const central = [];
  let offset = 0;
  for (const { name, data } of entries) {
    const nameBytes = encoder.encode(name);
    const deflated = canDeflate && ZIP_TEXT_ENTRY.test(name) ? await deflateRaw(data) : null;
    const useDeflate = deflated && deflated.length < data.length;
    const body = useDeflate ? deflated : data;
    const method = useDeflate ? 8 : 0;
    const crc = crc32(data);

    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true);
    local.setUint16(4, 20, true);
    local.setUint16(6, 0x0800, true); // UTF-8 names
    local.setUint16(8, method, true);
    local.setUint16(10, dosTime, true);
    local.setUint16(12, dosDate, true);
    local.setUint32(14, crc, true);
    local.setUint32(18, body.length, true);
    local.setUint32(22, data.length, true);
    local.setUint16(26, nameBytes.length, true);
    chunks.push(new Uint8Array(local.buffer), nameBytes, body);

    const cd = new DataView(new ArrayBuffer(46));
    cd.setUint32(0, 0x02014b50, true);
    cd.setUint16(4, 20, true);
    cd.setUint16(6, 20, true);
    cd.setUint16(8, 0x0800, true);
    cd.setUint16(10, method, true);
    cd.setUint16(12, dosTime, true);
    cd.setUint16(14, dosDate, true);
    cd.setUint32(16, crc, true);
    cd.setUint32(20, body.length, true);
    cd.setUint32(24, data.length, true);
    cd.setUint16(28, nameBytes.length, true);
    cd.setUint32(42, offset, true);
    central.push(new Uint8Array(cd.buffer), nameBytes);

    offset += 30 + nameBytes.length + body.length;
  }
  const centralSize = central.reduce((n, c) => n + c.length, 0);
  const eocd = new DataView(new ArrayBuffer(22));
  eocd.setUint32(0, 0x06054b50, true);
  eocd.setUint16(8, entries.length, true);
  eocd.setUint16(10, entries.length, true);
  eocd.setUint32(12, centralSize, true);
  eocd.setUint32(16, offset, true);
  chunks.push(...central, new Uint8Array(eocd.buffer));
  return concatUint8Arrays(chunks, offset + centralSize + 22);
}

/** Rebuilds an archive with `document.xml` replaced; every other entry is carried over as is. */
async function replaceArchiveDocument(buffer, xmlBytes) {
  const entries = await unzip(buffer);
  const idx = entries.findIndex((e) => e.name === "document.xml");
  if (idx < 0) throw new Error("Archive must contain document.xml");
  entries[idx] = { name: "document.xml", data: xmlBytes };
  return (await zipEntries(entries)).buffer;
}
