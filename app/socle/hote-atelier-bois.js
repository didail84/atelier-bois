/*
 * Atelier Bois — branchement du socle 2.0 (mode intégré)
 * ------------------------------------------------------------------
 * Atelier Bois a déjà sa recherche Ctrl+K, son historique des versions de projet, son thème
 * et sa barre d'état : le socle ne les remplace pas. Il ajoute ce qui manquait :
 *  - sauvegardes automatiques (une par jour, toutes les 30 min si modifié, avant chaque mise à jour)
 *    et restauration, dans Réglages communs (Ctrl+, ou bouton ⚙ de la barre d'état) ;
 *  - corbeille 30 jours pour les projets supprimés ;
 *  - base commune avec les autres logiciels (les projets deviennent des chantiers partagés) ;
 *  - journal des plantages avec signalement GitHub prérempli ;
 *  - profils, code de verrouillage, mode démo, taille du texte, lecture à voix haute ;
 *  - alertes du jour (stock bas) dans le centre de notifications.
 */
(function () {
  'use strict';
  var S = window.Socle;
  if (!S) return;
  var V = window.AB_VERSION || '2.30.0';

  function ouvrirOnglet(t) { var b = document.querySelector('.tab[data-tab="' + t + '"]'); if (b) b.click(); }
  function projets() { try { return lsGet(LS_PROJ) || {}; } catch (e) { return {}; } }
  function ouvrirProjet(nom) {
    var d = projets()[nom]; if (!d) return;
    try { setProject(Object.assign({}, DEFAULT_PROJECT, d)); fillSelects(); V3.fitted = false; VARIANTS = null; run(); S.notifications.toast('Projet « ' + nom + ' » ouvert', 'ok'); }
    catch (e) { S.plantages.noter(e, 'ouvrir projet'); }
  }

  S.init({
    logiciel: 'Atelier Bois', version: V, suite: 'chantier', prefixe: 'structubois.',
    /* réglages et bibliothèques propres à Atelier Bois (la clé IA reste hors des sauvegardes) */
    cles: ['atelierbois.modeles', 'atelierbois.livres', 'atelierbois.reglages', 'atelierbois.seuils', 'atelierbois.profils', 'atelierbois.bilan', 'atelierbois.hist', 'atelierbois.mail', 'atelierbois.editdecor', 'atelierbois.prixprep'],
    depot: 'didail84/atelier-bois',
    recharger: function (cle) {
      if (cle === 'structubois.courant') {
        try { setProject(Object.assign({}, DEFAULT_PROJECT, lsGet(LS_CUR) || {})); fillSelects(); V3.fitted = false; VARIANTS = null; run(); return; } catch (e) { /* sinon rechargement complet */ }
      }
      location.reload();
    },
    demo: {noms: ['nom', 'client', 'contact', 'responsable', 'maitreOuvrage', 'moa'], villes: ['ville', 'commune', 'adresse', 'lieu'], prix: ['prix', 'pu', 'prixUnitaire', 'montant']}
  });

  /* Atelier Bois garde sa propre barre d'état, sa recherche, son historique et son thème */
  S.raccourcis = S.raccourcis.filter(function (r) { return ['Ctrl+K', 'Ctrl+Z', 'Ctrl+Maj+Z', 'Ctrl+Maj+D', 'Ctrl+P', 'F1'].indexOf(r.combo) < 0; });
  S.ui.installer({barre: false});
  /* les panneaux du socle s'arrêtent au-dessus de la barre d'état d'Atelier Bois */
  var st = document.createElement('style'); st.textContent = '.sc-panneau{bottom:30px}'; document.head.appendChild(st);

  /* Bouton ⚙ « Réglages communs » ajouté dans la barre d'état d'Atelier Bois (elle est redessinée souvent) */
  function poserBouton() {
    var b = document.getElementById('ab47-etat');
    if (!b || b.querySelector('.ab-sc-reg')) return;
    var x = document.createElement('button');
    x.type = 'button'; x.className = 'ab47-eb ab-sc-reg'; x.title = 'Réglages communs : sauvegardes, corbeille, profils, verrouillage (Ctrl+,)';
    x.textContent = '⚙ Sauvegardes et réglages';
    x.onclick = function () { S.ui.reglages(); };
    var n = document.createElement('button');
    n.type = 'button'; n.className = 'ab47-eb ab-sc-notif'; n.title = 'Notifications'; n.textContent = '🔔';
    n.onclick = function () { S.notifications.ouvrirCentre(); };
    var fin = b.lastElementChild;
    b.insertBefore(n, fin); b.insertBefore(x, fin);
  }
  new MutationObserver(poserBouton).observe(document.body, {childList: true, subtree: true});
  poserBouton();

  /* ---------- La recherche d'Atelier Bois connaît aussi la base commune ---------- */
  S.recherche.source('Projets', function () {
    return Object.keys(projets()).map(function (n) { var p = projets()[n] || {}; return {titre: n, sous: (p.type || 'projet') + (p.L && p.W ? ' · ' + p.L + ' × ' + p.W + ' m' : ''), type: 'projet', id: n, ouvrir: function () { ouvrirProjet(n); }}; });
  });

  /* ---------- Alertes du jour ---------- */
  S.alertes.source(function () {
    var t = [];
    try {
      var st = stkStocks();
      STK.S.articles.forEach(function (a) { if (a.seuil > 0 && (st[a.code] || 0) <= a.seuil) t.push({texte: 'Stock bas : ' + (a.designation || a.code) + ' (' + (st[a.code] || 0) + ' ' + (a.unite || '') + ')', niveau: 'warn', ouvrir: function () { ouvrirOnglet('stock'); }}); });
    } catch (e) { /* stock pas chargé */ }
    return t;
  });
  setTimeout(function () {
    var a = S.alertes.du_jour().filter(function (x) { return x.niveau === 'warn' || x.niveau === 'bad'; });
    if (a.length) S.notifications.ajouter(a.length + ' alerte(s) aujourd’hui : ' + a[0].texte + (a.length > 1 ? '…' : ''), 'warn');
  }, 4000);

  /* ---------- Base commune : les projets deviennent des chantiers partagés ---------- */
  S.base.charger().then(function (b) {
    var deja = {}; b.chantier.forEach(function (c) { deja[S.u.norm(c.nom)] = true; });
    Object.keys(projets()).forEach(function (n) {
      if (n && n !== 'Sans nom' && !deja[S.u.norm(n)]) S.base.enregistrer('chantier', {nom: n, source: 'Atelier Bois'}, true);
    });
  }).catch(function () {});
  S.sur('ouvrir', function (o) { if (o && o.type === 'chantier' && o.id) { S.base.liste('chantier').then(function (l) { var c = l.find(function (x) { return x.id === o.id; }); if (c && projets()[c.nom]) ouvrirProjet(c.nom); }); } });

  /* ---------- Corbeille et badges sur les projets ---------- */
  S.badges.definir({id: 'ab-10-projets', nom: '10 projets enregistrés', icone: '🪵', compteur: 'projet-enregistre', seuil: 10});
  try {
    var save0 = Store.save.bind(Store);
    Store.save = function (P) { try { S.badges.gagner('projet-enregistre', 5, 'Projet « ' + (P.nom || '') + ' » enregistré'); } catch (e) { /* rien */ } return save0.apply(Store, arguments); };
    var rem0 = Store.remove.bind(Store);
    Store.remove = function (nom) { var d = projets()[nom]; if (d) S.corbeille.jeter('projet', d, nom, function (o) { Store.save(o); }); return rem0.apply(Store, arguments); };
    S.corbeille.quandRestaurer('projet', function (o) { Store.save(o); });
  } catch (e) { /* Store absent */ }

  /* ---------- Aide ---------- */
  S.aide.page({titre: 'Retrouver une ancienne version de mes données', texte: 'Bouton « ⚙ Sauvegardes et réglages » en bas de l’écran (ou Ctrl+,) › Sauvegardes : une copie par jour, une toutes les 30 minutes en cas de modification, et une avant chaque mise à jour. « Restaurer » remet les données (l’état actuel est sauvegardé avant). L’historique d’un seul projet reste dans le menu du projet.'});
  S.aide.page({titre: 'Un projet supprimé par erreur', texte: 'Réglages communs › Corbeille : les projets supprimés y restent 30 jours.'});
  S.aide.page({titre: 'Montrer le logiciel sans dévoiler mes chantiers', texte: 'Réglages communs › Avancé › Mode démo : noms, adresses et prix sont remplacés par des valeurs fictives.'});

  /* ---------- Socle 3.0 : Le Carrefour — nouveautés, prochainement, liens avec les autres logiciels ---------- */
  var SC = window.Socle;
  SC.conf.nouveautes = [{version: '2.30.0', date: '2026-12-12', lignes: [
    "Envoyer (📤 en bas de la fenêtre, Ctrl+Maj+E) : par WhatsApp ou par mail, avec le PDF de l’écran affiché ; carnet de contacts commun à tous les logiciels.",
    "Imprimer (🖨, Ctrl+P) : avec l’en-tête de la société, la date, les numéros de page et la mention © DIDIER BELTRAN en pied de page.",
    "Documents et photos (📎, Ctrl+Maj+J) : pièces jointes rangées par dossier ; Numériser avec le scanner de l’ordinateur, la caméra ou une photo — recadrée, contrastée, plusieurs pages réunies en un seul PDF."
  ]}, {version: '2.29.1', date: '2026-12-09', lignes: [
    'Mention de propriété en bas de la fenêtre : © DIDIER BELTRAN — Toute reproduction et modification du logiciel est interdite.',
    'Fiabilité : une dimension impossible (infinie ou démesurée, y compris dans les cotes imposées) arrête le calcul avec un message clair au lieu de figer la fenêtre.',
    'Chantier et devis : recalcul regroupé après une série de saisies (jusqu’à 2 s d’attente par champ auparavant), quantités et prix négatifs ou illisibles ignorés.'
  ]}, {version: '2.29.0', date: '2026-12-05', lignes: [
    {texte: 'Le Carrefour (Ctrl+Maj+K) : tous vos logiciels en tuiles, « Reprendre » là où vous en étiez, chercher dans tous les logiciels, santé de l’ensemble, copie de toutes les sauvegardes sur clé USB ou NAS.', aller: function () { window.Socle.carrefour.ouvrir(); }},
    {texte: 'Réglages communs : thème, taille du texte, densité, langue, niveau d’affichage, clé de l’assistant IA, code de verrouillage, profils et en-tête société (PDF, devis) — changés une fois, appliqués dans tous les logiciels.', aller: function () { window.Socle.ui.reglages('communs'); }},
    {texte: 'Fenêtre : Ctrl+Alt+← → ↑ ↓ rangent la fenêtre sur une moitié de l’écran (Ctrl+Alt+Entrée : grande), bords des panneaux à tirer à la souris, dispositions mémorisées, mode chantier à gros boutons (Ctrl+Alt+M).', aller: function () { window.Socle.fenetre.ouvrirDispositions(); }},
    'Passer d’un logiciel à l’autre : Ctrl+Maj+1 à 9 pour vos favoris, « Côte à côte » pour en ouvrir un à droite de celui-ci, fiche chantier commune, presse-papiers chantier.',
    'Niveau d’affichage des calculs : Simple (la réponse en clair), Détail ou Expert (Réglages communs › Affichage).',
    {texte: 'Prochainement : votez pour les nouveautés qui vous serviraient et notez vos idées (Ctrl+K › « Mon idée »).', aller: function () { window.Socle.carrefour.ouvrirProchainement(); }}
  ]}].concat(SC.conf.nouveautes || []);
  SC.conf.prochainement = [
    {id: "fleche", titre: "Flèche et vibrations des planchers", texte: "Vérification Eurocode 5 (confort au pas, ponton, terrasse)."},
    {id: "debit", titre: "Liste de débit optimisée", texte: "Placement des pièces dans les longueurs du commerce pour réduire les chutes."},
    {id: "plans3d", titre: "Plans 3D cotés en PDF", texte: "Vues éclatées et cotes de chaque pièce."}
  ];

  if (typeof Store !== 'undefined' && Store.save) { var sv3 = Store.save; Store.save = function (P) { try { SC.carrefour.noter({type: 'projet', titre: 'Projet ' + ((P && P.nom) || ''), chantier: P && P.nom}); } catch (e) { /* rien */ } return sv3.apply(Store, arguments); }; }
})();
