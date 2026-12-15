# Déploiement (≈ 20 min)

## 1. Code sur GitHub
Poussez le dossier `livraisons/` (backend à la racine, `frontend/` dedans) dans un dépôt GitHub.

## 2. Stockage des images (Cloudinary, gratuit)
Créez un compte sur cloudinary.com et copiez la valeur `CLOUDINARY_URL` (Dashboard → API Keys).

## 3. Backend sur Render
1. render.com → New → **Blueprint** → choisissez le dépôt (lit `render.yaml`).
2. Renseignez les variables « sync: false » :
   - `DJANGO_SUPERUSER_USERNAME` / `DJANGO_SUPERUSER_PASSWORD` / `DJANGO_SUPERUSER_EMAIL` : votre compte administrateur.
   - `CLOUDINARY_URL` : valeur de l'étape 2.
   - `GEMINI_API_KEY` : clé API Google Gemini (nécessaire pour activer l'assistant IA).
   - `GEMINI_MODEL` : facultatif, par défaut `gemini-2.5-flash`.
   - `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_FROM_NUMBER` : identifiants SMS Twilio (variables privées, ne les ajoutez pas au dépôt).
   - `PUBLIC_APP_URL` : URL Netlify du frontend, utilisée pour le lien de suivi dans les SMS.
   - `CSRF_TRUSTED_ORIGINS` : `https://<votre-service>.onrender.com`
   - `CORS_ORIGINS` : l'URL Netlify (étape 4), à ajouter après coup.
3. Si Render attribue un autre nom que `livraisons-api`, mettez à jour `DJANGO_ALLOWED_HOSTS`.
4. Vérifiez : `https://<service>.onrender.com/admin/`

## 4. Frontend sur Netlify
1. Add new site → Import from Git → même dépôt, **Base directory : `frontend`** (le `netlify.toml` fait le reste).
2. Variable d'environnement : `VITE_API_URL=https://<service>.onrender.com/api`
3. Copiez l'URL Netlify dans `CORS_ORIGINS` côté Render, puis redéployez le backend.

## Limites des offres gratuites
- Render gratuit : le service s'endort après inactivité (premier chargement lent) et la base gratuite expire au bout de 30 jours. Pour un usage réel, prenez un plan payant (≈ 7 $/mois service + base).
- Sauvegardez la base régulièrement (cahier des charges § 10).

## Commandes publiques et dispatch GPS
Le formulaire public de commande exige le point GPS d'enlèvement et les coordonnées de l'expéditeur et du destinataire. Le navigateur doit être en HTTPS (Netlify) pour demander la position. Un livreur active « Me rendre disponible » et autorise la géolocalisation ; sa position n'est actualisée que tant que l'application reste ouverte et qu'il est disponible. Les propositions sont distribuées au livreur disponible le plus proche et expirent après deux minutes sans réponse. Si aucun livreur n'est disponible, la commande reste en attente jusqu'à ce qu'un livreur se rende disponible. Un livreur qui a refusé ou laissé expirer une course peut se la voir reproposer 5 minutes plus tard, pour qu'aucune commande ne reste bloquée. En plus des propositions, chaque livreur disponible et sans mission en cours voit la liste « Colis libres » (commandes en attente, triées par distance) et peut en prendre une directement : le premier qui la prend l'obtient. Le nom et le téléphone du destinataire ne lui sont donnés qu'une fois la course prise.

Dans l'espace administrateur, configurez une fois le point fixe depuis « Point de collecte ». Utilisez le GPS depuis le lieu d'enlèvement ou saisissez ses coordonnées. Les nouvelles commandes sans livreur choisi utilisent automatiquement ce point et entrent dans le même dispatch GPS ; l'administrateur n'a pas besoin de rester connecté pour l'attribution. Le livreur doit toutefois garder son application ouverte et sa disponibilité activée pour recevoir les propositions.

Les SMS client passent par Twilio. Configurez les variables indiquées à l'étape 3 dans Render et planifiez `python manage.py notify_overdue_pickups` chaque minute pour les alertes de retard, y compris lorsque personne ne consulte l'application.

Avant d'accepter des commandes, configurez les zones et leurs frais depuis « Zones et tarifs » dans l'espace administrateur. Le tarif minimum est de 2 000 FCFA. Le client choisit la zone de destination et paie par QR uniquement le tarif de cette zone ; le prix du colis n'est pas ajouté. Le montant et le tarif appliqué restent figés sur la commande même si la grille est modifiée par la suite.
