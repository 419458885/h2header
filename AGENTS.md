# Repository guide

## Project shape

This is a static, browser-only RSS reader and subscription catalog. It has no
build step or package manager:

- `RssReader.html` loads the reader UI and `src/reader.js`.
- `src/reader.js` owns feed loading, pagination, and reader state.
- `src/rss.js` parses and normalizes feed XML, then sanitizes feed-provided HTML.
- `list.html` and `src/catalog.js` provide the searchable subscription catalog.
- `config.json` is the catalog data source.

Keep application logic in `src/` and markup/styles in the HTML entry points.
Use browser-native APIs and ES modules. Keep the pages self-contained and do
not introduce a framework, bundler, or runtime dependency without a clear
need.

## Feed format requirements

The reader supports RSS 2.0, RDF/RSS 1.0, and Atom 1.0. Preserve these format
rules when changing the parser:

- RSS channel/item fields are direct children; RSS 1.0 items may be siblings
  of the channel under `rdf:RDF`.
- RSS item `guid` is an identifier, not necessarily a URL. Use it as a link
  only when `isPermaLink` is not `false`; prefer the item `link` otherwise.
- RSS `description`, `content:encoded`, enclosures, publication dates, and
  namespaced elements must tolerate absent optional fields.
- Atom entry IDs are opaque identifiers. Use an alternate `link` for
  navigation and prefer `content` over `summary`.
- Parse XML as XML, including namespace/local-name handling. Do not treat
  feed markup as trusted HTML.
- Feed content must pass through `sanitizeContent` before it is rendered.
  Keep links and media limited to HTTP(S), and never allow event-handler
  attributes or executable/embed elements from a feed.
- Browser fetches are subject to CORS. Explain CORS failures instead of
  silently returning an empty feed.

Reference specifications:

- [RSS 2.0](https://www.rssboard.org/rss-specification)
- [RDF Site Summary 1.0](https://web.resource.org/rss/1.0/spec)
- [Atom Syndication Format (RFC 4287)](https://www.rfc-editor.org/rfc/rfc4287)

## Changes and verification

- Keep code as browser-compatible ES modules and use semicolons and two-space
  indentation, matching the source modules.
- Keep feed parsing independent of page rendering so format behavior can be
  checked separately from UI behavior.
- Validate the changed pages in a browser over HTTP (ES modules do not load
  reliably from `file:` URLs). Cover RSS 2.0, RSS 1.0, Atom, malformed XML,
  unsafe feed HTML, and pagination when changing feed behavior.
- Do not add credentials, private feed content, or generated dependency
  directories to the repository.
