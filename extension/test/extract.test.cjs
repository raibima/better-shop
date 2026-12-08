// Unit tests for src/extract.js. Run: node --test test/
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');
const extract = require('../src/extract.js');

const html = fs.readFileSync(path.join(__dirname, 'fixture-search.html'), 'utf8').replace(/<script>[\s\S]*?<\/script>/, '');

test('getQuery reads the keyword on search pages only', () => {
  assert.equal(extract.getQuery('https://shopee.co.id/search?keyword=laptop%20asus&page=0'), 'laptop asus');
  assert.equal(extract.getQuery('https://shopee.co.id/search?keyword='), '');
  assert.equal(extract.getQuery('https://shopee.co.id/Laptop-i.1.2'), '');
});

test('itemIdFromHref supports both product URL forms', () => {
  assert.equal(extract.itemIdFromHref('/Laptop-ASUS-i.111.1001?sp_atk=x'), '111.1001');
  assert.equal(extract.itemIdFromHref('https://shopee.co.id/product/333/3003'), '333.3003');
  assert.equal(extract.itemIdFromHref('/mall'), null);
});

test('findCards reads id, title, price and details from each card', () => {
  const { document } = new JSDOM(html).window;
  const cards = extract.findCards(document);
  assert.deepEqual(
    cards.map((c) => c.item),
    [
      {
        id: '111.1001',
        title: 'Laptop ASUS Vivobook 14 Intel i5 RAM 8GB',
        price: 'Rp 7.499.000',
        details: '10RB+ terjual | Jakarta Barat',
      },
      { id: '222.2002', title: 'Stiker Keyboard Huruf Arab', price: 'Rp15.000', details: 'Bandung' },
      { id: '333.3003', title: 'Lenovo IdeaPad Slim 3 laptop 15 inch', price: 'Rp6.200.000 - Rp6.900.000', details: undefined },
    ],
  );
  assert.ok(cards[0].card.matches('li.shopee-search-item-result__item'));
});
