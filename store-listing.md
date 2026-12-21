# Chrome Web Store listing copy

Paste-ready text for the dashboard. Not part of the extension package.

---

## Title (pulled from the package, not editable in the dashboard)

```
Image Downloader: Best Quality
```

30 of 45 characters. Renamed from the bare "Image Downloader" on 16 September 2026.

The old name was unwinnable: a different extension is published under that exact
name and outranks us, and every competitor in the top ten appends a
differentiator ("Imageye", "Bulk", "Pro", "Grabit", "ImgHunt"). We were the only
bare generic name, which meant no distinguishing word and no extra keyword
surface.

"Best Quality" was chosen because no competitor uses it, and because it is
already the product's own vocabulary: the card badge reads "Best", the context
menu reads "Download best quality", and the amber card in the icon is the best
version. Two words that read as a phrase, which matters after a keyword spam
rejection.

Ruled out: "Original Size Image Downloader" (taken verbatim), anything with
"Full" or "HD" (both occupied lanes).

Because the title comes from the package, renaming requires a new upload. The
version was bumped 2.0.0 -> 2.0.1 for this.

**Superseded on 21 December 2026.** 2.0.1 was never uploaded, so the store
served 2.0.0 under the bare name for three months. The rename now rides along
with a real feature as **2.1.0** (product-page extraction). That is the better
trade: one review cycle buys both, and a rename on its own was never worth a
submission.

---

## Summary (132 char limit, pulled from manifest)

```
Find every image on a page, group duplicate sizes, and download the highest-quality original.
```

Already correct. No change needed.

---

## Description

**Paste the whole code block below into the Description field, replacing what is
there now.**

The temporary "WHAT'S NEW IN 2.0" block was removed on 15 September 2026, a month
after 2.0 shipped. It had served returning users and was taking up the opening
lines, which are the ones shown in search results and above the fold. What remains
is the permanent description.

```
Image Downloader finds images on a page, groups different versions of the same image together, and helps you download the highest-quality version available.
Instead of showing every thumbnail and resized copy as a separate result, it identifies related versions and presents the best available image.
HOW IT WORKS
Click the toolbar icon and the side panel opens beside the current page.
The page is scanned automatically, and detected images appear in a thumbnail grid with their dimensions, format, and file size.
As a page loads more content, the panel can update with newly detected images. A manual Rescan option is also available.
If a page provides the same picture at several resolutions, Image Downloader groups those versions into one result and identifies the largest available version.
WHAT IT FINDS
Image Downloader can detect standard page images, responsive images, lazy-loaded images, CSS background images, inline graphics, full-size images linked from thumbnails, social preview images, and images added dynamically after the page loads.
FEATURES

* Automatic duplicate grouping and best-version detection
* Live image grid with manual Rescan
* Search by filename, URL, domain, or alt text
* Filter by dimensions, format, orientation, and type
* Sort by dimensions, file size, or page order
* Multi-select, Select All, Invert Selection, and Shift-click ranges
* Pick Mode for selecting images directly on the page
* Right-click actions for downloading images and choosing the best available version
* Optional local image conversion
* Optional ZIP downloads for batches of images
* Smart filenames generated from alt text and page context
* File extensions matched to the image's actual contents
* Tracking pixels, spacers, and very small icons hidden by default
* Light and dark mode

Image conversion and ZIP creation happen locally in your browser.
PERMISSIONS, IN PLAIN ENGLISH
Image Downloader requests no access to your websites when you install it.
By default, it uses Chrome's temporary page-access permission, which allows it to read the current page only after you click the extension's toolbar icon.
That temporary access can end when you navigate away or switch tabs.
If you want the side panel to continue working automatically while you browse, you can choose "Scan every page automatically." This grants broader site access.
That permission is used to:

1. Keep the side panel working while you switch tabs and follow links.
2. Read image data when you choose to convert images or package a batch into a ZIP.
3. Verify an image's actual file type so downloaded files use the correct extension.

Granting this permission is optional. Without it, you can still open Image Downloader manually on a page and use its core scanning and downloading features.
There is no background scanning of unrelated websites.
You can revoke site access at any time from Chrome's extension permissions.
PRIVACY
Everything happens inside your browser.
There is no account, sign-in, analytics, tracking, external server processing, or remote code.
Page URLs, image URLs, and image data are not transmitted to an external service.
Image conversion and ZIP packaging are performed locally in your browser.
```

