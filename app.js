{
const $ = id => document.getElementById(id);
const KEY = 'phe-scanner-v1';
const ZXING = { src: 'https://cdn.jsdelivr.net/npm/@zxing/library@0.21.3/umd/index.min.js', integrity: 'sha256-18yPad1wvc86wAya5XK/KsufQTK6N5xy34QuTbkYZS0=' };
const FORMATS = ['ean_13', 'ean_8', 'upc_a', 'upc_e'];
// Same order as Flok's Create Food screen.
const FIELDS = [['name', 'Name'], ['brand', 'Brand'], ['type', 'Type (Food, Formula or Supplement)'], ['protein', 'Protein (g)', 1], ['phe', 'Phenylalanine (mg)', 1], ['calories', 'Calories', 1], ['serving', 'Serving'], ['weight', 'Weight (g)', 1]];

let state = { ratio: 50, foods: {} };
let current = null, lookupId = 0, stream = null, scanId = 0, removed = null, toastTimer;

function clean(data) {
  const out = { ratio: Lib.num(data && data.ratio) || 50, foods: {} };
  for (const [id, f] of Object.entries((data && data.foods) || {})) {
    if (!f || typeof f !== 'object' || typeof f.name !== 'string') continue;
    const c = { id, code: typeof f.code === 'string' ? f.code : '', source: String(f.source || 'typed'), liquid: !!f.liquid, pheManual: !!f.pheManual, checked: !!f.checked, inFlok: !!f.inFlok, aspartame: ['yes', 'no'].includes(f.aspartame) ? f.aspartame : 'unknown' };
    for (const [k] of FIELDS) c[k] = f[k] === null || f[k] === undefined ? '' : String(f[k]);
    Object.defineProperty(out.foods, id, { value: c, enumerable: true, configurable: true, writable: true });
  }
  return out;
}
try { state = clean(JSON.parse(localStorage.getItem(KEY))); } catch { say('Saved foods could not be read on this phone.'); }

function save() {
  try { localStorage.setItem(KEY, JSON.stringify(state)); return true; }
  catch { say('This browser would not save the food. Check that you are not in a private tab.'); return false; }
}
function say(text) { $('status').textContent = text; }
function toast(text, undo) {
  $('toast').firstElementChild.textContent = text;
  $('undo').hidden = !undo; $('toast').hidden = false;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { $('toast').hidden = true; removed = null; }, undo ? 7000 : 2500);
}

// Food card
$('fields').innerHTML = FIELDS.map(([k, label, n]) => `<div class="field"><label for="f-${k}"><span>${label}</span></label><div class="row"><input id="f-${k}"${n ? ' inputmode="decimal"' : ''}><button type="button" data-copy="${k}" aria-label="Copy ${label}">Copy</button></div></div>`).join('');

