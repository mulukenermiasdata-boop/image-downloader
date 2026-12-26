# Image Downloader: Best Quality

**Find every image on a webpage, automatically group duplicates, and download the highest-quality original.**

A Manifest V3 Chrome extension. No account, no backend, no analytics, no remote code — every byte
of processing happens in your browser.

---

## What makes it different

Most image extensions dump every `<img src>` into a list. This one recognises that a single
picture is usually served at four or five different sizes:

```
image-150x150.jpg
image-400x400.jpg
image-1200x1200.jpg
image-2400x2400.jpg
```

…and collapses them into **one card** that reports `4 versions found`, shows `2400 × 2400`, and
downloads `image-2400x2400.jpg` when you press Download.

It never invents URLs. Every candidate comes from something the page or the browser already
knows: markup, `srcset`, `<picture>`, lazy-load attributes, linked originals, CSS backgrounds,
Open Graph tags, inline SVG, resizing-proxy URLs, and the resource-timing log of what actually
loaded.

---

## Install (unpacked)

1. `chrome://extensions`
2. Turn on **Developer mode**
3. **Load unpacked** → select this folder
4. Click the toolbar icon on any page — the side panel opens and scans immediately

Requires Chrome 116+ (`chrome.sidePanel.open`).

To build a Web Store package: `npm run package` → `dist/image-downloader-2.1.0.zip`
(contains only `manifest.json`, `src/` and `icons/`).

---

## How "best quality" is decided

One shared, deterministic, side-effect-free function — `getBestCandidate(imageGroup)` in
[`src/utils/duplicate-detector.js`](src/utils/duplicate-detector.js) — is used by the side panel,
the context menu and the tests, so they can never disagree.

Candidates are compared on, in order:

| # | Criterion | Why |
|---|-----------|-----|
| 1 | not a placeholder | a measured 1×1 blur-up GIF must not outrank the photo it stands in for |
| 2 | **pixel area (width × height)** | the primary metric |
| 3 | originality of the URL | `/original/photo.jpg` beats `photo.jpg?w=1200` at equal size |
| 4 | dimension confidence | measured beats inferred |
| 5 | file size | at equal pixels, more bytes means less compression |
| 6 | format rank | `svg` > `png` > `avif` > `webp` > `jpg` > `gif` |
| 7 | URL length, then URL | pure tie-breakers, so the result is fully deterministic |

**Dimensions** come from three places, tracked with a confidence level:

- `naturalWidth/naturalHeight` of an image the browser has loaded (confidence 3)
- a size the URL itself states — `-1024x768`, `?w=800&h=600`, `/w_1600,h_900/`, `1600w` in a
  `srcset` (confidence 2)
- one known dimension completed using the group's aspect ratio (confidence 1)

That last rule is what makes the feature work. A page typically renders the 600px thumbnail and
only *mentions* the 2400px original in a `srcset`. Because every variant of one picture shares an
aspect ratio, a `2400w` descriptor can be compared against a measured 600×600 on equal terms —
and wins. A candidate with **no** size evidence at all scores an area of 0 and can never beat one
with real dimensions, exactly as the spec requires.

Sizes still unknown after all that are measured on demand: when a card scrolls into view, the
content script loads that one URL in the page context and reports `naturalWidth`. Only visible
cards, capped at 4 concurrent loads.

---

## How duplicates are grouped

Two candidates join the same group when **either** holds:

1. **Their identity keys match.** The key is the URL with everything that describes a
   *rendering* rather than an *identity* stripped out: resize query parameters, cache busters and
   signed-URL noise, CDN transform path segments (Cloudinary `w_800,h_600`, Cloudflare
   `/cdn-cgi/image/…`, Thumbor `/fit-in/300x300/`), filename size suffixes (`-1024x768`, `-800w`,
   `@2x`, `-scaled`, `_large`), `www.` and numbered CDN shards, and the file extension (so
   `photo.jpg` and `photo.webp` group).

2. **They were found on the same DOM element.** `src` + `data-src` + every `srcset` entry + the
   `<a href>` wrapping the thumbnail all describe one picture.

