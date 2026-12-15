# Livraisons & paiements — dossier du projet

## Contenu
- `config/`, `core/`, `manage.py` : backend Django (API, règles de paiement, dossiers livreurs)
- `frontend/` : interface React (administrateur + application livreur)
- `demo/demo-livraisons.html` : démo autonome, s'ouvre par double-clic dans un navigateur (données fictives, connexion Internet nécessaire pour les polices)
- `captures/` : aperçus des écrans
- `README.md` : démarrage et liste de l'API ; `DEPLOIEMENT.md` : mise en ligne (Render + Netlify)

## Lancer l'application sur un ordinateur
Backend (dossier racine) :
    python -m venv .venv
    source .venv/bin/activate        (Windows : .venv\Scripts\activate)
    pip install -r requirements.txt
    python manage.py migrate
    python manage.py createsuperuser
    python manage.py runserver

Frontend (autre terminal) :
    cd frontend
    npm install
    npm run dev          → http://localhost:5173

Tests : python manage.py test (14 tests)
Reconstruire la démo : cd frontend && npm run build:demo

Le code est aussi sur GitHub : https://github.com/ahmadoubambandaw/livraisons-paiements