### Proposed additions for 2.1.0 (your call)

The description above is your own copy, and it passed review. These two
additions describe product-page extraction without naming a single file format,
which is what the Keyword Spam rejection was about. Drop them if you would
rather not touch copy that already cleared.

Add one line to the FEATURES list:

```
* Product page detection, with photos saved in the store's own gallery order
```

And this paragraph after the HOW IT WORKS block:

```
PRODUCT PAGES
On a product page, Image Downloader reads the product details the site already publishes for search engines, and offers to save that product's photos as one set.
Photos are numbered in the order the store presents them and saved at the largest version the page offers, alongside a small text file recording the product title, its identifiers, and the address each photo came from.
Related products and recommendations are not included.
```

---

## Privacy tab (required before you can submit)

### Single purpose

```
Image Downloader lets a user find the images on the web page they are viewing and save
them to their computer, choosing the highest-resolution version of each image.
```

### Permission justifications

**activeTab**
```
Used to read the current page when the user opens the extension from the toolbar icon.
This is the fallback path for users who restrict the extension's site access in Chrome,
so it keeps working on a per-click basis.
```

**optional host permissions (http://*/*, https://*/*)**
```
This is declared as an optional host permission. It is not granted at install and is
never requested automatically. The side panel shows a single "Scan every page
automatically" button which the user may accept or ignore, and the extension is fully
functional without it.

When granted it is used for three things. First, the side panel continues reading the
page as the user switches tabs and navigates, instead of being empty on every new page,
because activeTab is revoked on navigation. Second, converting an image to JPG/PNG/WebP
and packaging images into a ZIP both require reading the image data, which is a
cross-origin read because images are usually served from a CDN. Third, the extension
reads the first bytes of an image to detect its real format, so a file served as AVIF
from a .jpg address is saved with the correct extension.

Pages are read only while the side panel is open. There is no background scanning and
no registered content script. No data leaves the browser.
```

**scripting**
```
Used to inject the image-scanning content script into the page the user is viewing when
the side panel is open. No script is registered to run in the background.
```

**downloads**
```
Used to save the selected images to the user's computer via chrome.downloads.
```

**contextMenus**
```
Used to add a right-click menu on images with four actions: download image, download
best quality, download as JPG, download as PNG.
```

**sidePanel**
```
The extension's entire user interface is a side panel.
```

**storage**
```
Used to remember the user's own preferences: minimum image size, grouping and filter
toggles, sort order, output format, quality, filename style and download folder. No
browsing data is stored.
```

### Test instructions

The dashboard scopes this field to login, authentication and required setup. This
extension has none, so it is optional. Filling it anyway costs nothing and points
the reviewer straight at the one flow that is easy to miss. The detailed rationale
already lives in the permission justifications above, so keep this short.

```
No login, authentication, test account or setup is required. The extension is
fully functional immediately after installation and no feature is gated behind
an account.

Core flow: open any image-heavy page, click the Image Downloader toolbar icon,
and the side panel lists the images found. Cards labelled "N versions" are
grouped duplicates; clicking that link shows every size the page offers for that
one picture, with the chosen one marked "Best".

One flow is easy to miss. The extension has no host access at install and reads a
page only after its toolbar icon is clicked. The optional "Scan every page
automatically" button, which is the only place in the codebase that calls
chrome.permissions.request, appears in the side panel when you open the panel and
then switch to a tab you have not clicked the icon on. Declining it leaves the
extension fully functional.

The full source for this version is public:
https://github.com/mulukenermiasdata-boop/image-downloader
```

### Remote code

```
No, I am not using remote code.
```

Every file that runs is bundled in the package. There is no eval, no remotely hosted
script, no CDN, and the extension declares a strict CSP of `script-src 'self'`.

### Data usage

Tick nothing. Then confirm all three declarations:

- Not being sold to third parties
- Not being used or transferred for purposes unrelated to the single purpose
- Not being used or transferred to determine creditworthiness or for lending

---

## Promo video (YouTube)

### Title

```
Image Downloader for Chrome: Find Every Image, Save the Best
```

Alternates:

```
Stop Saving Thumbnails: Image Downloader for Chrome
Image Downloader for Chrome: Get the Full-Size Original
```

Keep the extension name in the title. People searching the store name are the
audience most likely to install.

### Description

```
Most image downloaders hand you the 150-pixel thumbnail while the 2400-pixel
original is sitting right there in the page. Image Downloader finds every
version a page offers and saves the best one.

Click the toolbar icon and a side panel opens beside the page. It scans
automatically and shows every image with its real dimensions, format and file
size. When a page serves the same picture at four sizes, you get one card that
reads "4 versions found, 2400 x 2400" instead of four confusing entries. Press
Download and you get the 2400 pixel file.

WHAT IT FINDS
- Ordinary images, responsive srcset and picture sources
- Lazy-loaded images and CSS background images
- Inline SVG, and the full-size original linked behind a thumbnail
- Open Graph images, and images added after the page finished loading
- JPG, PNG, WebP, AVIF, GIF and SVG

ALSO INCLUDED
- Search and filter by size, format, orientation and type
- Multi-select, select all, invert selection
- Pick Mode: click images directly on the page to select them
- Right-click menu, including "Download best quality"
- Optional conversion to JPG, PNG or WebP, done locally on your machine
- Optional ZIP download for a whole batch
- Honest file extensions: a .jpg address serving AVIF is saved as .avif

Everything runs inside your browser. No account, no analytics, no servers and
no remote code. Image data never leaves your machine.

Install free from the Chrome Web Store:
[STORE LINK]

CHAPTERS
0:00 The problem with image downloaders
0:00 Scanning a page
0:00 Grouped versions and best quality
0:00 Filters, search and Pick Mode
0:00 Downloading
```

Fill in the chapter timestamps once the video is cut, or delete the chapter
block. YouTube only renders chapters if the first one is 0:00 and there are at
least three of them.

### Tags

```
image downloader, chrome extension, download images, save images, bulk image
download, full size images, webp, avif, image grabber
```

### Notes

- Keep it under 60 seconds. Store visitors are deciding, not learning.
- The video must show this extension actually running. A video of something
  else is a listing mismatch and a rejection risk.
- Set it to Public or Unlisted. Private videos will not play on the listing.
- No music with a copyright claim, or the video can be blocked in some regions
  and the listing embed breaks.

---

## Asset checklist

| Asset | Status | Spec |
|---|---|---|
| Store icon | **replace** with the new `icons/icon128.png` | 128x128, artwork inset ~16px |
| Screenshot | **REQUIRED, missing** | 1280x800 or 640x400, 24-bit PNG (no alpha) or JPEG |
| Small promo tile | optional | 440x280 |
| Marquee promo tile | optional, needed for featuring | 1400x560 |
| Promo video | present | must show this extension actually running |
| Support URL | empty | strongly recommended |

### Screenshot notes

The screen recording is not usable as-is. It shows a username, an account credit
balance, around forty open tabs and a "Finish update" button. Capture fresh in a clean
Chrome profile with only this extension installed, on a neutral image-heavy page.

Good shots, in order of value:

1. The side panel next to a gallery, showing a card with the "Best" badge and
   "4 versions found". That is the whole product in one image.
2. The filter panel open, showing size and format controls.
3. The versions sheet for one image, listing every size found.
4. Pick Mode active, with the blue outline over an image on the page.
5. The download options sheet.

Export as PNG, then flatten to 24-bit (no alpha) or the upload is rejected.