### Guardrails against wrong merges

Over-merging is worse than under-merging, so:

- Query parameters that aren't on the known "resize/cache" list are **preserved** — `?id=1` and
  `?id=2` stay apart.
- A filename with no information of its own (`1.jpg`, `image.png`) **keeps its extension** as a
  discriminator.
- A bare trailing number (`product-2400.jpg`) is far too weak to group on by itself, so a
  numeric family is only merged when the numbers behave like a size ladder: at least two of
  them, the largest ≥ 1.5× the smallest, measured aspect ratios in agreement, and either a
  number that matches a measured dimension or a long (3+) or steep (2×) ladder.
  This is what makes `product-200 … product-2400` collapse while `DSC_1234`, `DSC_1235`,
  `DSC_1236` correctly stay three separate photos.
- Years are never read as dimensions (`holiday-2019.jpg` ≠ `holiday-2020.jpg`).

If a page still gets it wrong, **Group duplicates** can be switched off in the filter panel.

---

## Product pages

When a page publishes itself as a product, the panel shows one extra control:

```
Merino Wool Hoodie
3 photos · 3 upgraded to a larger version        [ Extract product ]
```

**It reads a standard, not a site.** Every serious commerce platform already
publishes its product as schema.org structured data so Google Shopping and rich
results can read it: JSON-LD, microdata, or Open Graph `product:` tags. Reading
that covers Shopify, WooCommerce, Magento, BigCommerce, Squarespace, Wix and
most bespoke builds with one implementation, and it keeps working through a
redesign, because that markup is maintained for Google's benefit rather than
ours. There are no per-site scrapers to rot.

**Measured reach, not assumed.** `tools/product-probe.mjs` loads real product
pages in a browser and reports whether each one publishes the markup. Across
ten live storefronts it found it on **seven**. The three without it were
Amazon, Hiut Denim and Dr. Squatch, so the banner correctly stays hidden there
and that is not a bug to chase. Amazon in particular publishes none at all,
having no need of Google Shopping, so the feature is dark on probably the most
visited store of the lot.

The probe has to drive a real browser. Many Shopify themes inject their JSON-LD
with JavaScript, so fetching the HTML and grepping for `"@type":"Product"`
reports a confident zero on stores that plainly do have it: measured here as
0 of 8 by grep against 7 of 10 in a browser, on overlapping sets.

**Every declared gallery measured so far is one photo.** The probe also reports
how many DISTINCT PHOTOS a page declares, and that number is the one that
decides whether this feature has anything to show. Across the six stores
measured that publish the markup, all six declare exactly one.

Both ways of faking a gallery turned up. Gymshark repeats a single URL across a
ProductGroup and all seven of its variant nodes, eight URLs for one photo.
Allbirds declares four URLs that are one shoe at `&width=100`, `300`, `600` and
`900`. Death Wish, the BBC Shop, Native and Beardbrand publish one URL each.

Counting URL strings gets this wrong, and did: an earlier run of this probe
reported Allbirds as a four-photo gallery. The probe now injects the
extension's own `image-normalizer.js` and counts `identityKey` values, so it
answers the same question the panel answers. Six stores, six photos. A probe
that measures something adjacent to the product is worse than no probe,
because its number gets written down.

So the honest description is the merchant's declared image at the page's best
resolution, plus a `product.json`, plus a true ordered gallery on the stores
that publish one. Describing it as "the whole gallery in the merchant's order"
would oversell it on five stores in six.

**The part that needs this extension.** `image` in that data is the merchant's
own gallery, in the merchant's own order — but very often at a resized URL
(Shopify loves `_1024x1024.jpg`). Each entry is fed back through the same
identity grouping the rest of the panel uses, so the export keeps the
merchant's **ordering** and takes the page's best **resolution**:

```
declared in JSON-LD            exported
hoodie-front_1024x1024.jpg  →  01-merino-wool-hoodie.jpg   (2048 × 2048)
hoodie-back_1024x1024.jpg   →  02-merino-wool-hoodie.jpg   (2048 × 2048)
hoodie-detail_1024x1024.jpg →  03-merino-wool-hoodie.jpg   (2048 × 2048)
                               product.json
```

