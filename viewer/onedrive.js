/* OneDrive reads run only in the signed-in visitor's browser. */
(function () {
  'use strict';
  const panel = document.querySelector('[data-onedrive]');
  if (!panel) return;
  const $ = name => panel.querySelector('[data-od-' + name + ']');
  const STORE = 'repertoire.onedrive.';
  const GRAPH = 'https://graph.microsoft.com/v1.0';
  const scopes = ['https://graph.microsoft.com/Files.Read'];
  const clientId = '263408d6-99db-44f5-995c-80ec8740ed8d';
  const defaultPath = 'Schaken/01-Repertoire';
  const maxBytes = 8 * 1024 * 1024;
  let auth, account, root, current = [], activePath, nextPage, busy = false;
  const redirectUri = new URL('./index.html', location.href).href;
  const say = message => { $('status').textContent = message; };
  const enc = encodeURIComponent;
  const isDocument = name => /\.(md|markdown|pgn)$/i.test(name);
  function errorText(error) {
    if (error?.status === 401) return 'Je Microsoft-aanmelding is verlopen. Meld je opnieuw aan.';
    if (error?.status === 403) return 'Microsoft geeft geen toegang. Controleer je Microsoft-account en de toestemming.';
    if (error?.status === 404) return 'De map of het bestand is niet gevonden. Controleer het mappad in je eigen OneDrive.';
    if (error?.status === 429) return 'OneDrive is tijdelijk druk. Probeer het over een minuut opnieuw.';
    if (error?.errorCode === 'interaction_required' || error?.errorCode === 'consent_required') return 'Microsoft vraagt opnieuw om aanmelden of toestemming. Tik op Aanmelden bij Microsoft.';
    return error?.message || 'OneDrive kon niet worden geopend.';
  }
  async function run(action) {
    if (busy) return;
    busy = true;
    panel.setAttribute('aria-busy', 'true');
    panel.querySelectorAll('button').forEach(button => {button.disabled = true;});
    try { await action(); } catch (error) { say(errorText(error)); }
    finally {
      busy = false;
      panel.removeAttribute('aria-busy');
      panel.querySelectorAll('button').forEach(button => {button.disabled = false;});
    }
  }
  async function token() {
    if (!account) throw new Error('Meld je eerst aan bij Microsoft.');
    return (await auth.acquireTokenSilent({scopes, account})).accessToken;
  }
  async function graph(path) {
    const url = new URL(path.startsWith('https:') ? path : GRAPH + path);
    if (url.origin !== 'https://graph.microsoft.com' || !url.pathname.startsWith('/v1.0/')) throw new Error('Ongeldige OneDrive-verwijzing.');
    const response = await fetch(url, {headers: {Authorization: 'Bearer ' + await token()}, cache:'no-store', credentials:'omit', redirect:'error'});
    if (!response.ok) throw Object.assign(new Error('OneDrive kon niet worden gelezen (' + response.status + ').'), {status:response.status});
    return response.json();
  }
  function itemUrl(parts) {
    const base = '/me/drive/items/' + enc(root.id);
    return parts.length ? base + ':/' + parts.map(enc).join('/') + ':' : base;
  }
  function saveFolderPath() {
    const path = $('folder').value.trim().replace(/^\/+|\/+$/g, '') || defaultPath;
    const parts = path.split('/');
    if (parts.some(part => !part || part === '.' || part === '..' || /[\\:]/.test(part))) {
      throw new Error('Gebruik een mappad in je eigen OneDrive, bijvoorbeeld Schaken/01-Repertoire.');
    }
    localStorage.setItem(STORE + 'folder', path);
    $('folder').value = path;
    return parts;
  }
  async function openFolder(relativeParts = []) {
    const parts = saveFolderPath();
    say('Repertoiremap in OneDrive openen…');
    const item = await graph('/me/drive/root:/' + parts.map(enc).join('/'));
    if (!item.folder || item.remoteItem) throw new Error('Kies een map in je eigen OneDrive.');
    root = {id:item.id, name:parts.join('/')};
    activePath = null;
    await listFolder(relativeParts);
  }
  async function listFolder(parts, more = false) {
    say('Bestanden uit OneDrive ophalen…');
    const page = await graph(more ? nextPage : itemUrl(parts) + '/children?$top=200');
    if (!Array.isArray(page.value)) throw new Error('OneDrive gaf geen geldige bestandslijst terug.');
    if (!more) {
      current = parts.slice();
      $('files').replaceChildren();
      $('path').textContent = [root.name, ...current].join(' / ');
    }
    const files = page.value.filter(item => !item.remoteItem && (item.folder || isDocument(item.name))).sort((a,b) => Number(!!b.folder)-Number(!!a.folder) || a.name.localeCompare(b.name, 'nl', {numeric:true}));
    for (const item of files) {
      const button = document.createElement('button');
      button.type = 'button'; button.className = 'od-file';
      button.textContent = (item.folder ? 'Map: ' : '') + item.name;
      button.addEventListener('click', () => run(() => item.folder ? listFolder([...current,item.name]) : openFile([...current,item.name])));
      $('files').append(button);
    }
    nextPage = page['@odata.nextLink'] || null;
    $('more').hidden = !nextPage;
    $('up').hidden = current.length === 0;
    $('browser').hidden = false;
    say(files.length ? 'Kies een map, markdownbestand of PGN-bestand.' : 'Geen .md- of .pgn-bestanden op deze pagina.' + (nextPage ? ' Kies Meer laden.' : ''));
  }
  async function readFile(parts) {
    const item = await graph(itemUrl(parts));
    if (!item.file || item.remoteItem || !isDocument(item.name)) throw new Error('Kies een .md-, .markdown- of .pgn-bestand in je eigen OneDrive.');
    if (item.size > maxBytes) throw new Error('Dit bestand is groter dan 8 MB en kan niet in deze viewer worden geopend.');
    // Graph returns a preauthenticated HTTPS URL. Download without a Graph token or cookies.
    const address = item['@microsoft.graph.downloadUrl'];
    if (typeof address !== 'string' || !URL.canParse(address)) throw new Error('OneDrive gaf geen geldige downloadlocatie terug.');
    const download = new URL(address);
    if (download.protocol !== 'https:' || download.username || download.password) throw new Error('OneDrive gaf geen geldige downloadlocatie terug.');
    const response = await fetch(download, {credentials:'omit', cache:'no-store', referrerPolicy:'no-referrer'});
    if (!response.ok) throw Object.assign(new Error('Het bestand kon niet worden gelezen.'), {status:response.status});
    const reader = response.body.getReader();
    const chunks = []; let size = 0;
    try { while (true) { const result = await reader.read(); if(result.done) break; size += result.value.byteLength; if (size > maxBytes) {await reader.cancel(); throw new Error('Het bestand is groter dan 8 MB.');} chunks.push(result.value); } }
    finally {reader.releaseLock();}
    return {name:item.name, text:await new Blob(chunks).text()};
  }
  window.PgnViewer.positionSources.onedrive = async path => {
    if (!account || !root) throw new Error('Meld je onder Bladeren aan bij OneDrive en open je repertoiremap.');
    try {
      return (await readFile(path.split('/'))).text;
    } catch (error) {
      throw new Error(errorText(error));
    }
  };
  async function openFile(parts, fragment = '') {
    say('Bestand uit OneDrive lezen…');
    const file = await readFile(parts);
    activePath = parts.slice();
    const viewer = /\.pgn$/i.test(file.name) ? window.PgnViewer : window.RepertoireViewer;
    const orientation = repertoireOrientationFromPath([root.name, ...parts].join('/'));
    viewer.open(file.text, 'OneDrive: ' + file.name, { source: 'onedrive', orientation, path: parts.join('/'), fragment });
    say('Geopend uit OneDrive: ' + file.name + '. Gebruik Opnieuw laden om wijzigingen op te halen.');
  }
  function relativePath(sourcePath, href) {
    if (!sourcePath || /^(?:[a-z][a-z0-9+.-]*:|\/)/i.test(href)) return null;
    const path = href.split(/[?#]/)[0];
    if (!isDocument(path)) return null;
    const parts = sourcePath.split('/').slice(0,-1);
    for (const segment of path.split('/')) {
      const part = decodeURIComponent(segment);
      if (!part || part === '.') continue;
      if (part === '..') {if (!parts.length) throw new Error('Deze verwijzing valt buiten de repertoiremap.'); parts.pop();}
      else { if (part.includes('/') || part.includes('\\')) throw new Error('Ongeldig bestandspad.'); parts.push(part); }
    }
    return parts;
  }
  async function initialize() {
    auth = new msal.PublicClientApplication({auth:{clientId, authority:'https://login.microsoftonline.com/consumers', redirectUri, navigateToLoginRequestUrl:false},cache:{cacheLocation:'sessionStorage'}});
    await auth.initialize();
    const result = await auth.handleRedirectPromise();
    account = result?.account || auth.getAllAccounts()[0];
    if (!account) {say('Meld je aan met het Microsoft-account voor je OneDrive.'); return;}
    auth.setActiveAccount(account);
    $('account').textContent = 'Aangemeld: ' + account.username;
    $('logout').hidden = false;
    const pending = sessionStorage.getItem(STORE + 'pending');
    if (pending) {
      sessionStorage.removeItem(STORE + 'pending');
      const parts = JSON.parse(pending);
      if (Array.isArray(parts)) {
        await openFolder(parts.slice(0,-1));
        await openFile(parts);
        return;
      }
    }
    await openFolder();
  }
  $('folder').value = localStorage.getItem(STORE + 'folder') || defaultPath;
  $('login').addEventListener('click', () => run(async () => {
    saveFolderPath();
    await auth.loginRedirect({scopes, prompt:'select_account'});
  }));
  $('logout').addEventListener('click', () => run(async () => {
    sessionStorage.removeItem(STORE + 'pending');
    $('files').replaceChildren();
    $('browser').hidden = true;
    document.querySelector('[data-markdown-root]')?.replaceChildren();
    await auth.logoutRedirect({account, postLogoutRedirectUri:redirectUri});
  }));
  $('open').addEventListener('click', () => run(() => openFolder()));
  $('up').addEventListener('click', () => run(() => listFolder(current.slice(0,-1))));
  $('refresh').addEventListener('click', () => run(async () => { await listFolder(current); if(activePath) await openFile(activePath); }));
  $('more').addEventListener('click', () => run(() => listFolder(current,true)));
  const documents = document.querySelectorAll('[data-markdown-root], [data-pgn-comment]');
  documents.forEach(surface => surface.addEventListener('click', event => {
    if (surface.dataset.oneDrive !== 'true') return;
    const link = event.target.closest('a[href]');
    if (!link || !surface.contains(link)) return;
    const href = link.getAttribute('href');
    try {
      const parts = relativePath(surface.dataset.documentPath, href);
      if (parts) {
        event.preventDefault();
        event.stopImmediatePropagation();
        run(() => openFile(parts, new URL(href, location.href).hash));
      }
    } catch (error) {event.preventDefault(); say(errorText(error));}
  },true));
  run(initialize);
})();
