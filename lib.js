// Pure logic: barcode handling, label data and phe estimates. No DOM, so Node can test it.
(function (root) {
  function validCheck(d) {
    if (!/^\d+$/.test(d)) return false;
    let sum = 0;
    for (let i = d.length - 2, w = 3; i >= 0; i--, w = 4 - w) sum += Number(d[i]) * w;
    return (10 - (sum % 10)) % 10 === Number(d[d.length - 1]);
  }

  // Short UPC-E codes (small packages) expand to a full UPC-A code.
  function expandUpcE(d) {
    if (!/^[01]\d{7}$/.test(d)) return null;
    const n = d[0], x = d.slice(1, 7), c = d[7], l = x[5];
    let body;
    if (l <= '2') body = x.slice(0, 2) + l + '0000' + x.slice(2, 5);
    else if (l === '3') body = x.slice(0, 3) + '00000' + x.slice(3, 5);
    else if (l === '4') body = x.slice(0, 4) + '00000' + x[4];
    else body = x.slice(0, 5) + '0000' + l;
    const full = n + body + c;
    return validCheck(full) ? full : null;
  }

  // One product must always give one key, however the scanner reports it.
  function normalizeCode(raw, format) {
    let d = String(raw || '').replace(/[\s-]/g, '');
    if (!/^\d+$/.test(d)) return null;
    if (d.length === 8) {
      if (format !== 'upc_e' && validCheck(d)) return d;
      d = expandUpcE(d);
      if (!d) return null;
    }
    if (d.length === 14 && d[0] === '0') d = d.slice(1);
    if (![12, 13].includes(d.length) || !validCheck(d)) return null;
    return d.padStart(13, '0');
  }

  const num = v => {
    if (v === null || v === undefined || String(v).trim() === '') return null;
    const n = Number(String(v).trim().replace(',', '.'));
    return Number.isFinite(n) && n >= 0 ? n : null;
  };
  const round = (n, places) => n === null ? null : Number(n.toFixed(places));

  // Database values are often back-calculated (0.99 for a label's 1 g). Undo that.
  const labelGrams = n => n !== null && n > 0.5 && Math.abs(n - Math.round(n)) <= 0.03 ? Math.round(n) : round(n, 2);

  // 'yes', 'no' or 'unknown'. Unknown is never reported as no.
  function aspartame(ingredients, additives) {
    const text = String(ingredients || '');
    const tags = additives || [];
    if (tags.some(t => /e(951|962)\b/i.test(t)) || /aspartame|phenylalanine|phenylketonuric|\be-?(951|962)\b/i.test(text)) return 'yes';
    return text.trim() ? 'no' : 'unknown';
  }

  function fromOpenFoodFacts(code, p) {
    const n = p.nutriments || {};
    const qty = num(p.serving_quantity);
    const unit = String(p.serving_quantity_unit || '').toLowerCase();
    const perServing = qty !== null && qty > 0;
    const pick = key => {
      if (!perServing) return num(n[key + '_100g']);
      const s = num(n[key + '_serving']), h = num(n[key + '_100g']);
      return s !== null ? s : h !== null ? h * qty / 100 : null;
    };
    const liquid = unit === 'ml' || /\bml\b/i.test(p.serving_size || '') && !/\d\s*g\b/i.test(p.serving_size || '');
    return {
      code,
      name: String(p.product_name || '').trim(),
      brand: String(p.brands || '').split(',')[0].trim(),
      type: 'Food',
      protein: labelGrams(pick('proteins')),
      calories: round(pick('energy-kcal'), 0),
      serving: perServing ? String(p.serving_size || qty + ' ' + (unit || 'g')).trim() : liquid ? '100 ml' : '100 g',
      weight: perServing ? round(qty, 1) : 100,
      liquid,
      aspartame: aspartame(p.ingredients_text, p.additives_tags),
      source: 'openfoodfacts'
    };
  }

  // Labels round protein to the nearest gram, so a figure stands for a range.
  function estimatePhe(protein, ratio) {
    const p = num(protein), r = num(ratio);
    if (p === null || !r) return null;
    const half = Number.isInteger(p) ? 0.5 : 0;
    return { mid: Math.round(p * r), low: Math.round(Math.max(0, p - half) * r), high: Math.round((p + half) * r) };
  }

  function warnings(f, ratio) {
    const out = [], p = num(f.protein);
    if (f.aspartame === 'yes') out.push({ level: 'stop', text: 'Contains aspartame or added phenylalanine. An estimate from protein misses that phe, so none is shown. Flok\u2019s own estimate would likely miss it too. Ask your clinic before using it.' });
    if (f.aspartame === 'unknown') out.push({ level: 'warn', text: 'No ingredient list on file. Check the package for aspartame.' });
    if (p === null) out.push({ level: 'warn', text: 'Protein is missing. Type it in from the package.' });
    else if (p < 1) out.push({ level: 'warn', text: 'Low protein on a label is rounded. ' + (p === 0 ? '\u201c0 g\u201d can be almost 0.5 g' : 'The true amount can differ') + (p === 0 ? ', about ' + Math.round(0.5 * ratio) + ' mg phe per serving' : '') + '. Several servings can add up.' });
    if (f.liquid) out.push({ level: 'warn', text: 'The serving is measured in ml, not grams. Check the weight before you enter it.' });
    return out;
  }

  const api = { validCheck, expandUpcE, normalizeCode, num, aspartame, fromOpenFoodFacts, estimatePhe, warnings };
  if (typeof module !== 'undefined') module.exports = api; else root.Lib = api;
})(this);