Files are zero-padded so the merchant's ordering survives an alphabetical
listing, and `product.json` records title, brand, SKU, GTIN, description,
price, availability, variants, the source page, and for every image both the
URL that was saved and the URL the merchant declared, plus how many versions
existed — enough for a migration script to rebuild the listing.

### What it refuses to do

- **Related products, upsells and "customers also bought" are never collected.**
  The walker descends only through `@graph`, `mainEntity` and `hasVariant`, and
  explicitly not through `isSimilarTo`, `isRelatedTo` or `itemListElement`. A
  category page therefore does not report itself as one product.
- **The `og:image` share card is not a product photo.** A weaker source's
  gallery is used only when the better source listed none; it is never appended
  to one. (A real storefront page caught this: the marketing banner was landing
  in the export.)
- **Page furniture stays out.** The logo and the payment banner remain in the
  grid for manual download, but never enter the product package.
- **The bytes still decide the extension.** A `.jpg` URL serving PNG is saved as
  `.png`, inside the package exactly as everywhere else.

Without host access the images cannot be read, so the export falls back to
letting `chrome.downloads` fetch each URL itself — still numbered, still in the
merchant's order, still at the upgraded URL, with `product.json` written from
data already held. Only the extension correction is lost, since that needs the
bytes.

---

## Permissions

The extension ships with the smallest set that works:

| Permission | Used for |
|---|---|
| `activeTab` | keeps the click path working if a user narrows site access in Chrome |
| `scripting` | inject the scanner into that tab on demand |
| `sidePanel` | the main UI |
| `downloads` | save files |
| `contextMenus` | the right-click menu |
| `storage` | your settings |

Plus one host permission, declared **optional** and never granted at install:

```json
"optional_host_permissions": ["http://*/*", "https://*/*"]
```

Installing grants **no** site access. The extension reads a page only after you click its toolbar
icon, and that access is revoked again the moment the tab navigates.

Because that makes the side panel go blank as you browse, the panel offers exactly one opt-in: a
**"Scan every page automatically"** button in its empty state, which calls
`chrome.permissions.request` for the pattern above. It buys three things:

- **the panel following you**, instead of emptying on every navigation and tab switch
- **reading image bytes**, which conversion and ZIP need, and which lets the extension confirm
  that an "original" really is the format its URL claims — CDNs routinely serve AVIF from a
  `.jpg` path
- nothing else. Pages are read only while the side panel is open. There is no background
  scanning and no registered content script.

Declaring it optional rather than required is deliberate: the install prompt stays clean, and an
update cannot force-disable existing users the way a new *required* host permission does.

Exactly one call site may prompt (`grantAllSites` in the side panel), it always requests the same
declared pattern, and neither the service worker nor the options page ever prompts — all asserted
by the test suite. It is scoped to `http`/`https` rather than `<all_urls>`, so `file://` and other
schemes are excluded.

With nothing granted the extension is fully functional: `chrome.downloads` fetches URLs itself, so
originals download without the extension ever reading their bytes. Byte-dependent features degrade
in order — the panel checks `chrome.permissions.contains` per origin, falls back to asking the
page, then to a plain URL download.

---

## Architecture

```
image-downloader/
├── manifest.json                  MV3, service worker, no host permissions
├── icons/                         generated by tools/make-icons.mjs
├── server.mjs                     static server for the web app (allowlist, zero deps)
├── web/                           the web app — see "Web app" below
└── src/
    ├── background/service-worker.js   action, side panel, context menu, per-tab cache, injection
    ├── content/
    │   ├── scanner.js                 image discovery, measuring, byte access
    │   ├── picker.js                  Pick Mode overlay (self-cleaning)
    │   └── content-script.js          messaging + debounced MutationObserver
    ├── sidepanel/                     the UI: group → filter → sort → render → download
    ├── options/                       persistent settings + the optional permission toggle
    └── utils/
        ├── constants.js               message types, defaults, limits
        ├── image-normalizer.js        formats, srcset, CSS urls, size hints, proxies, identity keys
        ├── originals.js               the inverse: guess where the full-size original lives
        ├── duplicate-detector.js      grouping + getBestCandidate  ← the heart of the product
        ├── product-extractor.js       schema.org Product -> ordered gallery + manifest
        ├── filenames.js               sanitising, original + smart names
        ├── downloader.js              download planning + execution with fallback
        ├── converter.js               canvas conversion (WebP/PNG/JPG/AVIF→…)
        ├── zip.js                     dependency-free ZIP writer
        └── settings.js                chrome.storage wrapper
```

