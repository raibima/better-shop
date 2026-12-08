// Reads product cards from a Shopee search result page.
// Shopee uses generated CSS class names that change often, so this code does not
// depend on them. It finds product links by their URL pattern, then reads the card text.
(function (root) {
  // Product URLs look like "/Some-Product-Name-i.123456.7890123" or "/product/123456/7890123".
  const PRODUCT_HREF = /-i\.(\d+)\.(\d+)|\/product\/(\d+)\/(\d+)/;
  // Card lines with no value for the model: "Rp", bare numbers, discounts, ratings, "Ad", "Produk Serupa".
  const NOISE = /^(?:Rp|Ad|Iklan|Produk Serupa|Find Similar|[-+]?[\d.,]+%?)$/i;
  const PRICE = /Rp\s?[\d.,]+(?:\s?[-–]\s?(?:Rp\s?)?[\d.,]+)?/i;

  /** The search query from a Shopee URL, or "" when the page is not a search page. */
  function getQuery(href) {
    const url = new URL(href);
    if (!url.pathname.startsWith('/search')) return '';
    return (url.searchParams.get('keyword') || '').trim();
  }

  /** The item ID ("shopId.itemId") from a product link, or null. */
  function itemIdFromHref(href) {
    const m = PRODUCT_HREF.exec(href || '');
    if (!m) return null;
    return m[1] ? `${m[1]}.${m[2]}` : `${m[3]}.${m[4]}`;
  }

  /** The card element for a product link: the result list item, or the link itself. */
  function cardFor(link) {
    return (
      link.closest('li.shopee-search-item-result__item') ||
      link.closest('[data-sqe="item"]') ||
      link.closest('li') ||
      link
    );
  }

  function textLines(el) {
    // innerText respects layout. Without layout (for example in jsdom), use one line per text node.
    let raw = typeof el.innerText === 'string' ? el.innerText : '';
    if (!raw.trim()) {
      const doc = el.ownerDocument;
      const walker = doc.createTreeWalker(el, 4 /* NodeFilter.SHOW_TEXT */);
      const parts = [];
      for (let n = walker.nextNode(); n; n = walker.nextNode()) parts.push(n.nodeValue);
      raw = parts.join('\n');
    }
    return raw
      .split(/\n+/)
      .map((s) => s.replace(/\s+/g, ' ').trim())
      .filter(Boolean);
  }

  /** Read one card. Returns { id, title, price, details } or null when it is not a product card. */
  function readCard(card, link) {
    const id = itemIdFromHref(link.getAttribute('href'));
    if (!id) return null;

    const lines = textLines(card);
    const nameEl = card.querySelector('[data-sqe="name"]');
    let title = nameEl ? textLines(nameEl)[0] || '' : '';
    if (!title) {
      // On Shopee, the product image alt text is the full product title.
      const img = card.querySelector('img[alt]');
      const alt = img ? img.getAttribute('alt').replace(/\s+/g, ' ').trim() : '';
      if (alt.length >= 8) title = alt;
    }
    if (!title) {
      // Use the longest line that is not a price.
      title = lines.filter((l) => !PRICE.test(l)).sort((a, b) => b.length - a.length)[0] || '';
    }
    if (!title) return null;

    // Shopee shows "Rp" and the number on different lines. Join them, then take the first price.
    const priceMatch = PRICE.exec(lines.join(' '));
    const price = priceMatch ? priceMatch[0] : '';
    const details = lines
      .filter((l) => l !== title && !NOISE.test(l) && !PRICE.test(l) && !(price && price.includes(l)))
      .join(' | ')
      .slice(0, 500);

    return { id, title: title.slice(0, 300), price: price || undefined, details: details || undefined };
  }

  /**
   * Find all product cards in a document or element. Returns [{ id, card, item }].
   * When the main result grid exists, only its cards are used (not the shop banners above it).
   */
  function findCards(scope) {
    const seen = new Set();
    const out = [];
    const grid = 'li.shopee-search-item-result__item a[href]';
    const links = scope.querySelector(grid) ? scope.querySelectorAll(grid) : scope.querySelectorAll('a[href]');
    for (const link of links) {
      const id = itemIdFromHref(link.getAttribute('href'));
      if (!id || seen.has(id)) continue;
      const card = cardFor(link);
      const item = readCard(card, link);
      if (!item) continue;
      seen.add(id);
      out.push({ id, card, item });
    }
    return out;
  }

  const api = { getQuery, itemIdFromHref, readCard, findCards };
  root.BetterShopExtract = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
