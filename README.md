# Livraisons & paiements centralisés

Structure : backend Django à la racine (`config/`, `core/`), frontend React dans `frontend/`, démo statique dans `docs/demo.html`, déploiement dans `DEPLOIEMENT.md`.

Django + DRF + PostgreSQL. QR code marchand fixe, le livreur ne collecte jamais l'argent.

## Démarrage
```bash
python -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env        # puis exporter les variables (SQLite par défaut sans POSTGRES_DB)
python manage.py migrate
python manage.py createsuperuser   # devient automatiquement administrateur
python manage.py runserver
python manage.py test              # 14 tests
```

## API (Token : `Authorization: Token <clé>`)
| Endpoint | Accès |
|---|---|
| `POST /api/auth/login/` | tous |
| `GET /api/me/` | connecté |
| `/api/users/`, `/api/customers/`, `/api/audit-logs/` | admin |
| `/api/orders/` (+ `delivery-status/`, `payment-claim/`) | admin : tout ; livreur : ses missions, lecture + statut |
| `/api/merchant-accounts/` | lecture connecté (QR fixe) ; écriture admin |
| `/api/transactions/`, `POST import/`, `POST {id}/match/` | admin |
| `GET /api/dashboard/` | admin |

## Règles métier (services.py)
- Transaction idempotente par (compte marchand, référence prestataire).
- Rapprochement auto uniquement si **une seule** commande correspond ; sinon « À vérifier ».
- Rapprochement manuel : admin, motif obligatoire, journal d'audit.
- Aucun paiement confirmé sans transaction vérifiée (jamais sur capture d'écran).

## Prochaines étapes
1. Frontend React + Vite (PWA) : connexion, commandes, vue livreur, tableau de bord.
2. Connecteur Wave Business / Orange Money (après confirmation d'accès API, § 13 du cahier).
3. Import CSV, paiements partiels/remboursements, export rapports CSV/Excel.

## Frontend (dossier `frontend/`)
```bash
cd frontend && npm install && npm run dev    # http://localhost:5173 (proxy vers l'API :8000)
```
- Administrateur : tableau de bord, création de commandes + attribution, transactions (import + rapprochement manuel avec motif).
- Livreur : ses missions, étapes de livraison, « le client dit avoir payé », QR marchand fixe.
- Écrans Livreurs et Comptes marchands (avec upload du QR fixe) inclus dans l'interface administrateur.
