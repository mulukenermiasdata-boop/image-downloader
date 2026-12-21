/**
 * Product-page extraction.
 *
 * Deliberately NOT a collection of per-site scrapers. Every serious commerce
 * platform already publishes its product as structured data so Google Shopping
 * and rich results can read it — schema.org Product, as JSON-LD, microdata, or
 * Open Graph `product:` tags. Reading that standard covers Shopify,
 * WooCommerce, Magento, BigCommerce, Squarespace, Wix and most bespoke builds
 * with ONE implementation, and it keeps working when they redesign, because the
 * markup is maintained for Google's benefit rather than ours.
 *
 * The payoff specific to this extension: `image` in that data is the merchant's
 * own gallery, in the merchant's own order — but very often at a resized URL
 * (Shopify loves `_1024x1024.jpg`). Those URLs are fed back through the normal
 * identity grouping, so `matchProductImages` returns the merchant's ordering
 * pointing at the LARGEST variant of each photo the page offers.
 *
 * Pure functions, no DOM and no Chrome APIs: the content script gathers raw
 * source material, everything here is unit tested in test/run-tests.mjs.
 */
(function (global) {
  'use strict';
  const IMGDL = (global.IMGDL = global.IMGDL || {});
  if (IMGDL.product) return;
  const N = IMGDL.normalizer;

  /** A single JSON-LD block bigger than this is not worth parsing. */
  const MAX_LD_BYTES = 512 * 1024;
  /** Cycle and runaway protection while walking untrusted JSON. */
  const MAX_WALK_NODES = 5000;
  /** No real product gallery is longer than this. */
  const MAX_IMAGES = 60;

  const PRODUCT_TYPES = new Set(['product', 'productgroup', 'individualproduct', 'productmodel']);

  /**
   * Keys that hold OTHER products: upsells, "related items", category listings.
   * Never walked, which is what keeps a category page from reporting itself as
   * one product and a product page from dragging in its recommendations.
   */
  const FOREIGN_PRODUCT_KEYS = new Set([
    'issimilarto', 'isrelatedto', 'itemlistelement', 'isaccessoryorsparepartfor',
    'isconsumablefor', 'review', 'reviews', 'aggregaterating', 'seller',
    'manufacturer', 'brand', 'offers', 'additionalproperty'
  ]);

  /** Keys worth descending through to find the page's real product. */
  const CONTAINER_KEYS = ['@graph', 'mainentity', 'mainentityofpage', 'hasvariant', 'model'];

  const AVAILABILITY = {
    instock: 'in stock',
    instoreonly: 'in store only',
    outofstock: 'out of stock',
    onlineonly: 'online only',
    soldout: 'sold out',
    preorder: 'pre-order',
    presale: 'pre-sale',
    backorder: 'back-order',
    discontinued: 'discontinued',
    limitedavailability: 'limited availability'
  };

  /* ------------------------------------------------------------------ *
   * JSON-LD
   * ------------------------------------------------------------------ */

  /**
   * Parse one `<script type="application/ld+json">` body.
   * Malformed JSON-LD is extremely common in the wild, so a failure is normal
   * and returns an empty list rather than throwing.
   * @returns {object[]} top-level nodes (an array body is spread)
   */
  function parseLdJson(text) {
    if (typeof text !== 'string') return [];
    const trimmed = text.trim();
    if (!trimmed || trimmed.length > MAX_LD_BYTES) return [];
    let data;
    try {
      data = JSON.parse(trimmed);
    } catch (_) {
      // Some CMSes wrap the payload in an HTML comment or a CDATA section.
      const unwrapped = trimmed
        .replace(/^<!--+/, '').replace(/--+>$/, '')
        .replace(/^\/\*\s*<!\[CDATA\[\s*\*\//, '').replace(/\/\*\s*\]\]>\s*\*\/$/, '')
        .trim();
      if (unwrapped === trimmed) return [];
      try { data = JSON.parse(unwrapped); } catch (__) { return []; }
    }
    if (Array.isArray(data)) return data.filter(isObject);
    return isObject(data) ? [data] : [];
  }

  function isObject(value) {
    return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
  }

  /** `@type` may be absent, a string, or an array. Always compare lowercased. */
  function typesOf(node) {
    const raw = node && (node['@type'] != null ? node['@type'] : node.type);
    const list = Array.isArray(raw) ? raw : [raw];
    const out = [];
    for (const entry of list) {
      if (typeof entry !== 'string') continue;
      // "http://schema.org/Product" and "schema:Product" both occur.
      const name = entry.split(/[/#:]/).pop();
      if (name) out.push(name.toLowerCase());
    }
    return out;
  }

  function isProductNode(node) {
    return typesOf(node).some((type) => PRODUCT_TYPES.has(type));
  }

  /**
   * Walk the parsed JSON-LD and collect every node that describes THIS page's
   * product. Descends only through container keys (see CONTAINER_KEYS) so
   * related-product and category-listing graphs are never mistaken for the
   * page's own subject.
   */
  function collectProductNodes(nodes) {
    const found = [];
    const seen = new Set();
    let visited = 0;

    const walk = (node) => {
      if (!isObject(node) || visited++ > MAX_WALK_NODES || seen.has(node)) return;
      seen.add(node);
      if (isProductNode(node)) found.push(node);
      for (const key of Object.keys(node)) {
        if (!CONTAINER_KEYS.includes(key.toLowerCase())) continue;
        const value = node[key];
        if (Array.isArray(value)) value.forEach(walk);
        else walk(value);
      }
    };

    for (const node of Array.isArray(nodes) ? nodes : [nodes]) walk(node);
    return found;
  }

  /**
   * schema.org `image` is maddeningly polymorphic: a string, an array, an
   * ImageObject with `url` or `contentUrl`, or an array of those. Flatten it,
   * preserving the merchant's order and dropping duplicates.
   */
  function normalizeImageList(value, out) {
    const list = out || [];
    const push = (url) => {
      if (typeof url !== 'string') return;
      const trimmed = url.trim();
      if (!trimmed || list.includes(trimmed)) return;
      if (list.length < MAX_IMAGES) list.push(trimmed);
    };
    const visit = (entry, depth) => {
      if (depth > 4 || entry == null) return;
      if (typeof entry === 'string') { push(entry); return; }
      if (Array.isArray(entry)) { entry.forEach((item) => visit(item, depth + 1)); return; }
      if (!isObject(entry)) return;
      push(entry.url || entry.contentUrl || entry['@id'] || entry.src);
      if (entry.thumbnail) visit(entry.thumbnail, depth + 1);
    };
    visit(value, 0);
    return list;
  }

  /** Flatten `brand`, `manufacturer` etc., which may be a string or a node. */
  function nameOf(value) {
    if (typeof value === 'string') return value.trim();
    if (Array.isArray(value)) {
      for (const entry of value) {
        const name = nameOf(entry);
        if (name) return name;
      }
      return '';
    }
    if (isObject(value)) return String(value.name || value['@id'] || '').trim();
    return '';
  }

  /**
   * Pull price/currency/availability out of `offers`, which may be a single
   * Offer, an array, or an AggregateOffer carrying `lowPrice` instead.
   * The price is kept as the string the site published: reformatting a number
   * invites locale bugs for no benefit in an image tool.
   */
  function offerFrom(offers) {
    const result = { price: '', currency: '', availability: '' };
    const candidates = Array.isArray(offers) ? offers : [offers];
    for (const offer of candidates) {
      if (!isObject(offer)) continue;
      const price = offer.price != null ? offer.price
        : (offer.lowPrice != null ? offer.lowPrice : null);
      if (!result.price && price != null && price !== '') result.price = String(price).trim();
      if (!result.currency && offer.priceCurrency) result.currency = String(offer.priceCurrency).trim();
      if (!result.availability && offer.availability) {
        const token = String(offer.availability).split(/[/#:]/).pop().toLowerCase();
        result.availability = AVAILABILITY[token] || token;
      }
      // AggregateOffer nests the real offers one level down.
      if (!result.price && offer.offers) {
        const nested = offerFrom(offer.offers);
        if (nested.price) return Object.assign(result, nested);
      }
    }
    return result;
  }

  function cleanText(value, limit) {
    if (value == null) return '';
    const text = String(typeof value === 'object' ? nameOf(value) : value)
      .replace(/\s+/g, ' ')
      .trim();
    const max = limit || 2000;
    return text.length > max ? text.slice(0, max).trim() : text;
  }

  /** Normalize one schema.org Product node into our flat record. */
  function recordFromNode(node) {
    const offer = offerFrom(node.offers);
    return {
      title: cleanText(node.name, 300),
      description: cleanText(node.description),
      brand: cleanText(nameOf(node.brand), 120),
      sku: cleanText(node.sku || node.mpn, 120),
      gtin: cleanText(node.gtin13 || node.gtin12 || node.gtin8 || node.gtin || node.gtin14, 60),
      price: offer.price,
      currency: offer.currency,
      availability: offer.availability,
      images: normalizeImageList(node.image),
      variants: []
    };
  }

  /**
   * Build a product record from parsed JSON-LD nodes.
   * A ProductGroup wins over the individual variants it contains, because that
   * is the page's actual subject and the variants are its options.
   */
  function fromJsonLd(nodes) {
    const products = collectProductNodes(nodes);
    if (!products.length) return null;

    const group = products.find((node) => typesOf(node).includes('productgroup'));
    const primaryNode = group || pickPrimary(products);
    const record = recordFromNode(primaryNode);
    record.dataSource = 'json-ld';

    // Variants: either the ProductGroup's declared options, or the other
    // product nodes found inside it.
    const variantNodes = [];
    const hasVariant = primaryNode.hasVariant;
    for (const entry of Array.isArray(hasVariant) ? hasVariant : [hasVariant]) {
      if (isObject(entry) && isProductNode(entry)) variantNodes.push(entry);
    }
    for (const node of variantNodes) {
      const variant = recordFromNode(node);
      record.variants.push({
        name: variant.title,
        sku: variant.sku,
        price: variant.price,
        images: variant.images
      });
      // A variant photo the group itself did not list is still a product photo.
      normalizeImageList(variant.images, record.images);
    }

    if (!record.title && !record.images.length) return null;
    return record;
  }

  /** Most images wins; a node with a name beats a bare stub; else first seen. */
  function pickPrimary(products) {
    let best = products[0];
    let bestScore = -1;
    for (const node of products) {
      const images = normalizeImageList(node.image).length;
      const score = images * 2 + (node.name ? 1 : 0);
      if (score > bestScore) { bestScore = score; best = node; }
    }
    return best;
  }

  /* ------------------------------------------------------------------ *
   * Microdata + Open Graph fallbacks
   * ------------------------------------------------------------------ */

  /**
   * @param {{props: Object<string, string[]>}} item itemprop name -> values,
   *        gathered from an element whose itemtype is schema.org/Product.
   */
  function fromMicrodata(item) {
    if (!item || !isObject(item.props)) return null;
    const props = item.props;
    const first = (key) => {
      const values = props[key];
      return Array.isArray(values) && values.length ? values[0] : '';
    };
    const availabilityToken = String(first('availability')).split(/[/#:]/).pop().toLowerCase();
    const record = {
      title: cleanText(first('name'), 300),
      description: cleanText(first('description')),
      brand: cleanText(first('brand'), 120),
      sku: cleanText(first('sku') || first('mpn'), 120),
      gtin: cleanText(first('gtin13') || first('gtin12') || first('gtin'), 60),
      price: cleanText(first('price'), 40),
      currency: cleanText(first('priceCurrency'), 10),
      availability: AVAILABILITY[availabilityToken] || (availabilityToken || ''),
      images: normalizeImageList(props.image || []),
      variants: [],
      dataSource: 'microdata'
    };
    if (!record.title && !record.images.length) return null;
    return record;
  }

  /**
   * Open Graph `product:` tags. Weakest source: no SKU, and `og:image` is
   * usually just the single share image, so this mostly supplies a title when
   * nothing better exists.
   * @param {Object<string, string[]>} meta property/name -> contents
   */
  function fromMeta(meta) {
    if (!isObject(meta)) return null;
    const get = (key) => {
      const values = meta[key];
      return Array.isArray(values) && values.length ? values[0] : '';
    };
    const type = String(get('og:type')).toLowerCase();
    const isProduct = type === 'product' || type === 'og:product' || type === 'product.item';
    const price = get('product:price:amount') || get('og:price:amount');
    if (!isProduct && !price) return null;

    const availabilityToken = String(get('product:availability') || get('og:availability'))
      .replace(/\s+/g, '').toLowerCase();
    const record = {
      title: cleanText(get('og:title'), 300),
      description: cleanText(get('og:description')),
      brand: cleanText(get('product:brand') || get('og:brand'), 120),
      sku: cleanText(get('product:retailer_item_id'), 120),
      gtin: '',
      price: cleanText(price, 40),
      currency: cleanText(get('product:price:currency') || get('og:price:currency'), 10),
      availability: AVAILABILITY[availabilityToken] || (availabilityToken || ''),
      images: normalizeImageList(meta['og:image'] || []),
      variants: [],
      dataSource: 'open-graph'
    };
    if (!record.title && !record.images.length) return null;
    return record;
  }

  /**
   * Fill gaps in `primary` from the fallbacks. Never overwrites a value the
   * better source already supplied.
   *
   * The gallery is treated as ONE fact, not a bag to accumulate: a weaker
   * source's images are used only when the better source listed none at all.
   * Appending them instead puts the Open Graph share card — a marketing
   * banner, not a product photo — into the exported gallery, which a real
   * storefront page caught immediately.
   */
  function mergeProducts(primary, ...fallbacks) {
    const base = primary ? Object.assign({}, primary) : null;
    let result = base;
    for (const fallback of fallbacks) {
      if (!fallback) continue;
      if (!result) { result = Object.assign({}, fallback); continue; }
      for (const key of ['title', 'description', 'brand', 'sku', 'gtin', 'price', 'currency', 'availability']) {
        if (!result[key] && fallback[key]) result[key] = fallback[key];
      }
      if (!result.images || !result.images.length) {
        result.images = normalizeImageList(fallback.images);
      }
      if (!result.variants || !result.variants.length) result.variants = fallback.variants || [];
    }
    return result;
  }

  /**
   * The one entry point. Takes the raw material a content script can gather
   * without interpreting any of it.
   *
   * @param {{ldJson?: string[], microdata?: object[], meta?: Object<string,string[]>,
   *          pageUrl?: string, pageTitle?: string}} sources
   * @returns {object|null} null when the page is not a product page
   */
  function extractProduct(sources) {
    const input = sources || {};
    const nodes = [];
    for (const text of input.ldJson || []) {
      for (const node of parseLdJson(text)) nodes.push(node);
    }

    let microdata = null;
    for (const item of input.microdata || []) {
      microdata = mergeProducts(microdata, fromMicrodata(item));
    }

    const record = mergeProducts(fromJsonLd(nodes), microdata, fromMeta(input.meta));
    if (!record) return null;

    // Resolve against the page so the panel never has to think about it.
    if (input.pageUrl) {
      record.images = record.images
        .map((url) => N.absoluteUrl(url, input.pageUrl) || url)
        .filter((url, index, all) => all.indexOf(url) === index);
      for (const variant of record.variants) {
        variant.images = (variant.images || [])
          .map((url) => N.absoluteUrl(url, input.pageUrl) || url);
      }
    }

    if (!record.title && input.pageTitle) record.title = cleanText(input.pageTitle, 300);
    record.pageUrl = input.pageUrl || '';
    record.pageTitle = input.pageTitle || '';
    record.imageCount = record.images.length;
    return record;
  }

  /* ------------------------------------------------------------------ *
   * Tying the product gallery to what the scanner actually found
   * ------------------------------------------------------------------ */

  /**
   * Map the merchant's ordered gallery onto the scanner's groups, so each
   * entry points at the best version of that photo rather than the resized URL
   * the structured data happened to name.
   *
   * @param {object} product record from extractProduct
   * @param {object[]} groups groups from IMGDL.dedupe.groupCandidates
   * @returns {{matched: object[], unmatched: string[]}} matched entries carry
   *          {url, group, declaredUrl, upgraded}
   */
  function matchProductImages(product, groups) {
    const matched = [];
    const unmatched = [];
    if (!product || !Array.isArray(groups)) return { matched, unmatched };

    const byIdentity = new Map();
    const byUrl = new Map();
    for (const group of groups) {
      if (group.key && !byIdentity.has(group.key)) byIdentity.set(group.key, group);
      for (const member of group.candidates || []) {
        if (member.url && !byUrl.has(member.url)) byUrl.set(member.url, group);
      }
    }

    const used = new Set();
    for (const declaredUrl of product.images || []) {
      // Exact URL first: it is proof, where an identity key is an inference.
      let group = byUrl.get(declaredUrl);
      if (!group) {
        let identity = '';
        try { identity = N.identityKey(declaredUrl); } catch (_) { identity = ''; }
        if (identity) group = byIdentity.get(identity);
      }
      if (!group) { unmatched.push(declaredUrl); continue; }
      if (used.has(group.id)) continue; // two gallery entries, one picture
      used.add(group.id);
      matched.push({
        declaredUrl,
        url: group.url,
        group,
        upgraded: group.url !== declaredUrl
      });
    }
    return { matched, unmatched };
  }

  /* ------------------------------------------------------------------ *
   * Naming + manifest
   * ------------------------------------------------------------------ */

  /** Folder name for the exported package. */
  function productFolderName(product) {
    const F = IMGDL.filenames;
    const base = (product && (product.title || product.sku)) || 'product';
    return F.sanitize(F.slugify ? (F.slugify(base) || base) : base, 60);
  }

  /**
   * `01-black-hoodie.jpg`. Zero-padded to the gallery's width so the merchant's
   * ordering survives an alphabetical file listing, which is the whole point of
   * exporting an ordered gallery.
   */
  function productMediaName(product, index, total, extension) {
    const F = IMGDL.filenames;
    const width = String(Math.max(total || 1, 1)).length;
    const position = String(index + 1).padStart(Math.max(width, 2), '0');
    const base = (product && (product.title || product.sku)) || 'image';
    const slug = F.slugify ? (F.slugify(base) || 'image') : base;
    const ext = String(extension || 'jpg').replace(/^\./, '');
    return F.sanitizeFilename(position + '-' + slug + '.' + ext);
  }

  /**
   * The `product.json` written beside the images: enough for a migration
   * script to rebuild the listing, with every URL it came from preserved.
   */
  function productManifest(product, entries, options) {
    const opts = options || {};
    const manifest = {
      title: product.title || '',
      brand: product.brand || '',
      sku: product.sku || '',
      gtin: product.gtin || '',
      description: product.description || '',
      price: (product.price || product.currency)
        ? { amount: product.price || '', currency: product.currency || '' }
        : null,
      availability: product.availability || '',
      sourcePage: product.pageUrl || '',
      dataSource: product.dataSource || '',
      extractedAt: opts.now || new Date().toISOString(),
      images: (entries || []).map((entry) => ({
        file: entry.file,
        url: entry.url,
        declaredUrl: entry.declaredUrl || entry.url,
        width: entry.width || 0,
        height: entry.height || 0,
        format: entry.format || '',
        bytes: entry.bytes || 0,
        versionsFound: entry.versionsFound || 1
      }))
    };
    if (product.variants && product.variants.length) {
      manifest.variants = product.variants.map((variant) => ({
        name: variant.name || '',
        sku: variant.sku || '',
        price: variant.price || '',
        images: variant.images || []
      }));
    }
    if (opts.unmatched && opts.unmatched.length) manifest.unresolvedImages = opts.unmatched;
    return manifest;
  }

  IMGDL.product = {
    AVAILABILITY,
    collectProductNodes,
    extractProduct,
    fromJsonLd,
    fromMeta,
    fromMicrodata,
    matchProductImages,
    mergeProducts,
    normalizeImageList,
    offerFrom,
    parseLdJson,
    productFolderName,
    productManifest,
    productMediaName,
    typesOf
  };
})(typeof self !== 'undefined' ? self : globalThis);
