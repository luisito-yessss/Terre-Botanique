# Terre Botanique — mise en service du site

## Ce qui est déjà dans le dépôt
- Boutique trilingue FR / ES / EN, les 15 photographies originales, recherche, filtres, panier et aperçu rapide.
- Atelier propriétaire avec authentification Supabase, édition du catalogue, prix, disponibilité, descriptions, catégories et téléversement d'images.
- Publication partagée par base de données : les changements ne restent pas uniquement dans le navigateur.
- Dossier de commandes alimenté par Stripe, suivi de préparation / expédition.
- Fonctions serveur pour créer une session Stripe Checkout, réserver le stock de façon atomique, valider les paiements par webhook, envoyer les confirmations et permettre au propriétaire de les renvoyer en cas d'échec.
- Inscription à la newsletter avec consentement explicite.

## Important : l'infrastructure doit encore être raccordée
Le site GitHub Pages est statique. Le dépôt contient maintenant le code du backend Supabase, mais aucun compte, secret Stripe, clé e-mail ou base de données privée n'a été créé à la place du propriétaire. **Le paiement reste volontairement inactif tant que les services et les frais de livraison ne sont pas configurés.** Ne passez pas la boutique en production avant d'avoir effectué les étapes ci-dessous.

## 1. Créer le projet Supabase du propriétaire
1. Créer un projet Supabase appartenant à Leo / à l'entreprise.
2. Dans le projet, ouvrir le SQL Editor et exécuter entièrement `supabase/migrations/202612120001_initial_schema.sql`, puis `supabase/migrations/202612120002_stock_reservations.sql`. La première migration crée les tables, les règles RLS, le stockage public des images et vidéos de campagne et le catalogue initial des 15 créations. La seconde ajoute les réservations atomiques de stock pour empêcher la vente simultanée du dernier article.
3. Dans Authentication → Users, créer l'utilisateur propriétaire avec l'adresse e-mail de Leo et un mot de passe solide. Ne pas activer l'inscription publique.
4. Dans le SQL Editor, autoriser uniquement ce compte comme administrateur (remplacer l'adresse entre apostrophes par l'adresse du compte créé) :

    insert into public.admin_users(user_id)
    select id from auth.users where email = 'EMAIL_DU_PROPRIETAIRE'
    on conflict (user_id) do nothing;

5. Dans Authentication → URL Configuration, ajouter comme Site URL et URL de redirection le domaine GitHub Pages :
   https://luisito-yessss.github.io/Terre-Botanique/

## 2. Connecter la boutique à Supabase
1. Dans Project Settings → API, copier le Project URL et la clé publique anon / publishable.
2. Modifier backend-config.js dans GitHub :
   - supabaseUrl = Project URL du projet.
   - supabaseAnonKey = clé publique anon / publishable.
3. Cette clé publique est destinée au navigateur et reste protégée par les règles RLS. **Ne jamais y mettre** la service_role, une clé secrète Supabase, une clé Stripe ou une clé Resend.
4. Enregistrer le fichier. GitHub Actions publiera le site.

## 3. Déployer les fonctions serveur
Installer la Supabase CLI sur un ordinateur autorisé par le propriétaire, puis :

    supabase login
    supabase link --project-ref VOTRE_PROJECT_REF
    supabase functions deploy create-checkout --no-verify-jwt
    supabase functions deploy stripe-webhook --no-verify-jwt
    supabase functions deploy newsletter --no-verify-jwt
    supabase functions deploy resend-order-email

La migration peut être exécutée dans le SQL Editor comme ci-dessus. Si l'équipe préfère gérer les migrations depuis la CLI, utiliser supabase db push au lieu de coller le SQL manuellement.

Supabase injecte automatiquement les identifiants de projet nécessaires à ses fonctions hébergées. Les clés privées supplémentaires ci-dessous doivent être enregistrées dans Edge Functions → Secrets ou via supabase secrets set. Documentation officielle : https://supabase.com/docs/guides/functions/secrets

## 4. Configurer Stripe avant d'activer les ventes
Les prix sont définis par Leo dans l'Atelier. Le backend crée une vraie session Stripe Checkout à partir du contenu actuel du panier : il n'utilise pas les anciens Payment Links à prix fixe.

