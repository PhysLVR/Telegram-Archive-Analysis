# Telegram Archive Analyzer

A local-first browser application for exploring Telegram Desktop HTML exports. Imports, parsing, analysis, and the SQLite database run in the browser; the application does not upload archive content to a backend.

## Run locally

Serve this directory over HTTP (required for browser WASM and file APIs):

```bash
python -m http.server 8080
```

Open `http://localhost:8080`.

## Import

From Telegram Desktop, export chats in **HTML** format. Import a ZIP, export folder, or the `messages.html` parts. For media previews, import the full export folder/ZIP rather than only the HTML files.

## Current capabilities

- Telegram HTML parsing with multi-part message pages and media metadata
- Local SQLite persistence through sql.js / WebAssembly and IndexedDB
- Message search, sender/type filters, pagination, and JSON export
- Participant activity summaries and descriptive behavioral signals
- Temporal, content, and participation charts
- Advanced descriptive statistics: quantiles, participation Gini, entropy, inter-message gaps, burstiness, and reply reciprocity
- Chunked analysis in a Web Worker, with a small C-compiled WebAssembly kernel accelerating Gini and quantile calculations
- Reply-based social graph with weighted directed edges and participant inspection
- Local appearance and analysis preferences
- Local JSON backup export

## Important interpretation notes

- The Social Graph currently models **traceable direct replies**. It does not treat co-presence, shared topics, or inferred familiarity as direct relationships.
- Behavioral indicators describe patterns in the exported conversation, not a person's complete or stable personality.
- Statistics are limited by what Telegram's HTML export actually contains. Missing media, reply targets, timestamps, and deleted messages cannot be reconstructed.
- The current database model stores one imported conversation at a time; importing another replaces the active dataset. Multi-archive management is a planned architectural expansion, not yet implemented.
- All imported message text remains searchable and visible as exported. Analysis metrics may exclude service messages where appropriate, but the message explorer does not apply topic-based content filters.

## Technology

- Vanilla JavaScript and CSS
- SQLite compiled to WebAssembly via sql.js
- Dedicated `wasm/stats_core.wasm` numerical kernel (C ABI) for selected statistical primitives
- IndexedDB persistence
- Chart.js visualizations
- Browser DOMParser for Telegram HTML

The current analysis pipeline runs in a Web Worker and streams database rows in batches; selected numerical primitives (Gini and quantiles) run in the dedicated WebAssembly kernel. Other feature extraction remains JavaScript in the Worker.

Third-party libraries are currently loaded from CDNs on first launch. After the browser has cached them, normal use can continue without repeated downloads; a fully bundled offline distribution is a future packaging task.