**No bundler and no remote code.** Every file is a classic script that attaches itself to a single
`IMGDL` namespace, which lets the *same* file be loaded by all three worlds:

- service worker → `importScripts('/src/utils/…')`
- extension pages → `<script src="../utils/…">`
- content scripts → `chrome.scripting.executeScript({ files: [...] })`

So the grouping and ranking rules exist in exactly one place, and the tests exercise the same
bytes that ship.

### Data flow

```
content script            service worker              side panel
─────────────             ──────────────              ──────────
scan / observe   ──────►  cache per tab      ──────►  group → filter → sort → render
measure on demand ◄─────  route messages     ◄──────  request scan / measure / bytes
fetch bytes (page origin)                             convert · zip · chrome.downloads
```

The content script only ever emits **raw candidates**. All grouping happens in the panel, so
toggling *Group duplicates* is instant and never needs a rescan.

### Performance

- `document.images` is read directly (complete and cheap even at 10 000 nodes); the full element
  walk for CSS backgrounds is chunked with a 900 ms budget and yields to `requestIdleCallback`.
- Light scans only inspect computed styles of elements never seen before; the **Rescan** button
  does a deep pass.
- `MutationObserver` is debounced to 350 ms with a 1.4 s ceiling, filtered to relevant attributes.
- Cards render 60 at a time, thumbnails load through an `IntersectionObserver`, and the
  **smallest** variant in a group is used for the thumbnail while the largest is downloaded.
- Hard caps: 6 000 candidates, 20 000 elements walked, 4 concurrent measures, 4 concurrent
  downloads.

---

## Testing

```bash
npm test            # 380 assertions, pure logic, no Chrome
npm run test:browser  # 88 assertions in 4 headless Chrome suites
```

`npm test` covers the pure logic in a `vm` sandbox: format detection, `srcset` parsing, CSS URL
extraction, dimension hints, proxy unwrapping, identity keys (both the merges that must happen
and the ones that must not), `getBestCandidate` ordering and determinism, the spec's acceptance
test, filenames, download planning, the ZIP writer's CRC and structure, settings coercion,
schema.org Product parsing, and the service worker under stubbed Chrome APIs.

`npm run test:browser` covers what a sandbox cannot, driving real Chrome against the real files:

| Suite | Asserts |
|---|---|
| `scan-test.html` | 25 — every discovery source read from a real DOM |
| `product-test.html` | 27 — structured data on a storefront page, and each gallery entry resolving to the best version |
| panel `?autotest=product` | 27 — the banner, then a **real ZIP** opened back up and its `product.json` checked |
| panel `?autotest=product&nobytes=1` | 9 — the same export with no readable bytes, taking the degraded path |

The runner exits non-zero on any failure, and that was calibrated by
reintroducing a real bug (the `og:image` share card leaking into the gallery)
and confirming 9 assertions across three suites went red.

For interactive work the same harness runs in an ordinary tab:

```bash
npm run preview     # http://localhost:5599
```

- `/test/preview/index.html` — the actual side panel against a mocked Chrome API and a
  synthetic page of 23 candidates. Used to verify grouping counts, filters, search, selection,
  the versions sheet, and all three download paths (direct URL, canvas conversion, ZIP).

The ZIP writer's output has additionally been verified by opening it with .NET's
`System.IO.Compression.ZipArchive` (nested paths, UTF-8 filenames, timestamps, content).

