'use strict';
/* Atelier Bois — licence par ordinateur, liste de blocage à distance et contrôle d'intégrité.
   Signatures Ed25519 : seule la clé privée de l'éditeur (Générateur de licences) peut produire
   une licence ou une liste de blocage valide ; l'application ne contient que la clé publique. */
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

const PUB = '2klBBnohM4TZ0af1a177fCXmlwXtmiUNv+zlrrNpPbg=';
const REVOC_URLS = [
  'https://raw.githubusercontent.com/didail84/atelier-bois-diffusion/main/revocations.json',
  'https://raw.githubusercontent.com/didail84/atelier-bois/main/revocations.json'
];
const GRACE_JOURS = 15;
const ESSAI_JOURS = 30;
const DAY = 86400000;

function pubKey() { return crypto.createPublicKey({key: Buffer.concat([Buffer.from('302a300506032b6570032100', 'hex'), Buffer.from(PUB, 'base64')]), format: 'der', type: 'spki'}); }
const b64u = (b) => Buffer.from(b).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64u = (s) => Buffer.from(String(s).replace(/-/g, '+').replace(/_/g, '/'), 'base64');
function verify(data, sig) { try { return crypto.verify(null, Buffer.from(data, 'utf8'), pubKey(), Buffer.isBuffer(sig) ? sig : unb64u(sig)); } catch (e) { return false; } }

/* Identifiant de l'ordinateur : système, processeur, mémoire et carte réseau principale (jamais envoyé ailleurs) */
function machineId() {
  const ifs = os.networkInterfaces(), pref = /^(en0|eth0|Ethernet|Wi-?Fi|wlan0|WLAN|Connexion au réseau local)$/i, skip = /^(lo|veth|docker|br-|vmnet|vboxnet|utun|awdl|llw|bridge|vEthernet|VirtualBox|VMware|Hyper-V|tap|tun|zt|wg|Npcap|Bluetooth)/i;
  let mac = '';
  const list = [];
  for (const [n, l] of Object.entries(ifs)) {
    if (skip.test(n)) continue;
    (l || []).forEach((a) => { if (!a.internal && a.mac && a.mac !== '00:00:00:00:00:00') list.push([n, a.mac.toLowerCase()]); });
  }
  const p = list.find(([n]) => pref.test(n)); mac = p ? p[1] : (list.map((x) => x[1]).sort()[0] || '');
  const base = [process.platform, os.arch(), ((os.cpus()[0] || {}).model || '').trim(), Math.round(os.totalmem() / 2 ** 30), mac || os.hostname()].join('|');
  const h = crypto.createHash('sha256').update(base).digest(), A = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let s = ''; for (let i = 0; i < 10; i++) s += A[h[i] % 32];
  return 'AB-' + s.slice(0, 5) + '-' + s.slice(5);
}

/* Licence : « ABL1.<données>.<signature> » */
function readLicence(text) {
  const t = String(text || '').replace(/\s+/g, '');
  if (!t) return {ok: false, raison: 'Aucune licence n’est encore activée sur cet ordinateur.'};
  const m = t.match(/^ABL1\.([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]+)$/);
  if (!m) return {ok: false, raison: 'Ce texte n’est pas une licence Atelier Bois.'};
  if (!verify(m[1], m[2])) return {ok: false, raison: 'Licence falsifiée ou abîmée (signature invalide).'};
  let d; try { d = JSON.parse(unb64u(m[1]).toString('utf8')); } catch (e) { return {ok: false, raison: 'Licence illisible.'}; }
  return {ok: true, d, texte: t};
}
function checkLicence(text, id, now = Date.now()) {
  const r = readLicence(text); if (!r.ok) return r;
  const d = r.d;
  if (d.m !== id && d.m !== '*') return {ok: false, raison: `Licence prévue pour l’ordinateur ${d.m}, celui-ci est ${id}.`, d};
  if (d.e && now > Date.parse(d.e + 'T23:59:59')) return {ok: false, raison: `Licence expirée le ${d.e.split('-').reverse().join('/')}.`, d};
  return {ok: true, d, texte: r.texte};
}
function checkRevocation(json, d) {
  try {
    const o = typeof json === 'string' ? JSON.parse(json) : json; if (!o || !o.d || !o.s) return {ok: true, signe: false};
    const data = typeof o.d === 'string' ? o.d : JSON.stringify(o.d);
    if (!verify(data, o.s)) return {ok: true, signe: false};
    const L = JSON.parse(data), bl = new Set([...(L.machines || []), ...(L.licences || [])]);
    if (d.essai) { if (L.essais === false) return {ok: false, raison: 'Les essais gratuits ont été arrêtés par l’éditeur : demande une licence pour continuer.', signe: true}; if (bl.has(d.m)) return {ok: false, raison: 'Cet ordinateur a été bloqué par l’éditeur.', signe: true}; return {ok: true, signe: true}; }
    if ((d.m !== '*' && bl.has(d.m)) || (d.id && bl.has(d.id))) return {ok: false, raison: 'Cette licence a été bloquée par l’éditeur.', signe: true};
    return {ok: true, signe: true};
  } catch (e) { return {ok: true, signe: false}; }
}

