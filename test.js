const test = require('node:test'), a = require('node:assert/strict'), L = require('./lib.js');
test('barcodes normalise to one key', () => {
  a.equal(L.normalizeCode('016000275287'), '0016000275287');
  a.equal(L.normalizeCode('0016000275287'), '0016000275287');
  a.equal(L.normalizeCode('016000275288'), null);
  a.equal(L.normalizeCode('04252614', 'upc_e'), '0042100005264');
  a.equal(L.normalizeCode('96385074'), '96385074');
  a.equal(L.normalizeCode('hello'), null);
});
test('missing protein stays missing, never zero', () => {
  const f = L.fromOpenFoodFacts('x', { product_name: 'A', serving_quantity: 30, nutriments: {} });
  a.equal(f.protein, null); a.equal(L.estimatePhe(f.protein, 50), null);
  a.ok(L.warnings(f, 50).some(w => /Protein is missing/.test(w.text)));
});
test('serving values, scaling and 100 g fallback', () => {
  a.equal(L.fromOpenFoodFacts('x', { serving_quantity: '39', nutriments: { proteins_serving: 3, proteins_100g: 7.7 } }).protein, 3);
  a.equal(L.fromOpenFoodFacts('x', { serving_quantity: 50, nutriments: { proteins_100g: 8 } }).protein, 4);
  const f = L.fromOpenFoodFacts('x', { nutriments: { proteins_100g: 8, proteins_serving: 2 } });
  a.equal(f.protein, 8); a.equal(f.weight, 100);
});
test('phe estimate covers label rounding', () => {
  a.deepEqual(L.estimatePhe(3, 50), { mid: 150, low: 125, high: 175 });
  a.deepEqual(L.estimatePhe(0, 50), { mid: 0, low: 0, high: 25 });
  a.deepEqual(L.estimatePhe('0,4', 50), { mid: 20, low: 20, high: 20 });
  a.equal(L.estimatePhe('', 50), null); a.equal(L.estimatePhe(-1, 50), null);
});
test('aspartame: yes, no, unknown', () => {
  a.equal(L.aspartame('water, Aspartame', []), 'yes');
  a.equal(L.aspartame('', ['en:e951']), 'yes');
  a.equal(L.aspartame('sweetener (E951)', []), 'yes');
  a.equal(L.aspartame('oats, salt', ['en:e340']), 'no');
  a.equal(L.aspartame('', []), 'unknown');
});
test('back-calculated protein returns to the label figure', () => {
  const g = v => L.fromOpenFoodFacts('x', { serving_quantity: 28.3, nutriments: { proteins_serving: v } }).protein;
  a.equal(g(0.99), 1); a.equal(g(2.98), 3); a.equal(g(0.01), 0.01); a.equal(g(1.4), 1.4);
  a.deepEqual(L.estimatePhe(g(0.99), 50), { mid: 50, low: 25, high: 75 });
});