---

## Store video

```bash
npm run promo         # dist/promo/image-downloader-promo.mp4, 1080p30 with narration
npm run promo:thumb   # store-assets/youtube-thumbnail-1280x720.png
npm run promo:check -- dist/promo/image-downloader-promo.mp4 --calibrate
```

The film is eight beats cut from five real captures of the shipping extension,
held at their native 1280x800 so the panel text in the video is the same pixels
the screenshots have. Nothing in it is a mock-up, and nothing in the narration
claims more than the listing does; where a detail is too small to read it is
magnified inside a visible inset rather than quietly upscaled.

Every frame is drawn by `__seek(t)`, a pure function of time, so the renderer
cannot race the clock the way a CSS animation and a screenshot can, and a
rebuild produces the same frames.

`promo:check` reads the encoded file back: resolution, frame rate, pixel format
and colour range, duration, loudness and true peak, that each beat differs from
the one before it, that something animates in during each beat, that no frame is
blank, that every cut lands in silence rather than mid-word, that each beat's
window really carries narration, and that the screenshots survive JPEG capture
and h.264 against freshly rendered references. `--calibrate` then points the
same comparisons at things that should fail. 55 checks.

It caught two things worth keeping: the first encode wrote full-range pixels
that a player ignoring the flag would have crushed, and the fix for that was
itself wrong at first (a range change in YUV with bt709 tags on top, measuring
35.9dB against the rendered frame where the correct path measures 37.7dB).

Copy for the upload, including the title and description, is in
`store-assets/youtube-promo.txt`. The store takes a public YouTube URL in its
"Global promo video" field, not a file.

---

## Web app
### The handoff from the extension (2.1.1)

The panel can only rank the versions a page actually listed. The web app guesses addresses the
page never contained and reads the bytes to tell a real original from something enlarged to look
like one. So the right-click menu has one extra item, separated from the downloads because it
opens a page rather than saving a file:

    Image Downloader >
      Download image
      Download best quality
      Download as JPG
      Download as PNG
      ------------------------------
      Check for a larger version online

**The address travels in the fragment, never the query string.** A query string is sent to the
server in the request line, and this extension promises that images never leave your browser, so
`?url=` would quietly break that promise for every lookup. A fragment is stripped by the browser
before the request is made. `src/utils/constants.js` holds the only place that builds the link,
and four tests fail if it ever becomes a query parameter again.

`data:` and `blob:` sources are refused outright: they are local to the page, they mean nothing
anywhere else, and putting one in a link would send page content off the machine.

The web app accepts `?url=` too, because links already exist and people type them, but swaps it
for the fragment on arrival so it is not carried any further.


Live at **https://images.ermaz.app**

```bash
npm start            # http://localhost:3000
```

The main tool is the **Original Image Finder**: paste one image address and it tells you where
the full-size version of that picture lives. Two further tabs sit beside it. **Many at once**
takes a list of addresses, probes every candidate for each, and exports the measured results as
CSV. **Convert a file** turns a local image into WebP, PNG or JPEG with `canvas.toBlob()`, which
never leaves the machine.

Results carry the pixel size, megapixels, aspect ratio, transferred bytes where the host allows
it, and the reason each address was tried. The **inspection stage** shows one candidate at a time
over a checker, white or black background at fit, 100% or 200% zoom, because a transparent edge is
invisible against the wrong backdrop and JPEG halos only show against black.

**A bigger image is not always the same image.** When the best candidate has a different aspect
ratio to the address you pasted, the page says so: that is a different crop, not the same picture
uncropped. Ratios snap to the nearest simple form within half a percent, so a 400x267 crop and the
4272x2848 original it came from both read 3:2 rather than "1.50:1" and "3:2".

It is the inverse of what the extension does. `image-normalizer.js` *recognises* size markers in a
URL so two addresses can be judged the same picture. `src/utils/originals.js` runs the same
knowledge backwards: given `photo-300x200.jpg` it proposes `photo.jpg`, `photo.jpg?w=4096`,
`/originals/photo.jpg` and so on, with host-specific rules for Wikimedia, Pinterest, Medium, Wix,
Squarespace, Blogger, Tumblr, Shopify, Amazon, Cloudinary, WordPress/Jetpack and the Next.js,
Nuxt, Cloudflare and weserv image proxies.

