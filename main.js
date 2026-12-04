'use strict';
/*
 * Application de bureau (Windows / macOS) autour de la page HTML de l'appli.
 * La page vit dans le dossier « app/ » et s'ouvre à l'adresse app://<nom>/index.html :
 * une adresse fixe, pour que la collection enregistrée (localStorage, IndexedDB)
 * soit retrouvée à chaque lancement.
 */
const {app, BrowserWindow, protocol, net, shell, ipcMain, dialog, session, systemPreferences, Menu, Notification} = require('electron');
const path = require('node:path');
const fs = require('node:fs/promises');
const {pathToFileURL} = require('node:url');
const LIC = require('./licence.js');

const PKG = require('./package.json');
const CFG = PKG.desktop || {};
const SCHEME = 'app';
const HOST = CFG.host || 'local';
const APP_DIR = path.join(__dirname, 'app');
const START_URL = `${SCHEME}://${HOST}/index.html`;

protocol.registerSchemesAsPrivileged([{
  scheme: SCHEME,
  privileges: {standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true, codeCache: true}
}]);

if (!app.requestSingleInstanceLock()) app.quit();

let win = null;

/* ---------- Fichiers de l'appli ---------- */
function serveApp() {
  protocol.handle(SCHEME, async (req) => {
    const u = new URL(req.url);
    if (u.host !== HOST) return new Response('Introuvable', {status: 404});
    const rel = decodeURIComponent(u.pathname).replace(/^\/+/, '') || 'index.html';
    const file = path.normalize(path.join(APP_DIR, rel));
    if (!file.startsWith(APP_DIR + path.sep)) return new Response('Interdit', {status: 403});
    try {
      await fs.access(file);
      return net.fetch(pathToFileURL(file).toString());
    } catch (e) {
      return new Response('Introuvable', {status: 404});
    }
  });
}

/* ---------- Liens externes : dans le navigateur habituel ---------- */
const isAppUrl = (url) => url.startsWith(`${SCHEME}://${HOST}/`);
function openOutside(url) {
  if (/^(https?|mailto):/i.test(url)) shell.openExternal(url);
}
function guardWindow(w) {
  /* Fenêtres de conception : pages de l'appli ouvertes dans une vraie fenêtre séparée */
  w.webContents.setWindowOpenHandler(({url}) => {
    if (isAppUrl(url)) {
      return {action: 'allow', overrideBrowserWindowOptions: {
        width: 1320, height: 880, minWidth: 380, minHeight: 500, title: PKG.productName,
        backgroundColor: CFG.background || '#111111', icon: path.join(__dirname, 'build', 'icon.png'), autoHideMenuBar: true,
        webPreferences: {preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true,
          additionalArguments: CFG.api ? ['--desk-api=' + CFG.api] : [], spellcheck: true}
      }};
    }
    openOutside(url); return {action: 'deny'};
  });
  w.webContents.on('did-create-window', (child) => guardWindow(child));
  w.webContents.on('will-navigate', (ev, url) => { if (!isAppUrl(url)) { ev.preventDefault(); openOutside(url); } });
}

/* ---------- Caméra (scan des codes-barres) : seulement pour l'appli ---------- */
function setupPermissions() {
  const ses = session.defaultSession;
  const allowed = new Set(['media', 'clipboard-sanitized-write', 'fullscreen']);
  ses.setPermissionRequestHandler(async (wc, permission, cb, details) => {
    const fromApp = isAppUrl(details.requestingUrl || wc.getURL());
    if (!fromApp || !allowed.has(permission)) return cb(false);
    if (permission === 'media' && process.platform === 'darwin') {
      try { const types = (details && details.mediaTypes) || []; let ok = true; if (types.includes('audio')) ok = await systemPreferences.askForMediaAccess('microphone'); if (ok && (types.includes('video') || !types.length)) ok = await systemPreferences.askForMediaAccess('camera'); return cb(ok); } catch (e) { return cb(false); }
    }
    cb(true);
  });
  ses.setPermissionCheckHandler((wc, permission, origin) => allowed.has(permission) && String(origin).startsWith(`${SCHEME}://${HOST}`));

  /* Les vidéos YouTube intégrées refusent de démarrer sans page d'origine reconnue */
  ses.webRequest.onBeforeSendHeaders({urls: ['https://*.youtube-nocookie.com/*', 'https://*.youtube.com/*', 'https://*.googlevideo.com/*']}, (d, cb) => {
    const headers = d.requestHeaders;
    if (!headers.Referer && !headers.referer) headers.Referer = `https://${HOST}.app/`;
    cb({requestHeaders: headers});
  });
}

