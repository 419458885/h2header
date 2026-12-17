# RSS Reader

A static, browser-based RSS reader.

Hosted at `r2reader.ccsyue.com`.

## Pages

- `RssReader.html` reads an RSS or Atom feed. Set `feed` to the feed URL and
  optionally `size` to the number of entries per page, for example
  `RssReader.html?feed=https%3A%2F%2Fexample.com%2Ffeed.xml&size=5`.

Click the toolbar timestamp to silently convert all currently loaded feed
images to WebP (quality 0.8). Images load eagerly; animated GIF and SVG files
are left unchanged. Cross-origin images can only be compressed when their host
permits CORS access.

The reader supports RSS 2.0, RDF/RSS 1.0, and Atom 1.0. The pages use native
browser APIs and ES modules; there is no build step or runtime dependency.
Serve the repository over HTTP(S) rather than opening the pages from `file:`.

Because feed requests run in the browser, a feed host must allow cross-origin
requests (CORS), or the feed must be served through a CORS-enabled proxy.

Run the browser-native parser checks by serving the repository over HTTP(S) and
opening `tests/rss.test.html`.

See [`AGENTS.md`](AGENTS.md) for the architecture, feed-format requirements,
and contribution guidance.