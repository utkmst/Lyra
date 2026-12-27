// Run with node --test test_translation.js
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const source = fs.readFileSync(__dirname + '/script.js', 'utf8');
const section = (start, end) => source.slice(source.indexOf(start), source.indexOf(end, source.indexOf(start)));

test('Quick Translation retains feedback and lets users continue after a failure', async () => {
  const elements = {};
  const document = {
    getElementById(id) {
      const classes = new Set(['hidden']);
      return elements[id] ??= {
        querySelector: () => null,
        classList: {
          add: name => classes.add(name),
          remove: name => classes.delete(name),
          toggle: (name, on) => on ? classes.add(name) : classes.delete(name),
          contains: name => classes.has(name),
        },
      };
    },
  };
  const ctx = vm.createContext({
    document, travelerCurrentImage: new Blob(['image']), travelerCurrentTranslation: '',
    travelerTranslationController: null, getTravelerTranslationUrl: () => 'https://test-123.loca.lt/traveler/translation',
    URL, Blob, FormData, Response, AbortController, setTimeout, clearTimeout, TypeError,
  });
  vm.runInContext([
    section('function setTravelerButtonLabel', 'function blobToDataUrl'),
    section('async function getTravelerUploadBlob', 'async function analyzeTravelerImage'),
    section('const _originalSetTravelerTranslationLoading', '// --- 3. WIRING'),
  ].join('\n'), ctx);

  for (const [response, expected] of [
    [new TypeError('Failed to fetch'), /Cannot reach/],
    [new Response('Tunnel reminder'), /tunnel/],
    [new Response('', { status: 404 }), /404/],
    [Response.json({status: 'error', message: '429 RESOURCE_EXHAUSTED'}), /quota/],
    [Response.json({status: 'error', message: 'API_KEY_INVALID'}), /Kaggle Secrets/],
    [Response.json({translation: '   '}), /No translation/],
    [Response.json({translation: 'NO_TEXT_FOUND'}), /No readable/],
    [Response.json({translation: [{type: 'text', text: 'Su'}]}), /^Su$/],
    [Response.json({translation: 'İçme suyu'}), /^İçme suyu$/],
  ]) {
    ctx.fetch = async () => {
      if (response instanceof Error) throw response;
      return response;
    };
    await ctx.translateTravelerImage();
    const link = elements['translation-tunnel-link'];
    if (response instanceof TypeError) {
      assert.equal(link.href, 'https://test-123.loca.lt/health');
      assert.equal(link.classList.contains('hidden'), false);
    } else if (response.ok && response.headers.get('content-type') === 'application/json') {
      assert.equal(link.classList.contains('hidden'), true);
    }
    assert.match(elements['traveler-translation'].textContent, expected);
    assert.equal(elements['discover-context-btn'].classList.contains('hidden'), false);
    assert.equal(elements['discover-context-btn'].disabled, false);
    assert.equal(elements['apply-translation-btn'].disabled, false);
  }
});

test('Xplore formats product facts as text and validates GTIN digits', () => {
  function element(tag) {
    return {
      tag, children: [],
      append(...nodes) { this.children.push(...nodes); },
      replaceChildren() { this.children = []; },
    };
  }
  const ctx = vm.createContext({document: {createElement: element}});
  vm.runInContext(section('function cleanXploreText', 'function getTravelerTranslationDisplayText') +
    section('function validBarcode', 'function resetTravelerExpansion'), ctx);
  const card = element('div');
  ctx.renderXploreText(card, '**Pringles**\n\n* **Kalori:** 150\n* **Miktar:** 28 g\n\n<img src=x>');
  assert.equal(card.children[0].children[0], 'Pringles');
  assert.equal(card.children[1].tag, 'ul');
  assert.equal(card.children[1].children.length, 2);
  assert.equal(card.children[1].children[0].children[0].textContent, 'Kalori: ');
  assert.equal(card.children[2].children[0], '<img src=x>');
  for (const code of ['038000293221', '0038000293221', '3017620422003']) assert.ok(ctx.validBarcode(code));
  for (const code of ['038000293222', '00000000', 'hello']) assert.ok(!ctx.validBarcode(code));
});

