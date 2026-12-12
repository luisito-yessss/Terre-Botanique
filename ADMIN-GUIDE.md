# Terre Botanique — guide rapide de l'Atelier

L'Atelier est maintenant un panneau d'administration connecté à Supabase. Il ne faut pas saisir de mot de passe dans le code ou dans le navigateur pour contourner l'authentification.

## Accès
Ouvrir la boutique, choisir Atelier, puis se connecter avec le compte propriétaire créé dans Supabase Auth. Ce compte doit être ajouté à la table public.admin_users par le propriétaire du projet. Les visiteurs et les comptes ordinaires n'ont pas accès aux fonctions d'administration.

## Catalogue
Dans Le catalogue, Leo peut créer une création, modifier les noms en français / espagnol / anglais, les descriptions, le type, la catégorie, le prix, la disponibilité, le stock côté base de données et la photographie ou une vidéo de campagne MP4 / WebM pour le hero. Enregistrer publie immédiatement la mise à jour pour les visiteurs. Les données sont stockées dans Supabase, pas uniquement dans le navigateur.

## Page d'accueil
Dans La page d'accueil, personnaliser le titre, le texte du hero, l'histoire, le bandeau d'annonce dans les trois langues et l'image de campagne. Enregistrer publie les changements à l'échelle du site.

## Commandes
Les commandes apparaissent après confirmation du paiement par le webhook Stripe. Leo peut consulter le numéro de commande, les articles, le total payé, les coordonnées de livraison et mettre à jour le statut de préparation / expédition. Le statut d'envoi d'e-mail apparaît aussi dans chaque fiche. Pour une commande payée, « Renvoyer le reçu » renvoie la confirmation au client et la notification détaillée à l'adresse propriétaire configurée dans Supabase.

## Mise en service
Le backend nécessite la configuration Supabase et Stripe. Tant que les secrets de service et le tarif d'expédition ne sont pas renseignés, le bouton de paiement reste inactif ou le serveur refuse de créer une session. Voir SUPABASE-SETUP.md pour le guide complet.

**Ne jamais publier de clé Supabase service-role, de clé secrète Stripe ou de clé e-mail dans le dépôt GitHub.** Les prix, descriptions détaillées, données légales et politiques de livraison doivent être confirmés par Leo.
