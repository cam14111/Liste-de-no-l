# Vérification du design

## Suivi des cadeaux et harmonisation des thèmes

Les six thèmes ont été vérifiés dans Chromium en 390 × 844 et 1440 × 1024. La palette, les typographies de titre, l’accent des contrôles, le fond des modales et l’indicateur de couleur du navigateur ont la même valeur dans les quatre vues. Les captures des préparatifs et de l’ajout figurent dans `/workspace/scratch/atelier-suivi-qa/`.

Axe a relu chaque thème sur la liste, la vue par personne, le tableau, le budget, le menu et le formulaire. Les 72 contrôles WCAG 2.0/2.1 A/AA ont relevé zéro violation automatique. Les libellés de statut disposent de toute la largeur du formulaire à 390 px.

Les parcours magasin, domicile et relais, l’emballage déjà fait, les cadeaux sans achat, la correction rétroactive et l’annulation ont été contrôlés dans Chromium. Les tests ont aussi vérifié l’affichage du retard et le rechargement hors ligne.

## Première refonte v3

## Vues et preuves

Chaque comparaison place la maquette à gauche et le rendu Chromium à droite. Les maquettes ont été ramenées à la définition de la capture. L’aperçu au format réduit a été vérifié avec la capture à taille réelle pour lire les textes et inspecter les contrôles.

| Vue | Maquette dans `/workspace/generated_images/` | Comparaison dans `/workspace/scratch/atelier-noel-verification/` | Dimensions |
| --- | --- | --- | --- |
| Liste mobile | `exec-0fc141d7-86db-4d45-9a3d-d5b3a9ef374d.png` | `comparaison-mobile.png` | 852 × 1846 ramenée à 390 × 844 |
| Par personne, Pauline | `exec-78e16380-cda7-4bd5-b6f1-fd9bd155239e.png` | `comparaison-personnes.png` | 1487 × 1058 ramenée à 1440 × 1024 |
| Préparatifs | `exec-83b690c9-bbd9-47a7-8949-83eb51b07cae.png` | `comparaison-preparatifs.png` | 1487 × 1058 ramenée à 1440 × 1024 |

Les captures Chromium correspondent aux dimensions CSS du tableau à une densité de 1. Les captures originales portent les noms `mobile.png`, `personnes.png` et `preparatifs.png`. Les listes affichent les exemples fournis par l’application. Les effectifs et les prix du tableau varient selon les états des exemples.

## Résultats

- **Typographie et texte**. Instrument Serif et Space Grotesk se chargent localement. Les titres, les destinataires, les prix et les verbes d’action restent lisibles. La liste en français a été contrôlée avec des chaînes accentuées. Le tableau utilise une police sans empattement pour ses titres et commandes.
- **Composition et espaces**. Le bandeau d’achat reste visible sur mobile et se situe en dehors de la zone de défilement. Le carnet des proches utilise une vue à deux volets sur ordinateur et une sélection compacte sur mobile. Les quatre colonnes du tableau passent sur deux puis une colonne selon la largeur.
- **Couleurs et éléments visuels**. Ivoire et vert sapin pour la liste, prune pour les personnes et le budget, sapin sombre et champagne pour les préparatifs. Le nœud reprend la maquette à partir d’un fichier d’image dédié. Les boutons et les états sont nommés. Les icônes Tabler conservent une épaisseur cohérente.
- **Parcours**. Création rapide, achat et annulation, réception, emballage, filtres, budget, partage filtré, réservation concurrente, archives, import/export et migration ont été vérifiés en navigateur. Le rechargement et l’ajout d’un cadeau ont été vérifiés hors ligne. Aucune erreur JavaScript inattendue pendant le parcours.
- **Accessibilité**. Pas de débordement horizontal constaté sur les vues testées à 320, 390 et 1440 px. Axe a relevé zéro violation automatique WCAG 2.0/2.1 A/AA sur la liste, la vue par personne, les préparatifs, le budget et l’ajout à 390 et 1440 px. Les vérifications ont été réalisées dans Chromium.

## Corrections pendant la vérification

- **P2 mobile**. Le message d’annulation pouvait recouvrir le plafond d’une personne. Le contenu, le message et le bouton d’ajout occupent désormais des zones distinctes. Le parcours du budget passe immédiatement après un achat, avec le message d’annulation visible.
- **P2 ordinateur**. La première vue par personne était très resserrée et le tableau commençait bas dans la page. La seconde capture vérifie une vue élargie, une hiérarchie plus marquée dans la colonne des personnes et des colonnes de préparatifs plus hautes et plus lisibles.

final result: passed