test('mobile diagnosis uses a plain multipart request with no photo or custom headers', async () => {
  const ctx = vm.createContext({FormData, AbortController, setTimeout, clearTimeout});
  vm.runInContext(section('async function checkTranslationRoute', 'async function translateTravelerImage'), ctx);
  const url = 'https://test-123.loca.lt/traveler/translation';
  let request;
  ctx.fetch = async (endpoint, options) => {
    request = {endpoint, ...options};
    return Response.json({detail:[{loc:['body','image']}]}, {status:422});
  };
  assert.equal(await ctx.checkTranslationRoute(url), 'upload');
  assert.equal(request.endpoint, url + '?probe=no-photo');
  assert.equal(request.method, 'POST');
  assert.equal(request.headers, undefined);
  assert.deepEqual([...request.body.keys()], ['target_language']);
  for (const [status, code] of [[404, 'route'], [511, 'HTTP 511'], [403, 'HTTP 403']]) {
    ctx.fetch = async () => new Response('', {status});
    assert.equal(await ctx.checkTranslationRoute(url), code);
  }
});

test('photo requests preserve binary content, language and barcode, and identify rejected fields', async () => {
  const ctx = vm.createContext({Response});
  vm.runInContext(section('async function sendXplorePhoto', 'async function translateTravelerImage'), ctx);
  const form = new FormData();
  const bytes = new Uint8Array([0, 255, 13, 10, 98]);
  form.append('image', new Blob([bytes], {type:'image/jpeg'}), 'photo.jpg');
  form.append('target_language', 'Türkçe');
  form.append('barcode', '038000293221');
  ctx.fetch = async (url, opts) => {
    assert.equal(url, '/traveler/expand?source=photo');
    const decoded = await new Response(opts.body, {headers:opts.headers}).formData();
    assert.deepEqual(new Uint8Array(await decoded.get('image').arrayBuffer()), bytes);
    assert.equal(decoded.get('target_language'), 'Türkçe');
    assert.equal(decoded.get('barcode'), '038000293221');
    return Response.json({detail:[{loc:['body','image']}]}, {status:422});
  };
  await assert.rejects(ctx.sendXplorePhoto('/traveler/expand', form), /422.*image/);
});

test('Quick Translation recovers from a dropped upload without changing the image', async () => {
  const ctx = vm.createContext({FormData, Response, AbortController, setTimeout, clearTimeout, TypeError,
    document: {getElementById: () => null}});
  vm.runInContext(section('async function checkTranslationRoute', 'async function translateTravelerImage'), ctx);
  const form = new FormData();
  form.append('image', new Blob(['label'], {type:'image/jpeg'}), 'photo.jpg');
  form.append('target_language', 'Turkish');
  form.append('mode', 'product');
  const endpoint = '/traveler/translation';
  const calls = [];
  ctx.fetch = async (url, opts) => {
    calls.push(url);
    if (url.endsWith('source=photo')) throw new TypeError('Load failed');
    if (url.endsWith('probe=no-photo')) {
      assert.equal(opts.body.has('image'), false);
      return Response.json({detail:[{loc:['body','image']}]}, {status:422});
    }
    assert.equal(opts.body, form);
    assert.equal(opts.headers, undefined);
    assert.equal(await opts.body.get('image').text(), 'label');
    return Response.json({translation:'İçme suyu'});
  };
  const send = () => ctx.sendQuickTranslation(endpoint, form, new AbortController().signal);
  assert.equal((await (await send()).json()).translation, 'İçme suyu');
  assert.deepEqual(calls, ['source=photo','probe=no-photo','source=photo-retry'].map(q => endpoint + '?' + q));
  const original = ctx.fetch;
  ctx.fetch = (url, options) => {
    if (url.endsWith('photo-retry')) throw new TypeError('Load failed');
    return original(url, options);
  };
  await assert.rejects(send(), /PHOTO-RETRY/);
  let count = 0;
  ctx.fetch = async () => { count++; return new Response('', {status:511}); };
  assert.equal((await send()).status, 511);
  assert.equal(count, 1);
  const controller = new AbortController();
  ctx.fetch = async () => { count++; controller.abort(); throw new TypeError('aborted'); };
  await assert.rejects(ctx.sendQuickTranslation(endpoint, form, controller.signal));
  assert.equal(count, 2);
});