/* ---------- Fonctions réservées à l'appli installée (window.<api>) ---------- */
function setupIpc() {
  const syncName = CFG.syncFile || '';
  const checkSyncPath = (p) => {
    if (typeof p !== 'string' || !syncName || path.basename(p) !== syncName) throw new Error('Fichier non autorisé');
    return p;
  };

  ipcMain.handle('desk:fetchJson', async (ev, url) => {
    if (typeof url !== 'string' || !/^https:\/\//i.test(url)) throw new Error('Adresse non autorisée');
    const r = await net.fetch(url, {headers: {'Accept': 'application/json', 'User-Agent': `${PKG.name}/${app.getVersion()}`}});
    if (!r.ok) throw new Error('Le site a répondu ' + r.status);
    return r.json();
  });

  /* Assistant IA : appels à l'API Gemini depuis l'appli (pas de blocage CORS) */
  ipcMain.handle('desk:gemini', async (ev, url, body) => {
    if (typeof url !== 'string' || !/^https:\/\/generativelanguage\.googleapis\.com\//.test(url)) throw new Error('Adresse non autorisée');
    const r = await net.fetch(url, body == null ? {} : {method: 'POST', headers: {'Content-Type': 'application/json'}, body: String(body)});
    let data = null; try { data = await r.json(); } catch (e) { data = null; }
    return {status: r.status, data};
  });
  /* Services publics officiels (adresse, altitude IGN, Géorisques) : lecture seule */
  ipcMain.handle('desk:net', async (ev, url) => {
    if (typeof url !== 'string' || !/^https:[/][/](api-adresse[.]data[.]gouv[.]fr|data[.]geopf[.]fr|georisques[.]gouv[.]fr|www[.]georisques[.]gouv[.]fr)[/]/.test(url)) throw new Error('Adresse non autorisée');
    const r = await net.fetch(url);
    let data = null; try { data = await r.json(); } catch (e) { data = null; }
    return {status: r.status, data};
  });

  /* Blender (gratuit, blender.org) : recherche du logiciel et rendu Cycles en tâche de fond */
  const {spawn} = require('node:child_process'); const OS = require('node:os'); const FSS = require('node:fs');
  const blenderPath = () => { const c = [];
    if (process.platform === 'darwin') c.push('/Applications/Blender.app/Contents/MacOS/Blender', path.join(OS.homedir(), 'Applications/Blender.app/Contents/MacOS/Blender'));
    else if (process.platform === 'win32') { for (const pf of [process.env['ProgramFiles'], process.env['ProgramFiles(x86)'], process.env['LOCALAPPDATA'] && path.join(process.env['LOCALAPPDATA'], 'Programs')].filter(Boolean)) { try { const d = path.join(pf, 'Blender Foundation'); for (const s of FSS.readdirSync(d).sort().reverse()) c.push(path.join(d, s, 'blender.exe')); } catch (e) {} } try { const st = path.join(process.env['ProgramFiles'] || 'C:\\Program Files', 'Steam', 'steamapps', 'common', 'Blender', 'blender.exe'); c.push(st); } catch (e) {} }
    else c.push('/usr/bin/blender', '/usr/local/bin/blender', '/snap/bin/blender', path.join(OS.homedir(), 'blender', 'blender'));
    return c.find((p) => { try { return FSS.statSync(p).isFile(); } catch (e) { return false; } }) || null; };
  let BLP = null;
  ipcMain.handle('desk:blenderPath', async () => blenderPath());
  ipcMain.handle('desk:blenderStop', async () => { if (BLP) { try { BLP.kill(); } catch (e) {} BLP = null; } return true; });
  ipcMain.handle('desk:blenderRender', async (ev, glb, opts) => {
    const exe = blenderPath(); if (!exe) throw new Error('Blender introuvable');
    if (!(glb instanceof Uint8Array) || glb.length > 600e6) throw new Error('Scène invalide');
    const o = opts || {}, n = (v, a, b, d) => Math.max(a, Math.min(b, Math.round(+v || d)));
    const dir = FSS.mkdtempSync(path.join(OS.tmpdir(), 'atelierbois-')), g = path.join(dir, 'scene.glb'), out = path.join(dir, 'rendu.png');
    FSS.writeFileSync(g, Buffer.from(glb));
    const script = path.join(APP_DIR, 'blender', 'rendu-atelier-bois.py');
    return await new Promise((ok, ko) => {
      BLP = spawn(exe, ['-b', '--factory-startup', '-P', script, '--', g, out, String(n(o.samples, 1, 4096, 128)), String(n(o.w, 64, 8192, 1920)), String(n(o.h, 64, 8192, 1080))], {windowsHide: true});
      let log = '';
      const onData = (d) => { const t = String(d); log = (log + t).slice(-5000); const m = t.match(/Sample (\d+)\/(\d+)/) || t.match(/Path Tracing Sample (\d+)\/(\d+)/); if (m && !ev.sender.isDestroyed()) ev.sender.send('desk:blenderProgress', {n: +m[1], tot: +m[2]}); };
      BLP.stdout.on('data', onData); BLP.stderr.on('data', onData);
      BLP.on('error', (e) => { BLP = null; ko(e); });
      BLP.on('close', (code) => { BLP = null; try { const png = FSS.readFileSync(out); try { FSS.rmSync(dir, {recursive: true, force: true}); } catch (e) {} ok({png: new Uint8Array(png)}); } catch (e) { ko(new Error('Blender s\'est arrêté (code ' + code + ') : ' + log.slice(-500))); } });
    });
  });

  /* Messagerie : moteur dans mail-moteur.js (ImapFlow, Nodemailer, Mailparser — MIT), mots de passe chiffrés par le système */
  const ES = require('electron');
  let MAIL = null;
  const mailMoteur = () => { if (MAIL) return MAIL; const MM = require('./mail-moteur.js'); const dir = path.join(app.getPath('userData'), 'messagerie'); const sec = MM.chiffreurFichier(path.join(dir, '.cle'));
    let sys = false; try { sys = ES.safeStorage.isEncryptionAvailable(); } catch (e) {}
    MAIL = MM({dir, chiffrer: (t) => sys ? 'ss:' + ES.safeStorage.encryptString(String(t)).toString('base64') : sec.chiffrer(t), dechiffrer: (t) => String(t).startsWith('ss:') ? ES.safeStorage.decryptString(Buffer.from(String(t).slice(3), 'base64')) : sec.dechiffrer(t)});
    return MAIL; };
  const PJ_INTERDIT = /\.(exe|bat|cmd|com|scr|msi|ps1|vbs|vbe|js|jse|wsf|wsh|hta|cpl|jar|app|command|sh|pkg|dmg|lnk|reg)$/i;
  ipcMain.handle('desk:mail', async (ev, op, args) => {
    const a = Array.isArray(args) ? args : [];
    if (op === 'notifier') { try { if (ES.Notification.isSupported()) { const n = new ES.Notification({title: String(a[0] || '').slice(0, 120), body: String(a[1] || '').slice(0, 300)}); n.on('click', () => { if (win && !win.isDestroyed()) { win.show(); win.focus(); win.webContents.send('desk:mailClic', a[2] || null); } }); n.show(); } } catch (e) {} return true; }
    if (op === 'ouvrirFichier') { const nom = path.basename(String(a[0] || 'piece-jointe')).replace(/[^\w.\- ()àâçéèêëîïôûùüÿœÀÂÇÉÈÊËÎÏÔÛÙÜŸŒ]/g, '_') || 'piece-jointe'; if (PJ_INTERDIT.test(nom)) throw new Error('Fichier exécutable : ouverture bloquée par sécurité'); const OSm = require('node:os'), FSm = require('node:fs'); const d = path.join(OSm.tmpdir(), 'atelierbois-pj'); FSm.mkdirSync(d, {recursive: true}); const f = path.join(d, Date.now().toString(36) + '-' + nom); FSm.writeFileSync(f, Buffer.from(String(a[1] || ''), 'base64')); const r = await shell.openPath(f); if (r) throw new Error(r); return true; }
    const MM = require('./mail-moteur.js'); if (!MM.OPS.includes(op)) throw new Error('Opération refusée');
    return await mailMoteur()[op](...a);
  });
  app.on('before-quit', () => { try { if (MAIL) MAIL.toutFermer(); } catch (e) {} });

  /* Imprimantes et scanners du réseau local (mDNS, IPP, eSCL) — appareils locaux seulement */
  const RES = require('./reseau.js');
  const devOk = (d) => d && typeof d === 'object' && RES.isLocal(String(d.addr || d.host || ''));
  ipcMain.handle('desk:netDevices', async (ev) => {
    const [net, os] = await Promise.all([RES.discover().catch(() => []), ev.sender.getPrintersAsync().catch(() => [])]);
    return {net, os: os.map((p) => ({name: p.name, displayName: p.displayName || p.name, isDefault: !!p.isDefault}))};
  });
  ipcMain.handle('desk:ippInfo', async (ev, dev) => { if (!devOk(dev)) throw new Error('Appareil non local'); return RES.printerInfo(dev); });
  ipcMain.handle('desk:ippPrint', async (ev, dev, bytes, opts) => {
    if (!devOk(dev)) throw new Error('Appareil non local');
    if (!bytes || bytes.length < 5 || bytes.length > 200e6) throw new Error('Document invalide');
    return RES.ippPrint(dev, Buffer.from(bytes), opts || {});
  });
  ipcMain.handle('desk:scanCaps', async (ev, dev) => { if (!devOk(dev)) throw new Error('Appareil non local'); return RES.scannerCaps(dev); });
  ipcMain.handle('desk:scan', async (ev, dev, opts) => { if (!devOk(dev)) throw new Error('Appareil non local'); return RES.scan(dev, opts || {}); });
  /* Impression par l'ordinateur : pages déjà mises en image, fenêtre cachée, pilote de l'imprimante */
  ipcMain.handle('desk:osPrint', async (ev, o) => {
    o = o || {};
    const pages = Array.isArray(o.pages) ? o.pages.filter((p) => p && typeof p.data === 'string' && p.data.startsWith('data:image/png;base64,')) : [];
    if (!pages.length || pages.length > 400) throw new Error('Rien à imprimer');
    const A3 = o.size === 'A3';
    const tmp = path.join(app.getPath('temp'), 'atelierbois-impression-' + Date.now() + '.html');
    const html = '<!doctype html><meta charset="utf-8"><style>@page{size:' + (A3 ? 'A3' : 'A4') + ';margin:0}html,body{margin:0;padding:0;background:#fff}img{display:block;width:100%;height:auto;page-break-after:always;break-after:page}img:last-child{page-break-after:auto;break-after:auto}</style>' +
      pages.map((p) => '<img src="' + p.data + '">').join('');
    await fs.writeFile(tmp, html, 'utf8');
    const pw = new BrowserWindow({show: false, webPreferences: {sandbox: true, contextIsolation: true, javascript: false}});
    try {
      await pw.loadFile(tmp);
      const res = await new Promise((resolve) => {
        pw.webContents.print({
          silent: !!o.silent, printBackground: true, deviceName: typeof o.deviceName === 'string' ? o.deviceName : '',
          color: o.color !== false, copies: Math.max(1, Math.min(50, +o.copies || 1)),
          duplexMode: o.duplex ? 'longEdge' : 'simplex', pageSize: A3 ? 'A3' : 'A4', margins: {marginType: 'none'}
        }, (ok, reason) => resolve({ok, reason: reason || ''}));
      });
      return res;
    } finally { pw.destroy(); fs.unlink(tmp).catch(() => {}); }
  });

  ipcMain.handle('desk:readFile', async (ev, p) => {
    try { return await fs.readFile(checkSyncPath(p), 'utf8'); }
    catch (e) { if (e.code === 'ENOENT') return ''; throw e; }
  });

  ipcMain.handle('desk:writeFile', async (ev, p, data) => {
    const file = checkSyncPath(p);
    const tmp = file + '.tmp-' + process.pid;
    await fs.writeFile(tmp, String(data), 'utf8');
    await fs.rename(tmp, file);
    return true;
  });

  ipcMain.handle('desk:chooseFolder', async () => {
    const r = await dialog.showOpenDialog(win, {title: 'Dossier de synchronisation', properties: ['openDirectory', 'createDirectory']});
    return r.canceled || !r.filePaths[0] ? '' : r.filePaths[0];
  });

  ipcMain.handle('desk:pageShow', async (ev, url) => {
    if (!isClaudeUrl(url)) {
      dialog.showMessageBox(win, {type: 'info', message: 'Colle d\'abord l\'adresse de ta page Claude dans Réglages › Synchronisation.'});
      return false;
    }
    const w = await claudeWindow(url);
    w.show(); w.focus();
    return true;
  });

  ipcMain.handle('desk:pageEval', async (ev, url, code) => pageEval(url, code));
}

/* ---------- Échange avec la page Claude (fenêtre cachée, connexion gardée) ---------- */
const isClaudeUrl = (u) => typeof u === 'string' && /^https:\/\/claude\.ai\//.test(u);
let claudeWin = null;
async function claudeWindow(url) {
  if (!claudeWin || claudeWin.isDestroyed()) {
    claudeWin = new BrowserWindow({
      width: 1200, height: 860, show: false, title: 'Page Claude',
      webPreferences: {partition: 'persist:claude', contextIsolation: true, sandbox: true}
    });
    claudeWin.on('close', (e) => { if (!app.isQuitting) { e.preventDefault(); claudeWin.hide(); } });
    claudeWin.webContents.setWindowOpenHandler(({url: u}) => (isClaudeUrl(u) || /accounts\.google\.com/.test(u) ? {action: 'allow'} : (openOutside(u), {action: 'deny'})));
  }
  if (claudeWin.webContents.getURL() !== url && !claudeWin.webContents.getURL().startsWith(url)) {
    await claudeWin.loadURL(url).catch(() => {});
  }
  return claudeWin;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function findSyncFrame(w, timeoutMs) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    const cur = w.webContents.getURL();
    if (/\/login|\/signin|\/magic-link/.test(cur)) return {reason: 'login'};
    for (const f of w.webContents.mainFrame.framesInSubtree) {
      try { if (await f.executeJavaScript('!!(window.CW_SYNC && window.CW_SYNC.ready)')) return {frame: f}; } catch (e) { /* cadre pas prêt */ }
    }
    await sleep(800);
  }
  return {reason: 'notfound'};
}
let evalQueue = Promise.resolve();
function pageEval(url, code) {
  const job = evalQueue.then(async () => {
    if (!isClaudeUrl(url)) return {ok: false, reason: 'notfound', message: 'adresse invalide'};
    try {
      const w = await claudeWindow(url);
      const found = await findSyncFrame(w, 45000);
      if (!found.frame) return {ok: false, reason: found.reason};
      const result = await found.frame.executeJavaScript(String(code), true);
      return {ok: true, result};
    } catch (e) {
      return {ok: false, reason: 'error', message: e && e.message ? e.message : String(e)};
    }
  });
  evalQueue = job.catch(() => {});
  return job;
}

/* ---------- Nouvelle version sur GitHub ? ---------- */
const newer = (a, b) => {
  const pa = String(a).replace(/^v/i, '').split('.').map(Number), pb = String(b).replace(/^v/i, '').split('.').map(Number);
  for (let i = 0; i < 3; i++) { if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) > (pb[i] || 0); }
  return false;
};
async function checkUpdate() {
  if (!CFG.repo) return;
  try {
    let r = null;
    for (const repo of [CFG.repoDiffusion, CFG.repo].filter(Boolean)) { r = await net.fetch(`https://api.github.com/repos/${repo}/releases/latest`, {headers: {'Accept': 'application/vnd.github+json', 'User-Agent': PKG.name}}); if (r.ok) break; }
    if (!r || !r.ok) return;
    const rel = await r.json();
    if (!rel.tag_name || !newer(rel.tag_name, app.getVersion())) return;
    const {response} = await dialog.showMessageBox(win, {
      type: 'info', buttons: ['Télécharger', 'Plus tard'], defaultId: 0, cancelId: 1,
      message: `Une nouvelle version de ${PKG.productName} est disponible (${rel.tag_name.replace(/^v/i, '')}).`,
      detail: `Tu as la version ${app.getVersion()}. Ta collection est conservée lors de la mise à jour.`
    });
    if (response === 0) shell.openExternal(rel.html_url);
  } catch (e) { /* hors ligne : on réessaiera au prochain lancement */ }
}