/* Essai gratuit au premier lancement : date de départ gardée à deux endroits (dossier de l'application et dossier
   personnel, qui restent après une désinstallation) et scellée avec le code de l'ordinateur. */
function essaiFichiers(dir) { const h = os.homedir(); return [path.join(dir, 'essai.json'), path.join(h, process.platform === 'win32' ? path.join('AppData', 'Local', '.atelierbois-e') : (process.platform === 'darwin' ? path.join('Library', 'Application Support', '.atelierbois-e') : '.atelierbois-e'))]; }
const sceau = (id, t0) => crypto.createHmac('sha256', crypto.createHash('sha256').update('atelier-bois-essai|' + id).digest()).update(String(t0)).digest('hex').slice(0, 32);
function essaiEcrire(fichiers, id, t0) { const txt = JSON.stringify({t0, h: sceau(id, t0)}); for (const f of fichiers) { try { fs.mkdirSync(path.dirname(f), {recursive: true}); fs.writeFileSync(f, txt); } catch (e) {} } }
function essaiLire(fichiers, id, now = Date.now()) {
  let t0 = null, abime = false, manque = false;
  for (const f of fichiers) { let o; try { o = JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { if (fs.existsSync(f)) abime = true; else manque = true; continue; }
    if (!o || !isFinite(o.t0) || o.h !== sceau(id, o.t0)) { abime = true; continue; } t0 = t0 == null ? o.t0 : Math.min(t0, o.t0); }
  if (abime) return {t0: 0, nouveau: false, abime: true};
  if (t0 == null) { essaiEcrire(fichiers, id, now); return {t0: now, nouveau: true}; }
  if (manque) essaiEcrire(fichiers, id, t0);
  return {t0, nouveau: false};
}
function etatEssai(fichiers, id, now = Date.now()) {
  const e = essaiLire(fichiers, id, now), passe = Math.floor((now - e.t0) / DAY), restants = ESSAI_JOURS - passe;
  const fin = new Date(e.t0 + ESSAI_JOURS * DAY).toISOString().slice(0, 10);
  if (e.abime) return {ok: false, raison: 'L’essai gratuit n’est plus valable sur cet ordinateur : demande une licence.', restants: 0, fin};
  if (restants <= 0) return {ok: false, raison: `L’essai gratuit de ${ESSAI_JOURS} jours est terminé (le ${fin.split('-').reverse().join('/')}) : envoie le code de cet ordinateur pour recevoir ta licence.`, restants: 0, fin, termine: true};
  return {ok: true, restants, fin, t0: e.t0, nouveau: e.nouveau};
}

/* Intégrité : empreintes SHA-256 de tous les fichiers de l'application, signées */
function walk(dir, base, out) { for (const n of fs.readdirSync(dir)) { const p = path.join(dir, n), r = path.relative(base, p).split(path.sep).join('/'); const st = fs.statSync(p); if (st.isDirectory()) walk(p, base, out); else out.push(r); } return out; }
function integrityFiles(root) { return walk(path.join(root, 'app'), root, []).filter((f) => f !== 'app/integrity.json').concat(['main.js', 'preload.js', 'reseau.js', 'licence.js', 'socle-main.js']).filter((f) => fs.existsSync(path.join(root, f))).sort(); }
function checkIntegrity(root) {
  const f = path.join(root, 'app', 'integrity.json');
  if (!fs.existsSync(f)) return {ok: true, nonProtege: true};
  let o; try { o = JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { return {ok: false, raison: 'Fichier de contrôle illisible.'}; }
  if (!o || typeof o.d !== 'string' || !verify(o.d, o.s)) return {ok: false, raison: 'Fichier de contrôle falsifié.'};
  const L = JSON.parse(o.d).files || {};
  for (const [rel, h] of Object.entries(L)) {
    const p = path.join(root, rel); if (!fs.existsSync(p)) return {ok: false, raison: `Fichier manquant : ${rel}`};
    if (crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex') !== h) return {ok: false, raison: `Fichier modifié : ${rel}`};
  }
  const now = integrityFiles(root).filter((r) => !L[r]);
  if (now.length) return {ok: false, raison: `Fichier ajouté : ${now[0]}`};
  return {ok: true};
}

/* ---------- Électron : contrôle au lancement ---------- */
function gate(start, opts = {}) {
  const {app, BrowserWindow, ipcMain, dialog, net, clipboard, shell} = require('electron');
  const dir = app.getPath('userData'), fLic = path.join(dir, 'licence.txt'), fEt = path.join(dir, 'licence-etat.json');
  const id = machineId();
  const rd = (f) => { try { return fs.readFileSync(f, 'utf8'); } catch (e) { return ''; } };
  const etat = () => { try { return JSON.parse(rd(fEt) || '{}'); } catch (e) { return {}; } };
  const saveEtat = (o) => { try { fs.mkdirSync(dir, {recursive: true}); fs.writeFileSync(fEt, JSON.stringify(o)); } catch (e) {} };
  let licWin = null, started = false;

  if (app.isPackaged) {
    const ig = checkIntegrity(path.join(__dirname));
    if (!ig.ok && !ig.nonProtege) { dialog.showErrorBox('Atelier Bois — version non officielle', `${ig.raison}\n\nL’application a été modifiée et ne peut pas s’ouvrir. Réinstalle la version officielle.`); app.quit(); return; }
  }
  const fetchText = (url) => new Promise((res) => {
    let done = false; const t = setTimeout(() => { if (!done) { done = true; res({err: true}); } }, 7000);
    try { const rq = net.request({url, redirect: 'follow'}); let b = ''; rq.on('response', (r) => { r.on('data', (c) => b += c); r.on('end', () => { if (!done) { done = true; clearTimeout(t); res({status: r.statusCode, body: b}); } }); r.on('error', () => { if (!done) { done = true; clearTimeout(t); res({err: true}); } }); });
      rq.on('error', () => { if (!done) { done = true; clearTimeout(t); res({err: true}); } }); rq.end(); } catch (e) { done = true; clearTimeout(t); res({err: true}); }
  });
  async function revocation(d) {
    const e = etat(); let reached = false;
    for (const u of (opts.revocUrls || REVOC_URLS)) {
      const r = await fetchText(u + '?t=' + Date.now());
      if (r.err) continue;
      reached = true;
      if (r.status === 200) { const c = checkRevocation(r.body, d); if (!c.ok) return c; if (c.signe) break; }
    }
    if (reached) { e.lastOk = Date.now(); saveEtat(e); return {ok: true}; }
    const last = e.lastOk || Date.parse((d.i || '1970-01-01') + 'T00:00:00');
    const reste = GRACE_JOURS - Math.floor((Date.now() - last) / DAY);
    if (reste < 0) return {ok: false, raison: `Pas de connexion Internet depuis plus de ${GRACE_JOURS} jours : connecte l’ordinateur une fois pour vérifier la licence.`};
    return {ok: true, horsLigne: reste};
  }
  async function check() {
    const e = etat(), now = Date.now();
    if (e.lastSeen && now < e.lastSeen - 2 * DAY) return {ok: false, raison: 'L’horloge de l’ordinateur a été reculée : remets la date et l’heure exactes.'};
    const texte = rd(fLic);
    if (!texte.trim()) {
      const es = etatEssai(essaiFichiers(dir), id, now); if (!es.ok) return Object.assign({essaiFini: true}, es);
      const rv = await revocation({m: id, essai: true, i: new Date(es.t0).toISOString().slice(0, 10)}); if (!rv.ok) return Object.assign({essaiFini: true}, rv);
      e.lastSeen = Math.max(now, e.lastSeen || 0); saveEtat(e);
      return {ok: true, essai: {restants: es.restants, fin: es.fin}, horsLigne: rv.horsLigne};
    }
    const lic = checkLicence(texte, id, now); if (!lic.ok) return lic;
    const rv = await revocation(lic.d); if (!rv.ok) { try { fs.unlinkSync(fLic); } catch (x) {} return rv; }
    e.lastSeen = Math.max(now, e.lastSeen || 0); saveEtat(e);
    return {ok: true, d: lic.d, horsLigne: rv.horsLigne};
  }
  ipcMain.handle('lic:info', async () => { const c = await check(); return {machine: id, ok: c.ok, raison: c.raison || '', nom: c.d ? c.d.n : '', fin: c.d ? c.d.e : '', toutes: !!(c.d && c.d.m === '*'), essai: c.essai || null, essaiJours: ESSAI_JOURS}; });
  ipcMain.handle('lic:ouvrir', () => { showLicence(''); return true; });
  ipcMain.handle('lic:copier', () => { clipboard.writeText(id); return true; });
  ipcMain.handle('lic:mail', (ev, adr) => { shell.openExternal(`mailto:${encodeURIComponent(adr || '')}?subject=${encodeURIComponent('Licence Atelier Bois')}&body=${encodeURIComponent('Code de l’ordinateur : ' + id)}`); return true; });
  ipcMain.handle('lic:set', async (ev, text) => {
    const c = checkLicence(text, id); if (!c.ok) return {ok: false, raison: c.raison};
    try { fs.mkdirSync(dir, {recursive: true}); fs.writeFileSync(fLic, c.texte); } catch (e) { return {ok: false, raison: 'Impossible d’enregistrer la licence : ' + e.message}; }
    const k = await check(); if (!k.ok) return {ok: false, raison: k.raison};
    setTimeout(() => { const go = !started; started = true; if (go) start(); if (licWin) { const w = licWin; licWin = null; w.destroy(); } }, 300);
    return {ok: true, nom: k.d.n};
  });
  function showLicence(raison) {
    if (licWin) { licWin.focus(); return; }
    licWin = new BrowserWindow({width: 620, height: 640, resizable: true, title: 'Atelier Bois — licence', backgroundColor: '#F3EFE8', autoHideMenuBar: true,
      webPreferences: {preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true, additionalArguments: ['--desk-api=licence']}});
    licWin.loadURL(opts.url + '#' + encodeURIComponent(raison || ''));
    licWin.on('closed', () => { licWin = null; if (!started) app.quit(); });
  }
  check().then((c) => { if (c.ok) { started = true; start(); if (c.horsLigne != null && c.horsLigne < 5 && opts.onWarn) opts.onWarn(`Licence vérifiée hors ligne : connecte l’ordinateur à Internet dans les ${c.horsLigne} jours.`);
      else if (c.essai && c.essai.restants <= 5 && opts.onWarn) opts.onWarn(`Essai gratuit : il reste ${c.essai.restants} jour${c.essai.restants > 1 ? 's' : ''}. Envoie le code de cet ordinateur (Accueil → Licence) pour recevoir ta licence.`); } else showLicence(c.raison); });
  /* contrôle de blocage toutes les 6 heures pendant l'utilisation */
  setInterval(async () => { const c = await check(); if (!c.ok && started) { if (c.termine) { if (opts.onWarn) opts.onWarn(c.raison + ' Le logiciel reste ouvert jusqu’à sa fermeture.'); return; } dialog.showErrorBox('Atelier Bois — licence', c.raison); app.quit(); } }, 6 * 3600 * 1000);
}

module.exports = {machineId, readLicence, checkLicence, checkRevocation, checkIntegrity, integrityFiles, gate, verify, b64u, unb64u, PUB, ESSAI_JOURS, essaiFichiers, essaiLire, essaiEcrire, etatEssai, sceau};