function show(food, origin) {
  current = food;
  for (const [k] of FIELDS) $('f-' + k).value = food[k] ?? '';
  $('checked').checked = !!food.checked; $('inFlok').checked = !!food.inFlok;
  $('origin').textContent = origin + (food.code ? ' Barcode ' + food.code + '.' : '');
  $('card').hidden = false;
  refresh();
  $('card').scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion:reduce)').matches ? 'auto' : 'smooth' });
  $('cardTitle').focus({ preventScroll: true });
}
function refresh() {
  if (!current) return;
  const protein = $('f-protein').value, est = Lib.estimatePhe(protein, state.ratio), sweet = current.aspartame === 'yes';
  if (!current.pheManual) $('f-phe').value = est && !sweet ? est.mid : '';
  const list = Lib.warnings({ protein, aspartame: $('checked').checked && !sweet ? 'no' : current.aspartame, liquid: current.liquid }, state.ratio);
  $('warnings').replaceChildren(...list.map(w => { const p = document.createElement('p'); p.className = 'note ' + w.level; p.textContent = w.text; return p; }));
  $('f-protein').classList.toggle('need', Lib.num(protein) === null);
  $('estimate').textContent = current.pheManual ? 'Phe is the number you entered. Clear it to go back to an estimate.'
    : est && !sweet ? `Phe is an estimate at ${state.ratio} mg per gram of protein. ` + (est.low !== est.high ? `Label rounding alone puts it between ${est.low} and ${est.high} mg. ` : '') + 'Protein, phe and calories are all for the serving weight above.'
    : 'Protein, phe and calories are all for the serving weight above.';
}
$('food').addEventListener('input', e => {
  if (e.target.id === 'f-phe') current.pheManual = e.target.value.trim() !== '';
  if (e.target.id !== 'f-phe' || current.pheManual) refresh();
});
$('f-phe').addEventListener('blur', refresh);
$('fields').addEventListener('click', async e => {
  const b = e.target.closest('[data-copy]'); if (!b) return;
  const input = $('f-' + b.dataset.copy);
  if (!input.value) return toast('That box is empty');
  try { await navigator.clipboard.writeText(input.value); } catch { input.select(); return toast('Press and hold the number to copy it'); }
  b.textContent = 'Copied'; setTimeout(() => { b.textContent = 'Copy'; }, 1500);
});
$('food').addEventListener('submit', e => {
  e.preventDefault();
  if (!$('f-name').value.trim()) { $('f-name').focus(); return toast('Give the food a name first'); }
  for (const [k, , n] of FIELDS) if (n && $('f-' + k).value.trim() && Lib.num($('f-' + k).value) === null) { $('f-' + k).focus(); return toast('That needs to be a number'); }
  const food = { ...current, checked: $('checked').checked, inFlok: $('inFlok').checked };
  for (const [k] of FIELDS) food[k] = $('f-' + k).value.trim();
  food.id = current.id || current.code || 'own-' + Date.now();
  state.foods[food.id] = food;
  if (!save()) return toast('Not saved');
  current = food; draw(); toast('Saved');
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
});
$('close').onclick = () => { $('card').hidden = true; current = null; };
$('blank').onclick = () => { lookupId++; show({ type: 'Food', aspartame: 'unknown', source: 'typed' }, 'Fill this in from the package.'); };

// Lookup
async function lookup(raw, format) {
  const code = Lib.normalizeCode(raw, format), id = ++lookupId;
  if (!code) return say('That barcode number is not complete or has a typo.');
  if (state.foods[code]) { say('Already in your foods.'); return show({ ...state.foods[code] }, 'From your saved foods.'); }
  say('Looking up ' + code + '…');
  $('card').hidden = true; current = null;
  const empty = { code, type: 'Food', aspartame: 'unknown', source: 'typed' };
  const abort = new AbortController(), timer = setTimeout(() => abort.abort(), 15000);
  try {
    const r = await fetch(`https://world.openfoodfacts.org/api/v2/product/${code}.json?fields=product_name,brands,serving_size,serving_quantity,serving_quantity_unit,nutriments,additives_tags,ingredients_text`, { signal: abort.signal });
    if (!r.ok && r.status !== 404) throw new Error(r.status);
    const data = await r.json();
    if (id !== lookupId) return;
    if (!data.product) { say('Not in the food database.'); return show(empty, 'Type it in from the package once and it will be here next time.'); }
    say('Found it.');
    show(Lib.fromOpenFoodFacts(code, data.product), 'From Open Food Facts.');
  } catch {
    if (id !== lookupId) return;
    say('The lookup did not go through. Try again, or type it in below.');
    show(empty, 'No product details loaded.');
  } finally { clearTimeout(timer); }
}
$('codeForm').addEventListener('submit', e => { e.preventDefault(); stop(); lookup($('code').value); });

