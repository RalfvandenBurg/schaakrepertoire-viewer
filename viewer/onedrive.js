/* OneDrive access runs in the signed-in visitor's browser. */
(function () {
  'use strict';
  const panel = document.querySelector('[data-onedrive]');
  if (!panel) return;
  const $ = name => panel.querySelector('[data-od-' + name + ']');
  const STORE = 'repertoire.onedrive.';
  const GRAPH = 'https://graph.microsoft.com/v1.0';
  const scopes = ['https://graph.microsoft.com/Files.Read'];
  const writeScopes = ['https://graph.microsoft.com/Files.ReadWrite'];
  const clientId = '263408d6-99db-44f5-995c-80ec8740ed8d';
  const defaultPath = 'Schaken/01-Repertoire';
  const maxBytes = 8 * 1024 * 1024;
  let auth, account, root, current = [], activePath, nextPage, busy = false, authReady = false;
  const redirectUri = new URL('./index.html', location.href).href;
  const say = message => { $('status').textContent = message; };
  const enc = encodeURIComponent;
  const isDocument = name => /\.(md|markdown|pgn)$/i.test(name);
  function errorText(error) {
    if (error?.status === 401) return 'Je Microsoft-aanmelding is verlopen. Meld je opnieuw aan.';
    if (error?.status === 403) return 'Microsoft geeft geen toegang. Controleer je Microsoft-account en de toestemming.';
    if (error?.status === 404) return 'De map of het bestand is niet gevonden. Controleer het mappad in je eigen OneDrive.';
    if (error?.status === 429) return 'OneDrive is tijdelijk druk. Probeer het over een minuut opnieuw.';
    if (error?.errorCode === 'user_cancelled') return 'De Microsoft-aanmelding of toestemming is geannuleerd.';
    if (['popup_window_error', 'empty_window_error'].includes(error?.errorCode)) return 'Sta de Microsoft-pop-up toe en probeer opnieuw.';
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
  async function graph(path, {accessToken, method = 'GET', type, body} = {}) {
    const url = new URL(path.startsWith('https:') ? path : GRAPH + path);
    if (url.origin !== 'https://graph.microsoft.com' || !url.pathname.startsWith('/v1.0/')) throw new Error('Ongeldige OneDrive-verwijzing.');
    const headers = {Authorization: 'Bearer ' + (accessToken ?? await token())};
    if (type) headers['Content-Type'] = type;
    const response = await fetch(url, {method, headers, body, cache:'no-store', credentials:'omit', redirect:'error'});
    if (!response.ok) throw Object.assign(new Error('OneDrive gaf HTTP ' + response.status + ' terug.'), {status:response.status});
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
  function folderLocation() {
    const parts = saveFolderPath();
    const index = parts.findIndex(part => /^(?:01-Repertoire|04-Training)$/i.test(part));
    return index >= 0
      ? { base: parts.slice(0, index), folder: parts.slice(index), project: true }
      : { base: parts, folder: [], project: false };
  }
  function documentParts(parts) {
    if (root.project && parts.length && !/^(?:00-Inbox|01-Repertoire|02-Eigen-partijen|03-Studiebibliotheek|04-Training|05-Software-en-databases|90-Archief)$/i.test(parts[0])) {
      return ['01-Repertoire', ...parts];
    }
    return parts;
  }
  async function openFolder(relativeParts = null) {
    const configured = folderLocation();
    const parts = configured.base;
    say('Repertoiremap in OneDrive openen…');
    const item = await graph(parts.length ? '/me/drive/root:/' + parts.map(enc).join('/') : '/me/drive/root');
    if (!item.folder || item.remoteItem) throw new Error('Kies een map in je eigen OneDrive.');
    root = {id:item.id, name:parts.join('/') || item.name, project:configured.project};
    activePath = null;
    await listFolder(relativeParts === null ? configured.folder : documentParts(relativeParts));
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
  async function readDocument(item) {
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
  async function readFile(parts) {
    return readDocument(await graph(itemUrl(documentParts(parts))));
  }

  function showAccount(nextAccount) {
    account = nextAccount;
    auth.setActiveAccount(account);
    $('account').textContent = 'Aangemeld: ' + account.username;
    $('logout').hidden = false;
  }

  async function writeToken() {
    if (!authReady) throw new Error('OneDrive wordt voorbereid. Probeer het zo opnieuw.');
    if (!account) {
      const result = await auth.loginPopup({scopes: [...scopes, ...writeScopes], prompt: 'select_account'});
      showAccount(result.account);
      return result.accessToken;
    }

    const request = {scopes: writeScopes, account};
    try {
      return (await auth.acquireTokenSilent(request)).accessToken;
    } catch (error) {
      if (error.name !== 'InteractionRequiredAuthError' &&
          !['interaction_required', 'consent_required', 'login_required'].includes(error.errorCode)) throw error;
      return (await auth.acquireTokenPopup(request)).accessToken;
    }
  }

  async function ensureChildFolder(parentId, name, accessToken) {
    const parent = '/me/drive/items/' + enc(parentId);
    const address = parent + ':/' + enc(name);
    let child;
    try {
      child = await graph(address, {accessToken});
    } catch (error) {
      if (error.status !== 404) throw error;
      try {
        child = await graph(parent + '/children', {
          accessToken, method: 'POST', type: 'application/json',
          body: JSON.stringify({name, folder: {}, '@microsoft.graph.conflictBehavior': 'fail'}),
        });
      } catch (conflict) {
        if (conflict.status !== 409) throw conflict;
        child = await graph(address, {accessToken});
      }
    }
    if (!child.folder || child.remoteItem || !child.id) throw new Error('Kies een map in je eigen OneDrive.');
    return child.id;
  }

  window.PgnViewer.saveQuestionToOneDrive = async (folder, name, text) => {
    const target = folder.split('/').map(part => part.trim());
    if (target.some(part => !part || /[. ]$|[\\:*?"<>|\u0000-\u001f]/.test(part))) {
      throw new Error('Vul een geldig relatief mappad in.');
    }
    const rootParts = folderLocation().base;
    const [inbox, ...subfolders] = target;
    try {
      const accessToken = await writeToken();
      if (!accessToken) throw new Error('Microsoft heeft geen schrijftoegang verleend.');
      const base = await graph('/me/drive/root:/' + [...rootParts, inbox].map(enc).join('/'), {accessToken});
      if (!base.folder || base.remoteItem || !base.id) throw new Error('Kies een bestaande inboxmap in je eigen OneDrive.');
      let folderId = base.id;
      for (const segment of subfolders) folderId = await ensureChildFolder(folderId, segment, accessToken);
      const address = '/me/drive/items/' + enc(folderId) + ':/' + enc(name);
      try {
        await graph(address + ':/content?@microsoft.graph.conflictBehavior=fail', {
          accessToken, method: 'PUT', type: 'text/plain; charset=utf-8', body: text,
        });
      } catch (error) {
        if (error.status !== 409 && error.status !== 412) throw error;
        const existing = await readDocument(await graph(address, {accessToken}));
        if (existing.text !== text) throw new Error('Er staat al een ander bestand met deze naam in de doelmap.');
      }
      return [...rootParts, ...target, name].join('/');
    } catch (error) {
      throw new Error(errorText(error));
    }
  };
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
    parts = documentParts(parts);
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
  const preparationKey = STORE + 'preparations';
  const query = new URL(location.href).searchParams;
  if (query.get('section') === 'preparations' || query.has('preparation')) {
    sessionStorage.setItem(preparationKey, query.get('preparation') || '');
  }
  async function openPreparations(name = '') {
    if (name && !/^[\p{L}\p{N}][\p{L}\p{N}_-]*$/u.test(name)) {
      throw new Error('Ongeldige naam voor een voorbereiding.');
    }
    const parts = ['04-Training', 'Voorbereidingen', ...(name ? [name] : [])];
    await openFolder(parts);
    if (name) await openFile([...parts, '01-notities.md']);
    else say('Kies een actieve voorbereiding. Open 01-notities.md voor het speelplan of 02-voorbereiding.pgn om na te spelen.');
  }
  async function initialize() {
    auth = new msal.PublicClientApplication({auth:{clientId, authority:'https://login.microsoftonline.com/consumers', redirectUri, navigateToLoginRequestUrl:false},cache:{cacheLocation:'sessionStorage'}});
    await auth.initialize();
    const result = await auth.handleRedirectPromise();
    authReady = true;
    const currentAccount = result?.account || auth.getAllAccounts()[0];
    if (!currentAccount) {say('Meld je aan met het Microsoft-account voor je OneDrive.'); return;}
    showAccount(currentAccount);
    const preparation = sessionStorage.getItem(preparationKey);
    if (preparation !== null) {
      await openPreparations(preparation);
      sessionStorage.removeItem(preparationKey);
      return;
    }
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
    await window.PgnViewer.restorePositionSource('onedrive');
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
  $('open').addEventListener('click', () => run(async () => {
    await openFolder();
    await window.PgnViewer.restorePositionSource('onedrive');
  }));
  $('preparations')?.addEventListener('click', () => run(async () => {
    sessionStorage.setItem(preparationKey, '');
    if (!account) {
      say('Meld je aan bij Microsoft om je voorbereidingen te openen.');
      return;
    }
    await openPreparations();
    sessionStorage.removeItem(preparationKey);
  }));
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
