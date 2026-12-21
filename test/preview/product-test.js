/**
 * Assertions for the product-extraction path running against a real DOM:
 * src/content/scanner.js gathering the markup, src/utils/product-extractor.js
 * interpreting it, and src/utils/duplicate-detector.js resolving each gallery
 * entry to the best version the page offers.
 *
 * Results are printed on the page and exposed as window.__productResult.
 */
(function () {
  'use strict';
  const scanner = window.IMGDL.scanner;
  const D = window.IMGDL.dedupe;
  const P = window.IMGDL.product;
  const out = document.getElementById('out');

  const checks = [];
  const check = (label, condition, detail) =>
    checks.push({ label, pass: Boolean(condition), detail: detail || '' });

  window.addEventListener('load', () => setTimeout(run, 400));

  async function run() {
    const payload = await scanner.scan({ deep: true });

    /* --- the scanner gathered the raw markup ------------------------- */
    const sources = payload.productSources;
    check('scanner returns productSources', Boolean(sources));
    check('collects every ld+json block',
      sources && sources.ldJson.length === 3, sources ? `${sources.ldJson.length} blocks` : 'none');
    check('collects microdata props',
      sources && sources.microdata.length === 1 && sources.microdata[0].props.name,
      sources ? `${sources.microdata.length} item(s)` : 'none');
    check('lifts price out of the nested Offer scope',
      sources && sources.microdata[0].props.price &&
      sources.microdata[0].props.price[0] === '129.00',
      sources && sources.microdata[0].props.price
        ? sources.microdata[0].props.price[0] : 'missing');
    check('collects the product meta tags',
      sources && sources.meta['og:type'] && sources.meta['og:type'][0] === 'product');

    /* --- interpretation --------------------------------------------- */
    const product = P.extractProduct(Object.assign({}, sources, {
      pageUrl: location.href,
      pageTitle: document.title
    }));
    check('a product is recognised', Boolean(product));
    check('JSON-LD beats Open Graph for the title',
      product && product.title === 'Merino Wool Hoodie', product ? product.title : '');
    check('JSON-LD beats Open Graph for the price',
      product && product.price === '129.00' && product.currency === 'USD',
      product ? `${product.price} ${product.currency}` : '');
    check('sku from JSON-LD, not the OG fallback',
      product && product.sku === 'MWH-001', product ? product.sku : '');
    check('brand flattened from the Brand node',
      product && product.brand === 'Northfell', product ? product.brand : '');
    check('availability normalised',
      product && product.availability === 'in stock', product ? product.availability : '');
    check('upsell products are not the page subject',
      product && !/UPSELL/i.test(product.title + ' ' + product.images.join(' ')));
    check('breadcrumb products are not the page subject',
      product && !/BREADCRUMB/i.test(product.title));
    check('gallery is exactly the three declared photos',
      product && product.images.length === 3, product ? `${product.images.length}` : '');

    /* --- the point: merchant order, page's best resolution ----------- */
    const groups = D.groupCandidates(payload.candidates, { group: true, preferBest: true });
    const { matched, unmatched } = P.matchProductImages(product, groups);

    check('all three gallery entries matched a group',
      matched.length === 3, `${matched.length} matched, ${unmatched.length} unresolved`);
    check('entry 1 is the front photo, upgraded to 2048',
      matched[0] && /hoodie-front_2048x2048/.test(matched[0].url),
      matched[0] ? matched[0].url : '');
    check('entry 2 is the back photo, upgraded to 2048',
      matched[1] && /hoodie-back_2048x2048/.test(matched[1].url),
      matched[1] ? matched[1].url : '');
    check('entry 3 is the detail photo, upgraded to 2048',
      matched[2] && /hoodie-detail_2048x2048/.test(matched[2].url),
      matched[2] ? matched[2].url : '');
    check('merchant ordering is preserved, not re-sorted by size',
      matched.length === 3 &&
      /front/.test(matched[0].url) && /back/.test(matched[1].url) && /detail/.test(matched[2].url));
    check('every entry records the URL the merchant declared',
      matched.every((entry) => /_1024x1024/.test(entry.declaredUrl)));
    check('the site logo is not in the product gallery',
      !matched.some((entry) => /site-logo/.test(entry.url)));
    check('the payment banner is not in the product gallery',
      !matched.some((entry) => /payment-banner/.test(entry.url)));
    check('the social share image is not in the product gallery',
      !matched.some((entry) => /hoodie-social/.test(entry.url)));
    check('page furniture is still in the grid for manual download',
      payload.candidates.some((candidate) => /site-logo/.test(candidate.url)));
    check('measured dimensions confirm the upgrade',
      matched[0] && matched[0].group.width === 2048 && matched[0].group.height === 2048,
      matched[0] ? `${matched[0].group.width}x${matched[0].group.height}` : '');

    /* --- export naming ---------------------------------------------- */
    const names = matched.map((entry, i) =>
      P.productMediaName(product, i, matched.length, entry.group.format || 'jpg'));
    check('files are named in gallery order',
      names[0] === '01-merino-wool-hoodie.jpg' && names[2] === '03-merino-wool-hoodie.jpg',
      names.join(', '));

    const manifest = P.productManifest(product, matched.map((entry, i) => ({
      file: names[i], url: entry.url, declaredUrl: entry.declaredUrl,
      width: entry.group.width, height: entry.group.height,
      format: entry.group.format, bytes: entry.group.bytes,
      versionsFound: entry.group.versions
    })), { unmatched });
    check('manifest round-trips through JSON',
      JSON.parse(JSON.stringify(manifest)).images.length === 3);

    report();
  }

  function report() {
    const failed = checks.filter((entry) => !entry.pass);
    const lines = checks.map((entry) =>
      `<span class="${entry.pass ? 'pass' : 'fail'}">${entry.pass ? 'PASS' : 'FAIL'}</span> ` +
      `${entry.label}${entry.detail ? ` — ${entry.detail}` : ''}`);
    lines.push('');
    lines.push(`<strong>${checks.length - failed.length} passed, ${failed.length} failed</strong>`);
    out.innerHTML = lines.join('\n');
    window.__productResult = {
      total: checks.length,
      failed: failed.length,
      checks
    };
  }
})();