// Scanning: Chrome's own detector, or ZXing where there is none.
let detector;
function getDetector() { return detector ||= makeDetector().catch(e => { detector = null; throw e; }); }
async function makeDetector() {
  if ('BarcodeDetector' in window) {
    const has = await BarcodeDetector.getSupportedFormats().catch(() => []);
    if (FORMATS.every(f => has.includes(f))) {
      const d = new BarcodeDetector({ formats: FORMATS });
      return async src => { const [hit] = await d.detect(src); return hit ? { code: hit.rawValue, format: hit.format } : null; };
    }
  }
  await new Promise((ok, no) => { const s = document.createElement('script'); Object.assign(s, { ...ZXING, crossOrigin: 'anonymous', onload: ok, onerror: () => { s.remove(); no(new Error('library')); } }); document.head.append(s); });
  const Z = window.ZXing, B = Z.BarcodeFormat, reader = new Z.MultiFormatReader(), canvas = document.createElement('canvas');
  reader.setHints(new Map([[Z.DecodeHintType.POSSIBLE_FORMATS, [B.EAN_13, B.EAN_8, B.UPC_A, B.UPC_E]], [Z.DecodeHintType.TRY_HARDER, true]]));
  return async src => {
    const w = src.videoWidth || src.width, h = src.videoHeight || src.height, k = Math.min(1, 1280 / Math.max(w, h));
    if (!w) return null;
    canvas.width = w * k; canvas.height = h * k;
    canvas.getContext('2d', { willReadFrequently: true }).drawImage(src, 0, 0, canvas.width, canvas.height);
    try {
      const hit = reader.decodeWithState(new Z.BinaryBitmap(new Z.HybridBinarizer(new Z.HTMLCanvasElementLuminanceSource(canvas))));
      return { code: hit.getText(), format: hit.getBarcodeFormat() === B.UPC_E ? 'upc_e' : '' };
    } catch { return null; }
  };
}

function stop() {
  scanId++;
  if (stream) stream.getTracks().forEach(t => t.stop());
  stream = null; $('video').srcObject = null; $('video').hidden = true; $('bars').removeAttribute('hidden');
  $('torch').hidden = true; $('scan').textContent = 'Scan a barcode';
}
async function start() {
  const id = ++scanId;
  $('scan').textContent = 'Stop scanning'; say('Starting the camera…');
  let s;
  try {
    s = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment', width: { ideal: 1280 }, height: { ideal: 720 } } });
    if (id !== scanId) return s.getTracks().forEach(t => t.stop());
    stream = s; $('video').srcObject = s; $('video').hidden = false; $('bars').setAttribute('hidden', '');
    await $('video').play();
  } catch (e) {
    if (id !== scanId) return;
    stop();
    return say(e.name === 'NotAllowedError' ? 'Camera access is off. Allow it in Chrome’s site settings, or type the number.' : 'The camera would not start. Type the number or use a photo.');
  }
  const track = s.getVideoTracks()[0], caps = track.getCapabilities ? track.getCapabilities() : {};
  if (caps.torch) { let on = false; $('torch').hidden = false; $('torch').onclick = () => track.applyConstraints({ advanced: [{ torch: on = !on }] }).catch(() => {}); }
  let detect;
  try { detect = await getDetector(); } catch { if (id === scanId) { stop(); say('The scanner could not load. Check your connection or type the number.'); } return; }
  if (id === scanId) say('Hold the barcode flat in the frame.');
  let last = null;
  while (id === scanId) {
    const hit = await detect($('video')).catch(() => null);
    if (id !== scanId) return;
    const code = hit && Lib.normalizeCode(hit.code, hit.format);
    // Two matching reads in a row, so one blurry frame can't pick the wrong food.
    if (code && code === last) { stop(); if (navigator.vibrate) navigator.vibrate(60); return lookup(code); }
    if (code) last = code;
    await new Promise(r => setTimeout(r, 120));
  }
}
$('scan').onclick = () => { if ($('scan').textContent === 'Stop scanning') { stop(); say(''); } else start(); };
document.addEventListener('visibilitychange', () => { if (document.hidden && stream) { stop(); say(''); } });
$('photo').onchange = async e => {
  const file = e.target.files[0]; e.target.value = ''; if (!file) return;
  stop(); say('Reading the photo…');
  try {
    const img = await createImageBitmap(file), hit = await (await getDetector())(img);
    if (hit) lookup(hit.code, hit.format); else say('No barcode found in that photo. Try closer and flatter.');
  } catch { say('That photo could not be read. Type the number instead.'); }
};

