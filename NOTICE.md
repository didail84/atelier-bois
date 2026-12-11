# Mentions et licences

Le **code** d'Atelier Bois est la propriété de Didier Beltran, tous droits réservés (voir `LICENSE`). Les composants ci-dessous gardent leur propre licence.

## Bibliothèques incluses — `app/lib/`

| Bibliothèque | Usage | Licence |
|---|---|---|
| [three.js](https://threejs.org) r128 | Vue 3D | MIT |
| [jsPDF](https://github.com/parallax/jsPDF) 2.5.1 | Export PDF | MIT |
| [SheetJS](https://sheetjs.com) 0.18.5 | Export Excel | Apache 2.0 |
| [JsBarcode](https://github.com/lindell/JsBarcode) 3.11.6 | Étiquettes code-barres | MIT |
| [PDF.js](https://mozilla.github.io/pdf.js/) 3.11.174 | Lecture des devis PDF | Apache 2.0 |

Chargé à la demande depuis Internet : [Tesseract.js](https://tesseract.projectnaptha.com) (lecture de texte dans les images, Apache 2.0).

## Services en ligne

Cartes et altitudes : Géoplateforme IGN (data.geopf.fr, apicarto.ign.fr), sous Licence Ouverte Etalab.

## Avertissement

Atelier Bois fournit des **pré-dimensionnements indicatifs** inspirés des Eurocodes, des DTU et des avis techniques publics. Ils ne remplacent pas une note de calcul établie par un bureau d'études, ni le contrôle des documents officiels des fabricants. Les prix intégrés sont des ordres de grandeur génériques à remplacer par les tiens.

## Intelligence artificielle

L'assistant IA utilise l'API Gemini de Google avec ta propre clé (gratuite) : les questions et le résumé du projet sont envoyés à Google uniquement quand tu poses une question.

## Electron

L'application de bureau utilise Electron (licence MIT) : https://www.electronjs.org

## Messagerie

Le fichier mail-moteur.js regroupe ImapFlow, Nodemailer et Mailparser (Andris Reinman, licence MIT) et leurs dépendances (licences MIT, ISC et BSD, textes à la fin du fichier). Les mails passent directement entre ton ordinateur (ou le serveur du bureau) et ta messagerie, sans service intermédiaire.