/* ---------- Fenêtre principale ---------- */
function createWindow() {
  app.licenceOK = true;
  const args = [];
  if (CFG.api) args.push('--desk-api=' + CFG.api);
  win = new BrowserWindow({
    width: 1400, height: 900, minWidth: 380, minHeight: 500,
    title: PKG.productName, backgroundColor: CFG.background || '#111111', show: false,
    icon: path.join(__dirname, 'build', 'icon.png'),
    webPreferences: {preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true, additionalArguments: args, spellcheck: true}
  });
  guardWindow(win);
  /* écran de démarrage pendant le chargement */
  let splash = null;
  try {
    splash = new BrowserWindow({width: 440, height: 320, frame: false, resizable: false, movable: true, alwaysOnTop: true, skipTaskbar: true, show: true, backgroundColor: '#18231D', icon: path.join(__dirname, 'build', 'icon.png'), webPreferences: {sandbox: true, contextIsolation: true, javascript: false}});
    splash.loadURL(`${SCHEME}://${HOST}/splash.html`);
    setTimeout(() => { if (splash && !splash.isDestroyed()) splash.destroy(); }, 25000);
  } catch (e) { splash = null; }
  win.once('ready-to-show', () => { win.show(); if (splash && !splash.isDestroyed()) splash.destroy(); });
  win.on('page-title-updated', (e) => e.preventDefault());
  win.loadURL(START_URL);
}

app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
app.on('before-quit', () => { app.isQuitting = true; });
app.whenReady().then(() => {
  app.setName(PKG.productName);
  /* Un accent dans le nom (« Ciné ») ne doit pas finir dans l'en-tête User-Agent : il bloquerait le chargement des fichiers */
  app.userAgentFallback = app.userAgentFallback.normalize('NFD').replace(/[^\x20-\x7E]/g, '');
  if (process.platform !== 'darwin') Menu.setApplicationMenu(null);
  serveApp();
  setupPermissions();
  setupIpc();
  require('./socle-main.js').installer({app, ipcMain, shell, dialog, Notification, PKG, fenetre: () => win});
  LIC.gate(() => { createWindow(); setTimeout(checkUpdate, 8000); }, {url: `${SCHEME}://${HOST}/licence.html`, onWarn: (t) => setTimeout(() => { if (win) dialog.showMessageBox(win, {type: 'warning', message: t}); }, 4000)});
  app.on('activate', () => { if (win) win.show(); else if (BrowserWindow.getAllWindows().length === 0 && app.licenceOK) createWindow(); });
});
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