**Every guess is then verified.** The page loads each candidate with `new Image()` and reads
`naturalWidth`, so the answer is measured rather than predicted. Dead guesses simply fail and are
listed as "not found".

### Reading the actual image

Probing with `new Image()` answers "does something load, and how big is it". That is not enough.
A 4096px file can be a resampled 400px thumbnail and it passes every test based on dimensions
alone, and a host can answer a missing size with a placeholder and pass too.

So where the host allows a cross-origin read, `web/analyze.js` fetches the bytes and measures
what the address cannot say: the **format from the magic number**, the **exact byte count**, real
**transparency**, whether it is the **same picture** as the address you pasted, and whether the
extra pixels carry **real detail**. Measured values replace the guessed ones in the table and are
marked as read.

Five of six major hosts allow it. Only Pinterest refuses, and that is reported rather than
guessed around:

| Host | `Access-Control-Allow-Origin` |
|---|---|
| images.unsplash.com, upload.wikimedia.org, res.cloudinary.com, cdn.shopify.com, m.media-amazon.com | `*` |
| i.pinimg.com | none |

#### The upscale detector was built twice

**An absolute reading of fine detail does not work.** The first attempt measured how much
survives at the finest scale and compared it to a fixed threshold. Calibration killed it:

| | fine detail at the finest scale |
|---|---|
| genuine originals | 0.0295, 0.0299, 0.0506, 0.0916, 0.1037, 0.1123, 0.1160, 0.1191, 0.1477 |
| deliberate upscales | 0.0064, 0.0116, 0.0120, 0.0204, 0.0304, 0.0325, 0.0519, 0.0612 |

The ranges interleave. A genuine Cloudinary portrait reads 0.0299 and a deliberate 4x upscale
reads 0.0304, so no cut separates them. Much of that spread is the subject, not the processing:
a smooth synthetic graphic is legitimately soft, and heavy JPEG compression looks like
enlargement.

**Comparing a candidate against the address you pasted cancels the part that depends on the
subject**, because both are the same scene. That is the test that shipped:

| pair | ratio |
|---|---|
| genuine, six pairs across three hosts | 0.332, 0.413, 0.586, 0.894, 1.892, 2.317 |
| enlarged on purpose, six pairs | 0.071, 0.097, 0.129, 0.277, 0.350, 0.460 |

At **0.25**, no genuine pair is flagged and the three heavy enlargements are caught. **Two-times
enlargement is below what this resolves** and is not claimed. The honest summary is that it
catches an image blown up from something much smaller, which is the case that actually wastes
someone's download, and stays quiet otherwise.

Likeness separates far more cleanly, which is why the placeholder check is confident:

| | cross-correlation |
|---|---|
| same picture, different sizes | 0.9795, 0.9952 |
| crop of the same scene | 0.2452, 0.5214 |
| different pictures | 0.0, 0.0, 0.1181, 0.2868 |

So at or above **0.90** it is the same picture, and below **0.30** *with a matching aspect ratio*
it is a different picture, which is how a host answering with a placeholder gets caught. The
shape condition matters: a crop scores low for an innocent reason.

### Comparing two versions

Aligned on the **scene**, not on pixels. Showing a 400px thumbnail and a 4272px original each at
"100%" would show two unrelated crops of the same photograph and compare nothing, so both are
drawn at the same scene width taken from the sharper of the two. Side by side syncs both
scrollbars. The slider wipes. Difference reads both sets of pixels and shows the absolute
difference brightened four times, with the average printed, and says plainly when a host will not
allow the read.

### A working set

Kept results live in `localStorage` and survive reloads, which is the one thing a page can be
that a per-tab side panel cannot. Only metadata and addresses are stored, never pixels;
thumbnails load from their hosts like any other image on the page.

