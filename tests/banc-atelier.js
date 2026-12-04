/* Banc d'essai du branchement du socle dans Atelier Bois — « npm test ».
   Vérifie que le socle est bien chargé, dans le bon ordre, embarqué dans l'installateur
   et protégé par le contrôle d'intégrité. Un seul cas faux = code de sortie 1. */
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm');
const R = path.join(__dirname, '..');
const lire = (f) => fs.readFileSync(path.join(R, f), 'utf8');
let ok = 0, ko = 0;
function cas(nom, cond) { if (cond) { ok++; console.log('  ✔ ' + nom); } else { ko++; console.log('  ✘ ' + nom); } }

const html = lire('app/index.html'), pkg = JSON.parse(lire('package.json'));
const iCss = html.indexOf('href="socle/socle.css"'), iJs = html.indexOf('src="socle/socle.js"'), iH = html.indexOf('src="socle/hote-atelier-bois.js"');
cas('Le socle est chargé à la fin de la page', iCss > 0 && iJs > iCss && iH > iJs && html.length - iH < 400);
cas('Les fichiers du socle existent', ['app/socle/socle.js', 'app/socle/socle.css', 'app/socle/hote-atelier-bois.js', 'socle-main.js'].every((f) => fs.existsSync(path.join(R, f))));
cas('Version identique (package.json / page)', html.includes(`AB_VERSION="${pkg.version}"`));
cas('Nouveautés de la version annoncées', html.includes(`['${pkg.version.split('.').slice(0, 2).join('.')}','`));
cas('socle-main.js est embarqué dans l’installateur', pkg.build.files.includes('socle-main.js'));
cas('socle-main.js est protégé par le contrôle d’intégrité', lire('licence.js').includes("'socle-main.js'"));
cas('main.js installe le socle avant le contrôle de licence', /socle-main\.js'\)\.installer\(.*\);\s*LIC\.gate/.test(lire('main.js')));
cas('Le pont socleDisque n’est pas donné à la fenêtre de licence', /if \(name !== 'licence'\) \{\s*contextBridge\.exposeInMainWorld\('socleDisque'/.test(lire('preload.js')));
for (const f of ['app/socle/hote-atelier-bois.js', 'socle-main.js', 'main.js', 'preload.js', 'licence.js']) {
  let bon = true; try { new vm.Script(lire(f), {filename: f}); } catch (e) { bon = false; }
  cas('Syntaxe correcte : ' + f, bon);
}
const hote = lire('app/socle/hote-atelier-bois.js');
cas('Atelier Bois garde sa recherche Ctrl+K et son Ctrl+Z', /'Ctrl\+K', 'Ctrl\+Z'/.test(hote));
cas('La clé de l’assistant IA n’est pas dans les sauvegardes', !/'atelierbois\.ia'/.test(hote));
cas('Toutes les clés de projet « structubois. » sont suivies', /prefixe: 'structubois\.'/.test(hote));
if (process.env.ATELIER_FAUX === '1') cas('Cas faussé volontairement (ATELIER_FAUX=1)', false);
console.log(`\nBanc Atelier Bois : ${ok} réussi(s), ${ko} échoué(s)`);
fs.writeFileSync(path.join(R, 'controle-atelier.json'), JSON.stringify({ok: ko === 0, reussis: ok, echecs: ko, version: pkg.version, date: new Date().toISOString()}, null, 1));
process.exit(ko ? 1 : 0);
