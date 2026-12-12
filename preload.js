'use strict';
/* Pont entre la page et l'ordinateur : seulement les quelques fonctions dont l'appli a besoin. */
const {contextBridge, ipcRenderer} = require('electron');

const arg = process.argv.find((a) => a.startsWith('--desk-api='));
const name = arg ? arg.slice('--desk-api='.length) : '';

if (name === 'licence') {
  contextBridge.exposeInMainWorld('licence', {
    info: () => ipcRenderer.invoke('lic:info'),
    set: (t) => ipcRenderer.invoke('lic:set', String(t || '')),
    copier: () => ipcRenderer.invoke('lic:copier')
  });
} else if (/^[A-Za-z_$][\w$]*$/.test(name)) {
  contextBridge.exposeInMainWorld(name, {
    fetchJson: (url) => ipcRenderer.invoke('desk:fetchJson', url),
    gemini: (url, body) => ipcRenderer.invoke('desk:gemini', url, body),
    net: (url) => ipcRenderer.invoke('desk:net', url),
    netDevices: () => ipcRenderer.invoke('desk:netDevices'),
    licInfo: () => ipcRenderer.invoke('lic:info'),
    licOuvrir: () => ipcRenderer.invoke('lic:ouvrir'),
    ippInfo: (dev) => ipcRenderer.invoke('desk:ippInfo', dev),
    ippPrint: (dev, bytes, opts) => ipcRenderer.invoke('desk:ippPrint', dev, bytes, opts),
    osPrint: (o) => ipcRenderer.invoke('desk:osPrint', o),
    scanCaps: (dev) => ipcRenderer.invoke('desk:scanCaps', dev),
    scan: (dev, opts) => ipcRenderer.invoke('desk:scan', dev, opts),
    mail: (op, ...args) => ipcRenderer.invoke('desk:mail', op, args),
    mailClic: (cb) => { ipcRenderer.removeAllListeners('desk:mailClic'); ipcRenderer.on('desk:mailClic', (e, d) => cb(d)); },
    blender: {chemin: () => ipcRenderer.invoke('desk:blenderPath'), rendre: (glb, opts) => ipcRenderer.invoke('desk:blenderRender', glb, opts), arreter: () => ipcRenderer.invoke('desk:blenderStop'), progression: (cb) => { ipcRenderer.removeAllListeners('desk:blenderProgress'); ipcRenderer.on('desk:blenderProgress', (e, d) => cb(d)); }},
    readFile: (p) => ipcRenderer.invoke('desk:readFile', p),
    writeFile: (p, data) => ipcRenderer.invoke('desk:writeFile', p, data),
    chooseFolder: () => ipcRenderer.invoke('desk:chooseFolder'),
    pageShow: (url) => ipcRenderer.invoke('desk:pageShow', url),
    pageEval: (url, code) => ipcRenderer.invoke('desk:pageEval', url, code)
  });
}

/* Socle 2.0 : sauvegardes sur le disque, base commune, liens entre logiciels (fenêtre principale seulement) */
if (name !== 'licence') {
  contextBridge.exposeInMainWorld('socleDisque', {
    electron: true,
    listerSauvegardes: (l) => ipcRenderer.invoke('socle:listerSauvegardes', l),
    ecrireSauvegarde: (l, f, t, m) => ipcRenderer.invoke('socle:ecrireSauvegarde', l, f, t, m),
    lireSauvegarde: (l, id) => ipcRenderer.invoke('socle:lireSauvegarde', l, id),
    supprimerSauvegarde: (l, id) => ipcRenderer.invoke('socle:supprimerSauvegarde', l, id),
    copierVers: (d, l, f, t) => ipcRenderer.invoke('socle:copierVers', d, l, f, t),
    choisirDossier: () => ipcRenderer.invoke('socle:choisirDossier'),
    lireBase: () => ipcRenderer.invoke('socle:lireBase'),
    ecrireBase: (t) => ipcRenderer.invoke('socle:ecrireBase', t),
    enregistrerSous: (n, c) => ipcRenderer.invoke('socle:enregistrerSous', n, c),
    ouvrirExterne: (u) => ipcRenderer.invoke('socle:ouvrirExterne', u),
    notifier: (t, x) => ipcRenderer.invoke('socle:notifier', t, x),
    ouvrirLien: (u) => ipcRenderer.invoke('socle:ouvrirLien', u),
    surLien: (fn) => ipcRenderer.on('socle:lien', (e, url) => fn(url)),
    lireCommun: (n) => ipcRenderer.invoke('socle:lireCommun', n),
    ecrireCommun: (n, t) => ipcRenderer.invoke('socle:ecrireCommun', n, t),
    deposer: (d, f, t) => ipcRenderer.invoke('socle:deposer', d, f, t),
    relever: (d) => ipcRenderer.invoke('socle:relever', d),
    jeter: (d, f) => ipcRenderer.invoke('socle:jeter', d, f),
    infoAppli: () => ipcRenderer.invoke('socle:infoAppli'),
    lancer: (e) => ipcRenderer.invoke('socle:lancer', e),
    ranger: (o) => ipcRenderer.invoke('socle:ranger', o),
    bornes: () => ipcRenderer.invoke('socle:bornes'),
    placer: (b) => ipcRenderer.invoke('socle:placer', b),
    derniereVersion: (d) => ipcRenderer.invoke('socle:derniereVersion', d),
    espaceDisque: () => ipcRenderer.invoke('socle:espaceDisque'),
    toutCopier: () => ipcRenderer.invoke('socle:toutCopier'),
    plateforme: process.platform,
    pagePDF: (o) => ipcRenderer.invoke('socle:pagePDF', o),
    imprimer: (o) => ipcRenderer.invoke('socle:imprimer', o),
    enregistrerEnvoi: (l, n, c) => ipcRenderer.invoke('socle:enregistrerEnvoi', l, n, c),
    montrerFichier: (p) => ipcRenderer.invoke('socle:montrerFichier', p),
    ouvrirFichier: (p) => ipcRenderer.invoke('socle:ouvrirFichier', p),
    mailAvecPJ: (l, m) => ipcRenderer.invoke('socle:mailAvecPJ', l, m),
    lancerScanner: () => ipcRenderer.invoke('socle:lancerScanner'),
    nouveauxFichiers: (t) => ipcRenderer.invoke('socle:nouveauxFichiers', t),
    lireFichier: (p) => ipcRenderer.invoke('socle:lireFichier', p),
    piecesDossiers: (l) => ipcRenderer.invoke('socle:piecesDossiers', l),
    piecesLister: (l, d) => ipcRenderer.invoke('socle:piecesLister', l, d),
    pieceAjouter: (l, d, n, c) => ipcRenderer.invoke('socle:pieceAjouter', l, d, n, c),
    pieceSupprimer: (l, d, n) => ipcRenderer.invoke('socle:pieceSupprimer', l, d, n)
  });
}