### There is no backend

A browser can load a cross-origin image and read its dimensions without CORS. CORS is only
needed to read *pixels*. So the whole feature runs in the visitor's own browser:

- the address is never sent anywhere; candidates are generated by JS on the page
- the images are fetched by the visitor's browser straight from the host that holds them
- `server.mjs` only hands over static files, and costs nothing per search

Byte sizes come from `PerformanceResourceTiming`, which most hosts withhold, so a size is shown
only where the host sets `Timing-Allow-Origin` and is omitted rather than guessed otherwise.

Saving tries `fetch` → blob → `<a download>`, because the `download` attribute is ignored on
cross-origin URLs. Hosts that refuse CORS (most of them) fall back to opening the image in a tab,
with a note that the extension can save it directly. Measured: Unsplash and Wikimedia allow the
direct save, wordpress.org does not.

### Serving

`server.mjs` has no dependencies and serves an **allowlist**, never a directory tree rooted at the
repo, so `tools/`, `test/`, `dist/` and `store-assets/` stay unreachable even though they sit next
to the pages. `/lib/*.js` maps to three named files in `src/utils/` so the web app and the
extension cannot drift apart. `web/engine.js` deliberately contains **no candidate rules of its
own**: it adapts `originals.js` to the page and probes what that module returns. A second
generator would be a second opinion about what the original of an image is, and the two would
drift. `.railwayignore` keeps the rest off the box entirely.

### Verified against live hosts

| Input | Result |
|---|---|
| Wikimedia 250px thumbnail | 250 x 187 → **800 x 600** |
| Unsplash `?w=400&q=60` | 400 x 267 → **4272 x 2848** |
| Jetpack Photon `?resize=300,157` | 300 x 157 → **1200 x 627** |
| An image that is already the original | correctly reports no upgrade |

One live-host check also found that **Wikimedia now rejects arbitrary thumbnail widths** (250 and
500 answer, 320/640/800/1024 return `400 Use thumbnail sizes listed on …`), which is why the
sample link uses 250px.

---

## Deliberate deviations from the spec

- **Download options are a persistent "Options" sheet next to the download button**, rather than
  a menu that interrupts every download. The spec's own summary flow is "user clicks Download →
  done", and defaults (original format, original filenames) are the common case; forcing a
  second click on every batch would work against that.
- **`getBestCandidate` treats a URL-stated size as a real dimension**, not an unknown. The spec
  says candidates with unknown dimensions must not beat known large images — that still holds
  exactly, for candidates with no size evidence of any kind. Without this, the killer feature
  could not work, since the largest variant is usually the one the browser never loaded.
- **A store-method (uncompressed) ZIP.** Images are already compressed; deflate would cost CPU
  for roughly nothing. Archives above 4 GB are rejected with a clear message rather than
  silently producing a corrupt file.

## Not built (per spec §28)

No accounts, cloud storage, subscriptions, AI APIs, image editing, screenshots, reverse image
search, social integrations, onboarding or telemetry.

**A screenshot tool stays out permanently.** The claim this extension makes is *the original
bytes*: best version, correct extension, format read from content. A screenshot is a lossy
re-photograph of rendered pixels, which is the opposite claim, and pairing the two is the usual
shape of a Web Store single-purpose rejection.

**`<canvas>` content is a known blind spot, parked.** The scanner does not index canvases at all,
so charts, maps and canvas-based viewers return nothing. The fix, if it is ever taken up, is not
a screenshot: an untainted canvas yields its real pixel buffer losslessly through `toDataURL()`
at native resolution, and only a tainted canvas or a CSS-painted element would need a crop from
`captureVisibleTab`, which `activeTab` already permits with no new install-time permission. Pick
Mode already supplies the targeting. Anything captured rather than downloaded has to say so in
the tile, or the distinction above stops being true.

---

## Privacy

Private by design — images never leave your browser. Page URLs, image URLs, image contents and
browsing history are never transmitted anywhere. There is no network code in this extension other
than fetching image bytes from the site you are already on, and only when you ask it to convert
or zip them.