Dans le compte Stripe du propriétaire :
1. Utiliser d'abord les clés de test sk_test_... et tester le parcours complet.
2. Créer et décider le tarif réel d'expédition pour l'Espagne. Le backend exige un Stripe Shipping Rate ID et ne lance pas un paiement si celui-ci manque. Chaque session de paiement expire après 35 minutes ; le stock est réservé pendant 40 minutes et revient automatiquement au catalogue lorsque Stripe confirme l'expiration ou que la création de session échoue. Il ne faut pas inventer ni supposer des frais de port gratuits.
3. Définir les secrets serveur suivants dans Supabase Edge Functions → Secrets :

   - SITE_URL = https://luisito-yessss.github.io/Terre-Botanique/
   - STRIPE_SECRET_KEY = clé secrète Stripe (test d'abord).
   - STRIPE_SHIPPING_RATE_ID = ID du tarif d'expédition choisi dans Stripe.
   - STRIPE_WEBHOOK_SECRET = secret whsec_... de l'endpoint webhook.
   - OWNER_EMAIL = adresse qui doit recevoir les alertes détaillées de commande.
   - RESEND_API_KEY = clé du fournisseur e-mail Resend.
   - EMAIL_FROM = expéditeur sur un domaine que le propriétaire a vérifié auprès de Resend, par exemple Terre Botanique <commandes@DOMAINE_VERIFIE>.

   Les variables système SUPABASE_URL et SUPABASE_SERVICE_ROLE_KEY sont fournies par Supabase à ses Edge Functions. Elles ne doivent jamais être copiées dans le site public.

4. Créer un webhook Stripe pointant vers :
   https://VOTRE_PROJECT_REF.supabase.co/functions/v1/stripe-webhook
5. Abonner l'endpoint au minimum à checkout.session.completed et checkout.session.expired.
6. Copier le secret de signature fourni par Stripe dans STRIPE_WEBHOOK_SECRET.
7. Activer les reçus de paiement dans les paramètres e-mail Stripe. Les courriels personnalisés de confirmation et les détails destinés au propriétaire passent par Resend ; l'expéditeur doit être vérifié.

Le checkout collecte l'adresse de facturation, l'adresse de livraison pour les pays listés dans `SHIPPING_COUNTRIES` (Espagne uniquement par défaut) et le numéro de téléphone. Il utilise un tarif d'expédition Stripe choisi par le propriétaire. Les taxes, le régime de TVA et l'éventuelle facturation doivent être vérifiés par le propriétaire / son comptable dans Stripe avant l'ouverture des ventes.

## 5. Contrôles de sécurité et test de bout en bout
- L'administrateur doit se connecter dans l'Atelier avec son compte Auth. Un compte sans entrée dans public.admin_users est refusé.
- Ne pas réutiliser un ancien mot de passe communiqué dans une conversation. Créer un nouveau mot de passe et le garder privé.
- Tester la création d'une fragrance, le changement de prix, l'upload d'une image et d'une vidéo de campagne, la publication d'un texte d'accueil et la visibilité sur un autre navigateur / appareil.
- Tester une commande avec Stripe en mode test : panier multi-produits, livraison, paiement réussi, commande dans l'Atelier, réservation puis validation du stock, courriel du client et notification propriétaire. Dans l'Atelier, tester aussi le bouton « Renvoyer le reçu » d'une commande payée.
- Tester un paiement abandonné et vérifier qu'il n'est pas marqué comme payé.
- Vérifier les logs des Edge Functions et les événements Stripe avant d'utiliser les clés live.

## 6. Informations qui doivent venir de l'entreprise avant le lancement public
Le code ne peut pas inventer les informations juridiques ou commerciales de Terre Botanique. Leo doit fournir et valider : identité juridique / raison sociale, adresse professionnelle, coordonnées de contact, numéro fiscal / TVA si applicable, politique de confidentialité, conditions de vente, frais et délais de livraison, zones desservies, retours / rétractation, garanties et règles de remboursement. Il faut aussi confirmer le domaine d'envoi e-mail, les tarifs de livraison et les prix / descriptions exacts des parfums.

Les descriptions et les prix des quinze parfums restent volontairement à compléter par Leo dans l'Atelier ; le dépôt n'invente aucune note olfactive, contenance, origine, promesse ou tarif.

## Architecture technique
- Hébergement public : GitHub Pages.
- Données, authentification, stockage d'images et droits d'accès : Supabase (Postgres + Auth + Storage + RLS).
- Paiement : Stripe Checkout Sessions dynamiques + webhook signé.
- Notifications : Resend depuis le webhook Stripe.
- Catalogue : les lignes de public.products sont lues par tous, mais seules les sessions autorisées peuvent les modifier. Les commandes et les données de l'acheteur ne sont pas lisibles publiquement.
- Les articles du panier sont revalidés côté serveur avec les prix et la disponibilité actuels ; le navigateur ne fixe jamais le montant facturé.

## Référence
- Supabase Edge Function secrets : https://supabase.com/docs/guides/functions/secrets
- Stripe Checkout : https://docs.stripe.com/payments/checkout
- Stripe webhooks : https://docs.stripe.com/webhooks
