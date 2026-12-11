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
   - `CSRF_TRUSTED_ORIGINS` : `https://<votre-service>.onrender.com`
   - `CORS_ORIGINS` : l'URL Netlify (étape 4), à ajouter après coup.
3. Si Render attribue un autre nom que `livraisons-api`, mettez à jour `DJANGO_ALLOWED_HOSTS`.
4. Vérifiez : `https://<service>.onrender.com/admin/`

## 4. Frontend sur Netlify
1. Add new site → Import from Git → même dépôt. Le `netlify.toml` à la racine définit `frontend` comme répertoire de base et publie `frontend/dist`.
2. Variable d'environnement : `VITE_API_URL=https://<service>.onrender.com/api`
3. Copiez l'URL Netlify dans `CORS_ORIGINS` côté Render, puis redéployez le backend.

## Limites des offres gratuites
- Render gratuit : le service s'endort après inactivité (premier chargement lent) et la base gratuite expire au bout de 30 jours. Pour un usage réel, prenez un plan payant (≈ 7 $/mois service + base).
- Sauvegardez la base régulièrement (cahier des charges § 10).
