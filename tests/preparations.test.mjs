import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';

const source = await readFile(new URL('../viewer/onedrive.js', import.meta.url), 'utf8');
class Node {
  constructor(text = '') { this.textContent = text; this.value = ''; this.dataset = {}; this.children = []; this.events = new Map(); }
  addEventListener(type, handler) { this.events.set(type, handler); }
  emit(type, event = {}) { return this.events.get(type)?.(event); }
  setAttribute() {}
  removeAttribute() {}
  replaceChildren(...children) { this.children = children; }
  append(child) { this.children.push(child); }
  contains() { return true; }
}
function storage(values = new Map()) {
  return {values, getItem: key => values.has(key) ? values.get(key) : null, setItem: (key, value) => values.set(key, String(value)), removeItem: key => values.delete(key)};
}
async function viewer({url = 'https://example.test/index.html', signedIn = true, session = storage()} = {}) {
  const nodes = new Map();
  const get = name => { if (!nodes.has(name)) nodes.set(name, new Node()); return nodes.get(name); };
  const panel = new Node(); panel.querySelector = selector => get(selector.match(/data-od-([^\]]+)/)[1]);
  panel.querySelectorAll = () => [...nodes.values()];
  const markdown = new Node(), comment = new Node(), calls = [], opened = [], reads = [];
  const context = {
    URL, Blob, localStorage: storage(), sessionStorage: session, location: {href: url},
    document: {
      querySelector: selector => selector === '[data-onedrive]' ? panel : markdown,
      querySelectorAll: () => [markdown, comment], createElement: () => new Node(),
    },
    repertoireOrientationFromPath: () => null,
    async fetch(input) {
      const address = new URL(input); const path = decodeURIComponent(address.pathname); reads.push(path);
      if (address.hostname === 'download.example.test') return new Response(path.endsWith('.pgn') ? '[Event "Voorbereiding"]\n\n1.e4 d6 *' : '# Noël Bovens\n\n[PGN](02-voorbereiding.pgn)');
      calls.push(path);
      if (path === '/v1.0/me/drive/root:/Schaken') return Response.json({id: 'project', name: 'Schaken', folder: {}});
      if (!path.startsWith('/v1.0/me/drive/items/project:')) throw new Error('Onverwacht Graph-pad: ' + path);
      if (path.endsWith('/children')) {
        return Response.json({value: path.includes('04-Training') ? [{name: 'Noel-Bovens', folder: {}}] : [{name: 'Zwart', folder: {}}]});
      }
      const name = path.split('/').at(-1).replace(/:$/, '');
      return Response.json({name, size: 100, file: {}, '@microsoft.graph.downloadUrl': 'https://download.example.test/' + name});
    },
    msal: {PublicClientApplication: class {
      async initialize() {} async handleRedirectPromise() {return null;}
      getAllAccounts() {return signedIn ? [{username: 'tester'}] : [];}
      setActiveAccount() {} async acquireTokenSilent() {return {accessToken: 'test-token'};}
      async loginRedirect() {} async logoutRedirect() {}
    }},
  };
  context.window = context;
  context.PgnViewer = {positionSources: {}, restorePositionSource: async () => false, open(text, label, options) {opened.push({type: 'pgn', text, options}); comment.dataset = {oneDrive: 'true', documentPath: options.path};}};
  context.RepertoireViewer = {open(text, label, options) {opened.push({type: 'markdown', text, options}); markdown.dataset = {oneDrive: 'true', documentPath: options.path};}};
  vm.createContext(context);
  vm.runInContext(source.replace('  run(initialize);', '  window.ready = run(initialize);'), context);
  await context.ready;
  return {context, get, markdown, opened, calls, reads, session};
}

test('Voorbereidingen opent de actieve map; Map openen keert terug naar het repertoire', async () => {
  const v = await viewer();
  assert.match(v.get('path').textContent, /Schaken \/ 01-Repertoire/);
  await v.get('preparations').emit('click');
  assert.match(v.get('path').textContent, /Schaken \/ 04-Training \/ Voorbereidingen$/);
  assert.deepEqual(v.get('files').children.map(n => n.textContent), ['Map: Noel-Bovens']);
  assert.equal(v.get('folder').value, 'Schaken/01-Repertoire');
  assert.equal(v.calls.some(path => path.includes('90-Archief')), false);
  await v.get('open').emit('click');
  assert.match(v.get('path').textContent, /Schaken \/ 01-Repertoire$/);
});

test('een directe voorbereidingslink opent de notities en daarna de gekoppelde PGN', async () => {
  const v = await viewer({url: 'https://example.test/index.html?preparation=Noel-Bovens'});
  assert.equal(v.opened[0].type, 'markdown');
  assert.equal(v.opened[0].options.path, '04-Training/Voorbereidingen/Noel-Bovens/01-notities.md');
  assert.match(v.opened[0].text, /Noël Bovens/);
  const link = {getAttribute: () => '02-voorbereiding.pgn', closest() {return this;}};
  v.markdown.emit('click', {target: link, preventDefault() {}, stopImmediatePropagation() {}});
  for (let i = 0; i < 10 && v.opened.length < 2; i++) await new Promise(resolve => setImmediate(resolve));
  assert.equal(v.opened[1].type, 'pgn');
  assert.equal(v.opened[1].options.path, '04-Training/Voorbereidingen/Noel-Bovens/02-voorbereiding.pgn');
});

test('oude repertoirelinks en nieuwe voorbereidingsbronnen gebruiken dezelfde schaakmap', async () => {
  const v = await viewer();
  await v.context.PgnViewer.positionSources.onedrive('Zwart/e4/Pirc/02-repertoire.pgn');
  assert.ok(v.calls.includes('/v1.0/me/drive/items/project:/01-Repertoire/Zwart/e4/Pirc/02-repertoire.pgn:'));
  await v.context.PgnViewer.positionSources.onedrive('04-Training/Voorbereidingen/Noel-Bovens/02-voorbereiding.pgn');
  assert.ok(v.calls.includes('/v1.0/me/drive/items/project:/04-Training/Voorbereidingen/Noel-Bovens/02-voorbereiding.pgn:'));
});

test('de gevraagde voorbereiding blijft bewaard tijdens Microsoft-aanmelding', async () => {
  const first = await viewer({signedIn: false, url: 'https://example.test/index.html?preparation=Noel-Bovens'});
  assert.equal(first.calls.length, 0);
  const second = await viewer({session: first.session});
  assert.equal(second.opened[0].options.path, '04-Training/Voorbereidingen/Noel-Bovens/01-notities.md');
  assert.equal(first.session.getItem('repertoire.onedrive.preparations'), null);
});
