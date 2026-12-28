# DocLang Viewer API

How a deployment configures the viewer, and how a host (a page that opens or embeds the viewer) works with it: `config.js`, URL parameters, and messages.

**API version 1.** Changes are additive where we can make them so: new messages, fields, parameters or values. The viewer ignores message types and fields it doesn't know, and hosts should do the same. A change a host could break on raises the version, which the viewer sends in `ready`, and is noted in the release notes. Parts marked *experimental* may still change without that.

- [Features](#features)
- [`config.js`](#configjs)
- [URL parameters](#url-parameters)
- [Messages](#messages)
  - [Opening the viewer with a file](#opening-the-viewer-with-a-file)
  - [Embedding the viewer](#embedding-the-viewer)
  - [Showing a document while it is written](#showing-a-document-while-it-is-written)

## Features

A deployment decides which features the viewer has. Each is in one of four modes:

| | the user can switch it | the user cannot |
|---|---|---|
| **on** | `on` (starts on) | `always` |
| **off** | `off` (starts off) | `never` (the feature is not there) |

| feature | what | built-in | user switch |
|---|---|---|---|
| `editing` | visual and source editing (inspector, bbox handles, add/remove, drag to reorder, the Raw view, save) | `on` | Settings: **Editing** |
| `editing.ocr` | "Read from page" with Granite-Docling in the browser (downloads about 1.2 GB on first use); only while editing is on | `always` | — |
| `demo` | the [samples](#configjs) open when the viewer opens without a file (not when it opens with one), the first shown; `never` also drops the sample cards from the start screen | `on` | Settings: **Open samples on launch** |
| `streaming.tokens` | a document a host [streams in](#showing-a-document-while-it-is-written) shows its tokens in the DocLang pane while it is written, whatever its view; once complete, the view decides | `on` | — |

With a user switch, `on`/`off` set how the feature starts and the user's choice is remembered (per deployment path). Without one, `on` means `always` and `off` means `never`: only `config.js` and the URL decide. A child like `editing.ocr` is not there when its parent isn't; `streaming.*` groups what applies while a document streams in (`streaming.tokens` needs the Tokens view, see below).

*Deprecated:* `tokens`, from before the DocLang pane's Tokens view. It is still accepted: `on` or `always` start the DocLang pane in Tokens (as `markup=tokens`), `off` in Visual, and `never` leaves out the Tokens view altogether, and with it `streaming.tokens`.

`config.js` sets a feature's mode for a deployment, the URL for a single visit (see below).

## `config.js`

A deployment overrides what it needs by replacing [`config.js`](config.js), which the viewer loads before itself:

```js
window.DOCLANG_CONFIG = {
  features: { editing: "never" },
  samples: [{ title: "Report", subtitle: "Twelve pages", file: "samples/report.dclx", thumb: "samples/report.jpg" }],
};
```

| key | |
|---|---|
| `features` | modes of the [features](#features), by name; those left out keep their built-in mode |
| `samples` | the start screen's sample cards, in place of the built-in ones ([`demo-data.js`](demo-data.js)): `{title, subtitle, file, thumb}` each, `file` the archive the card opens, `thumb` a small picture for the card (both URLs, relative to the viewer) |

## URL parameters

They hold for the visit they are on, and never change what the user has chosen and saved: where the user can pick (a view, a feature's switch), they set how it starts until the user does; from then on, the user's choice wins, also over a URL that says otherwise, such as an embedding page's at every load.

| parameter | values | |
|---|---|---|
| `source` | `opener`, `embed` | the viewer was opened by a host, or is embedded in one: see [Messages](#messages). No sample opens. |
| `panes` | from `files`, `original`, `markup` (the DocLang pane), `preview`, comma-separated | the panes to show, e.g. `panes=markup,preview` |
| `markup` | `visual`, `raw`, `tokens` | the DocLang pane's view: formatted, the source as it is, or formatted with its tokens |
| `preview` | `paged`, `flowing` | the Preview's layout |
| `sample` | a sample's file name, with or without its extension | opens that one of the [samples](#configjs) at launch, shown first (with the `demo` feature on, the others next to it), e.g. `sample=2611.37727-real-world`; a name no sample has is ignored, and so is the parameter with the `demo` feature `never` |
| `header` | `hide` | leaves out the header, for a host that brings its own |
| a feature's name | `on`, `off`, `always`, `never` | the feature's mode, e.g. `editing=never` for a read-only link |

A feature's parameter cannot change an `always` from `config.js` except to `never`, nor bring back a `never`.

```html
<iframe src="https://doclang.ai/viewer/?source=embed&panes=original,markup,preview&preview=paged&header=hide&editing=never"></iframe>
```

## Messages

A host and the viewer talk with `postMessage`. Every message is an object whose `type` starts with `doclang-viewer:`. The viewer only accepts messages from its host: the window that opened it (`?source=opener`) or the page that embeds it (`?source=embed`). It answers to the host's origin; a host whose origin is `"null"`, such as a `file://` page or a sandboxed frame, gets the answers with the target `"*"`, as only its window can receive them.

They start with a handshake: the host posts `ping`, repeating it (every quarter second, say) until the viewer answers `ready`. The viewer answers again after each load, e.g. after `reset`, so a host that keeps the viewer shakes hands again when its frame loads.

| message | from | |
|---|---|---|
| `{type: "doclang-viewer:ping"}` | host | Are you there? |
| `{type: "doclang-viewer:ready", api}` | viewer | Yes. `api`: the API version, `2` (`1` before `reveal`). |
| `{type: "doclang-viewer:open", name, buffer}` | host | Opens a file: `buffer` an `ArrayBuffer`, `name` its file name (`.dclx`, `.dclg` or `.xml`). |
| `{type: "doclang-viewer:show", name, markup, pages, tokens, complete}` | host | Shows DocLang `markup` (a string) with its page images, also while it is written: see [below](#showing-a-document-while-it-is-written). |
| `{type: "doclang-viewer:configure", theme, style, accept, samples}` | host | Fits the viewer into the host: see [Embedding the viewer](#embedding-the-viewer). Fields left out stay as they were. |
| `{type: "doclang-viewer:close"}` | host | Closes what is open and goes back to the start screen, as the header's home link does. A `show` posted after it opens that document again, so the host stops showing it first. |
| `{type: "doclang-viewer:reset"}` | host | Clears the viewer's saved settings and reloads it as it was opened, as **Reset all settings** in Settings does. Embedded on another site, the viewer's settings are its own there: browsers keep them apart from the viewer opened on its own. |
| `{type: "doclang-viewer:reveal", kind, number, page}` | host | Shows a part of the open document: the `number`-th (from 1) `kind`, `"table"` or `"picture"`, in document order, selected as a click on it selects it, on its page. Without `kind` and `number`, or if the document has no such element, it goes to `page`. Posted right after `open` or `show`, it waits for that document. See [below](#showing-a-table-a-picture-or-a-page). |
| `{type: "doclang-viewer:revealed", ok}` | viewer | The answer to `reveal`: `ok` is `false` if it found nothing to show (no document, no such element, no such page). |
| `{type: "doclang-viewer:file", name, buffer}` | viewer | A file the user dropped or opened in the viewer, of a type the host takes (`accept`). |
| `{type: "doclang-viewer:sample", id}` | viewer | The user picked one of the host's samples. |

### Opening the viewer with a file

A tool that produces DocLang in the browser, such as the [docling-serve](https://github.com/docling-project/docling-serve) UI, can open the viewer with a document already loaded; the file never needs a public URL:

```js
const viewer = window.open("https://doclang.ai/viewer/?source=opener", "_blank");
const origin = "https://doclang.ai";
const ping = setInterval(() => viewer.postMessage({ type: "doclang-viewer:ping" }, origin), 250);
window.addEventListener("message", (event) => {
  if (event.source !== viewer || event.data?.type !== "doclang-viewer:ready") return;
  clearInterval(ping);
  viewer.postMessage({ type: "doclang-viewer:open", name: "report.dclx", buffer }, origin, [buffer]);
});
```

### Embedding the viewer

A page can embed the viewer in an `<iframe>` with `?source=embed`, shake hands the same way, and show its own documents in it, e.g. a conversion it runs. Embedded, the viewer stays hidden until the host's first message after `ready` (or for a moment and a half, if none comes), so its own look and samples don't flash before the host's `configure`.

`configure` fits the viewer into the host, for this visit:

| field | |
|---|---|
| `theme` | `"light"` or `"dark"`, over the user's choice |
| `style` | *experimental*: the viewer's colours, e.g. `{"--bg": "#f3ede2"}`. Supported: `--bg` (background), `--panel` (panes), `--placeholder-bg` (empty areas), `--markup-bg` (the DocLang pane), `--border`, `--text`, `--muted` (secondary text), `--accent`. Values that could load something are ignored. |
| `accept` | extensions of files the host takes itself, e.g. `[".png", ".pdf"]`: the start screen and the file dialog offer them next to the viewer's own, and a file of one of them the user drops or opens goes to the host as `file` |
| `samples` | the host's samples, as cards on the start screen in place of the viewer's: `{id, title, subtitle, thumb}` each, `thumb` an image URL (http(s) or `data:`) or a Blob. A click posts `sample` with its `id`; the host shows the sample itself, e.g. converts it and shows it with `show`. |

### Showing a document while it is written

`show` shows `markup` with its page images, `pages`, as `{[pageNo]: Blob | ArrayBuffer}`; `name` names it (by default `document.dclg`). Posting `show` again with the same `name` replaces the document, so a host can show it while a model is still writing it, posting what is written so far each time. `complete: true` says it is done.

Until it is complete, `markup` can be cut off anywhere, as written: the viewer closes what is still open (a host can also send it closed itself), and

- the views follow its end: the page being written becomes the current page, and the DocLang pane keeps its last written line in view (scrolled away, it stays);
- the Original is veiled but where it is written, and the element being written is highlighted in every pane;
- the DocLang pane shows its tokens as it grows (`streaming.tokens`, unless a host or deployment turns it off), in the Visual view as in Tokens; once it is complete, the view the user picked decides. A shown document has no trace playback, also once complete: it was traced as it was written;
- it is validated only once it is complete.

A version that is not well-formed even so (the model's own mistakes, such as a stray closing tag), or not DocLang, is not shown: the viewer keeps the last version that was, and its validation badge says **Not well-formed**, with the parser's message. Send the complete document all the same: the viewer then treats it as done.

`tokens` (optional, *experimental*) are the tokens the model generated, in order, `[text, id, special]` each: the token's text as decoded, its id in the model's vocabulary, and (optional) `true` for a special token. The token views show them in place of the viewer's own tokenizer; markup the model did not write (e.g. page breaks the host adds) is tokenized by the viewer.

```js
viewer.postMessage({ type: "doclang-viewer:show", name: "report.dclg", markup, pages: { 1: pageImage },
  tokens: [["<heading>", 100312, false], ["Doc", 9532, false]], complete: false }, origin);
```

### Showing a table, a picture or a page

A host that lists the tables and pictures of a document, such as a library, can take the user to one: the viewer goes to its page and selects it in every pane, as a click on it does. The numbers count the `table` (or `picture`) elements of the markup in document order, from 1. Give `page` too, so that the viewer still goes to the right page if the element isn't there:

```js
viewer.postMessage({ type: "doclang-viewer:reveal", kind: "table", number: 4, page: 18 }, origin);
window.addEventListener("message", (event) => {
  if (event.source === viewer && event.data?.type === "doclang-viewer:revealed" && !event.data.ok) {
    console.log("Nothing to show");
  }
});
```

Check `api` in `ready` first: a viewer with `api` `1` ignores `reveal`.
