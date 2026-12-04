'use strict';
/* Atelier Bois — protection de l'application avant fabrication des installateurs :
   1. code de src/index.html compacté et rendu illisible dans app/index.html ;
   2. empreintes de tous les fichiers signées avec la clé privée de l'éditeur (app/integrity.json).
   Usage : ATELIER_SIGN_KEY=<clé privée> node tools/protect.js   (la clé est dans cle-privee-atelier-bois.json, champ « privee ») */
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
const ROOT = path.join(__dirname, '..'), SRC = path.join(ROOT, 'src', 'index.html'), OUT = path.join(ROOT, 'app', 'index.html');
const LIC = require(path.join(ROOT, 'licence.js'));
(async () => {
  let key = process.env.ATELIER_SIGN_KEY || '';
  const ki = process.argv.indexOf('--key'); if (ki > 0) key = process.argv[ki + 1] || '';
  try { const j = JSON.parse(key); key = j.privee || key; } catch (e) {}
  if (!key) { console.error('Clé privée absente (variable ATELIER_SIGN_KEY) : protection impossible.'); process.exit(1); }
  if (!fs.existsSync(SRC)) { fs.mkdirSync(path.dirname(SRC), {recursive: true}); fs.copyFileSync(OUT, SRC); }
  let html = fs.readFileSync(SRC, 'utf8');
  let terser = null; try { terser = require('terser'); } catch (e) { console.warn('terser absent : le code n’est pas compacté (npm i --no-save terser@5.36.0).'); }
  if (terser) {
    const parts = []; let last = 0, n = 0, gain = 0; const re = /<script(\s[^>]*)?>([\s\S]*?)<\/script>/gi; let m;
    while ((m = re.exec(html))) {
      const attrs = m[1] || '', code = m[2];
      parts.push(html.slice(last, m.index)); last = re.lastIndex;
      if (/\bsrc\s*=|type\s*=\s*["']?(application\/json|text\/plain|importmap|module)/i.test(attrs) || code.trim().length < 200) { parts.push(m[0]); continue; }
      try { const r = await terser.minify(code, {compress: {passes: 1}, mangle: true, toplevel: false, format: {comments: false, ascii_only: false}}); parts.push(`<script${attrs}>${r.code.replace(/<\/script/gi, '<\\/script')}</script>`); n++; gain += code.length - r.code.length; }
      catch (e) { console.warn('Script laissé tel quel :', e.message); parts.push(m[0]); }
    }
    parts.push(html.slice(last)); html = parts.join('');
    console.log(`${n} scripts compactés (${Math.round(gain / 1024)} Ko de moins).`);
  }
  fs.writeFileSync(OUT, html);
  const files = {}; LIC.integrityFiles(ROOT).forEach((r) => { files[r] = crypto.createHash('sha256').update(fs.readFileSync(path.join(ROOT, r))).digest('hex'); });
  const d = JSON.stringify({v: 1, date: new Date().toISOString().slice(0, 10), files});
  const pk = crypto.createPrivateKey({key: Buffer.concat([Buffer.from('302e020100300506032b657004220420', 'hex'), Buffer.from(key, 'base64')]), format: 'der', type: 'pkcs8'});
  const s = LIC.b64u(crypto.sign(null, Buffer.from(d, 'utf8'), pk));
  if (!LIC.verify(d, s)) { console.error('La clé privée ne correspond pas à la clé publique de l’application.'); process.exit(1); }
  fs.writeFileSync(path.join(ROOT, 'app', 'integrity.json'), JSON.stringify({d, s}));
  console.log(`Intégrité signée : ${Object.keys(files).length} fichiers.`);
})();
