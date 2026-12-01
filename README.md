# Atelier Noël

Atelier Noël est un carnet de cadeaux pour retrouver ses idées, suivre les achats et préparer une occasion. Il fonctionne sur téléphone et ordinateur et s’installe depuis un navigateur compatible.

## Utilisation

- **Liste** pour noter une idée dès que le cadeau et son destinataire sont connus. Les raccourcis permettent de retrouver les cadeaux à acheter ou à emballer. Ouvrez la recherche et les filtres pour afficher les idées, les livraisons, les cadeaux prêts ou trier la liste.
- **Par personne** pour consulter les cadeaux d’un proche et définir un plafond individuel. **Budget** affiche le prix prévu, le montant réellement payé et une estimation du total final. Les achats dont le prix payé manque restent signalés.
- **Préparatifs** pour passer de l’achat à la réception puis à l’emballage. Enregistrez l’achat en magasin ou choisissez une commande à domicile ou en point relais. Le suivi indique l’expédition, la livraison et, en relais, le retrait. Ouvrez la fiche pour corriger une étape ou modifier la date estimée. Les actions d’avancement et la suppression proposent une annulation.
- **Occasions** dans les options du carnet pour nommer ou archiver une liste, choisir son thème et reprendre ses destinataires. Le bouton palette donne accès aux six thèmes illustrés. La palette et les décorations suivent l’occasion active. Les cadeaux des archives restent consultables.
- **Partage** pour choisir les cadeaux visibles, prévisualiser le contenu, puis copier un résumé ou un lien en lecture seule. Les prix et les notes sont masqués par défaut. Les liens de consultation transportent la sélection dans le fragment de l’URL. Les modifications ultérieures du carnet nécessitent un nouveau lien de consultation.

## Calcul de l’avancement

Le calcul divise les étapes terminées par les étapes utiles au parcours du cadeau. Un achat en magasin compte une étape d’acquisition, une commande à domicile en compte trois et un colis en point relais en compte quatre, dont le retrait. Le calcul ajoute l’emballage quand il est nécessaire. Un emballage déjà fait à l’achat compte comme terminé. Une dispense d’achat ou d’emballage retire les étapes correspondantes.

La fiche, la liste, la vue par personne et les préparatifs affichent le même avancement. La barre globale affiche la moyenne des cadeaux et atteint 100 % lorsque tous sont prêts. Une idée reste à 0 % jusqu’à ce qu’elle soit retenue et préparée.

## Lancer l’application

Utilisez [Node.js 24 LTS](https://nodejs.org/) pour démarrer le serveur.

```sh
npm start
```

Ouvrez [http://127.0.0.1:3000/](http://127.0.0.1:3000/). L’application utilise les modules Node.js et SQLite intégrés. Aucun paquet npm n’est nécessaire.

Le carnet, le partage par instantané et les sauvegardes peuvent également être servis par un hébergement statique tel que GitHub Pages. Cette commande lance un essai local du mode statique.

```sh
python3 -m http.server 4173
```

L’installation PWA et le mode hors ligne requièrent HTTPS ou localhost. Une première visite en ligne prépare le cache.

## Réservations en direct

Le serveur Node.js permet à plusieurs proches de réserver les cadeaux d’une sélection depuis leurs appareils. Le lien peut être utilisé par toute personne qui le reçoit. Les invités voient les cadeaux déjà réservés. La personne qui a créé le lien voit également les prénoms saisis et peut libérer une réservation ou fermer le lien.

Le serveur conserve la sélection publiée et les réservations pendant **30 jours**. Le carnet personnel et son historique restent dans le navigateur. Les statuts de réservation évoluent en direct, tandis que le contenu publié correspond au moment de la création du lien. L’organisateur peut fermer le lien et en créer un nouveau après avoir changé la sélection.

Pour le mettre en service, utilisez un hôte Node.js avec un nom HTTPS et un volume persistant. Le serveur accepte les variables suivantes.

| Variable | Valeur par défaut | Rôle |
| --- | --- | --- |
| `HOST` | `127.0.0.1` | Adresse d’écoute. Utilisez `0.0.0.0` si votre plateforme le demande. |
| `PORT` | `3000` | Port HTTP interne. |
| `ATELIER_DATA_DIR` | `.atelier-data` | Répertoire de la base SQLite. Montez ici le volume persistant. |

Placez le serveur derrière un proxy HTTPS ou utilisez la terminaison TLS de votre hébergeur. Démarrez une instance par base. Préservez l’origine web actuelle si vous migrez une installation existante et souhaitez garder l’accès direct à son stockage local.

## Sauvegarde et migration

L’application migre automatiquement les données v2 et v3 sur la même origine et garde le stockage d’origine. Elle accepte aussi les anciens liens de consultation, les sauvegardes JSON des anciennes versions et les fichiers CSV/TSV. Une sauvegarde au format v4 contient les occasions, les archives, les cadeaux, les destinataires, les lieux et les budgets. Les liens de réservation en cours se gèrent sur l’appareil qui les a créés.

Pour changer d’appareil ou d’adresse web, exportez une sauvegarde dans les options du carnet, puis importez-la depuis la nouvelle installation. L’import fusionne les cadeaux et conserve les entrées déjà présentes.

Les fichiers CSV/TSV acceptent une ligne d’en-tête et les colonnes `destinataire, lieu, cadeau, prix, achat, acquisition, emballage, date estimée, mode de livraison`. Les deux dernières sont facultatives. La date estimée suit le format `AAAA-MM-JJ`. Le point-virgule, la virgule, la tabulation, les guillemets et les montants français sont pris en charge.

## Vérification

```sh
npm test
```

Les tests couvrent la migration, les sauvegardes, les étapes, les liens privés et les réservations simultanées. Les polices Instrument Serif et Space Grotesk ainsi que les icônes Tabler sont incluses et accompagnées de leurs licences dans `vendor/`.