// List, settings, backup
function draw() {
  const q = $('search').value.trim().toLowerCase(), all = Object.values(state.foods).sort((a, b) => a.name.localeCompare(b.name));
  const shown = all.filter(f => (f.name + ' ' + f.brand).toLowerCase().includes(q));
  $('list').replaceChildren(...shown.map(f => {
    const li = document.createElement('li'), open = document.createElement('button'), del = document.createElement('button'), name = document.createElement('strong'), info = document.createElement('small');
    name.textContent = f.name;
    info.textContent = [f.brand, f.phe ? f.phe + ' mg phe' + (f.pheManual ? '' : ' (estimate)') + (f.weight ? ' in ' + f.weight + ' g' : '') : 'Phe not set', f.checked ? '' : 'Not checked against package', f.inFlok ? 'In Flok' : 'Not in Flok yet'].filter(Boolean).join(' · ');
    open.className = 'open'; open.append(name, info); open.onclick = () => { lookupId++; show({ ...f }, 'From your saved foods.'); };
    del.className = 'del'; del.textContent = 'Delete'; del.setAttribute('aria-label', 'Delete ' + f.name);
    del.onclick = () => { delete state.foods[f.id]; save(); draw(); if (current && current.id === f.id) $('close').click(); toast('Deleted ' + f.name, true); removed = f; };
    li.append(open, del); return li;
  }));
  $('empty').textContent = all.length ? (shown.length ? '' : 'No saved food matches that.') : 'Foods you save show up here, so you only look each one up once.';
  $('search').hidden = !all.length;
}
$('undo').onclick = () => { if (removed) { state.foods[removed.id] = removed; save(); draw(); } removed = null; $('toast').hidden = true; };
$('search').oninput = draw;
$('ratio').value = state.ratio;
$('ratio').onchange = () => {
  const r = Lib.num($('ratio').value);
  if (!r) { $('ratio').value = state.ratio; return toast('Enter a number above 0'); }
  state.ratio = r;
  // Saved estimates follow the new figure. Numbers typed by hand stay put.
  let changed = 0;
  for (const f of Object.values(state.foods)) if (!f.pheManual && f.aspartame !== 'yes') { const e = Lib.estimatePhe(f.protein, r); const v = e ? String(e.mid) : ''; if (v !== f.phe) { f.phe = v; if (f.inFlok) { f.inFlok = false; changed++; } } }
  save(); draw(); refresh();
  toast(changed ? changed + ' saved foods need updating in Flok' : 'Estimates updated');
};
$('export').onclick = () => {
  const a = document.createElement('a'), d = new Date();
  a.href = URL.createObjectURL(new Blob([JSON.stringify(state, null, 1)], { type: 'application/json' }));
  a.download = `phe-scanner-${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}.json`;
  a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 10000);
};
$('import').onchange = async e => {
  const file = e.target.files[0]; e.target.value = ''; if (!file) return;
  try {
    const data = JSON.parse(await file.text());
    if (!data || typeof data.foods !== 'object' || !data.foods) throw 0;
    const got = clean(data).foods; let added = 0;
    for (const [id, f] of Object.entries(got)) if (!state.foods[id]) { state.foods[id] = f; added++; }
    save(); draw(); toast(added + ' foods restored. Existing ones were kept.');
  } catch { toast('That is not a Phe scanner backup'); }
};
draw();
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
}
