# Repères pour Atelier Noël

- `index.html` définit le cadre de la PWA et les contrôles permanents. `style.css` regroupe le système visuel, les thèmes et les variantes responsives.
- `views.js` rend les vues de liste, de budget, par personne et de préparatifs. Les chaînes saisies par l’utilisateur passent par `html()` avant interpolation.
- `model.js` contient le schéma versionné, les migrations v2/v3, les calculs en centimes et le format des sauvegardes.
- `preparation.js` définit les statuts, les parcours valides, la prochaine action et les calculs d’avancement.
- `app.js` gère les interactions, l’état de l’appareil et les modales. Les écritures dans plusieurs onglets s’appuient sur les Web Locks quand le navigateur les fournit.
- `sharing.js` prépare la sélection commune au résumé, au lien de consultation et aux réservations. Le fragment de lien de consultation est compressé quand le navigateur le permet. Les fragments historiques `#s=` restent lisibles.
- `server.mjs` sert les fichiers publics et l’API facultative de réservation. Les permissions de création et de consultation du lien sont distinctes. Les secrets sont stockés sous forme hachée et l’unicité d’une réservation est assurée par SQLite.
- `manifest.json` et `service-worker.js` gèrent l’installation et la navigation hors ligne. À chaque livraison d’un changement des fichiers précachés, incrémentez la version du cache.
- Les tests se lancent avec `npm test`.

Pour ajouter un thème, déclarez son identifiant, son nom et son symbole dans `THEMES` dans `model.js`, puis ajoutez la palette et le motif à la suite des autres sélecteurs `[data-theme]`. Vérifiez la palette dans les vues et les fenêtres modales sur mobile et ordinateur.
