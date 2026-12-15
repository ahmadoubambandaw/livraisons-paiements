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
python manage.py test
```

## API (Token : `Authorization: Token <clé>`)
| Endpoint | Accès |
|---|---|
| `POST /api/auth/login/` | tous |
| `GET /api/me/` | connecté |
| `/api/users/`, `/api/customers/`, `/api/audit-logs/` | admin |
| `/api/delivery-zones/` | lecture publique des zones actives ; configuration admin |
| `/api/orders/` (+ `delivery-status/`, `payment-claim/`, `refuse/`, `release/`) | admin : tout ; livreur : ses missions et refus motivé avant enlèvement |
| `POST /api/tracking/`, `tracking/live/`, `tracking/cancel/`, `tracking/feedback/` | client : suivi vérifié par téléphone, position GPS, annulation et retour |
| `/api/merchant-accounts/` | lecture connecté (QR fixe) ; écriture admin |
| `/api/transactions/`, `POST import/`, `POST {id}/match/` | admin |
| `GET /api/dashboard/` | admin |

## Règles métier (services.py)
- Transaction idempotente par (compte marchand, référence prestataire).
- Rapprochement auto uniquement si **une seule** commande correspond ; sinon « À vérifier ».
- Rapprochement manuel : admin, motif obligatoire, journal d'audit.
- Aucun paiement confirmé sans transaction vérifiée (jamais sur capture d'écran).
- Le montant QR d'une nouvelle commande est le tarif de sa zone de livraison, fixé côté serveur. Le prix du colis n'est ni saisi ni ajouté. Le tarif appliqué est conservé sur la commande.

## Prochaines étapes
1. Frontend React + Vite (PWA) : connexion, commandes, vue livreur, tableau de bord.
2. Connecteur Wave Business / Orange Money (après confirmation d'accès API, § 13 du cahier).
3. Import CSV, paiements partiels/remboursements, export rapports CSV/Excel.

## Frontend (dossier `frontend/`)
```bash
cd frontend && npm install && npm run dev    # http://localhost:5173 (proxy vers l'API :8000)
```
- Administrateur : tableau de bord, création de commandes, point d'enlèvement fixe configuré une seule fois, transactions (import + rapprochement manuel avec motif).
- Public : demande de livraison expéditeur → destinataire avec points GPS d'enlèvement et de destination ; la nature du colis est facultative.
- Dispatch : le livreur le plus proche parmi les livreurs disponibles reçoit une proposition GPS ; il a 2 minutes pour accepter, sinon l'offre passe au suivant. Si aucun livreur n'est disponible, la commande reste en attente.
- Suivi client : carte avec les points d'enlèvement, de destination et la position récente du livreur ; temps d'attente avant récupération, annulation avant enlèvement avec motif, et retour client.
- Notifications client par SMS aux étapes clés (commande reçue, attribution, récupération, départ en livraison, livraison, échec et annulation). Configurez les variables serveur `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_FROM_NUMBER` et `PUBLIC_APP_URL` pour activer l'envoi Twilio. Les erreurs sont visibles dans le tableau de bord et peuvent être renvoyées depuis le détail d'une commande.
- Un SMS est aussi envoyé si le colis n'est pas récupéré cinq minutes après l'attribution. Pour vérifier ce délai même quand l'administration et le client n'utilisent pas l'application, planifiez `python manage.py notify_overdue_pickups` chaque minute avec le planificateur de tâches de l'hébergeur. Le tableau de bord, la liste des commandes et le suivi client déclenchent également cette vérification.
- Administration : alerte dans le tableau de bord après 5 minutes sans récupération ; l'administrateur peut remettre la commande en libre avec un motif. Le livreur peut aussi refuser une mission attribuée avant enlèvement, avec motif.
- Les commandes créées par l'administrateur utilisent le point d'enlèvement configuré dans « Point de collecte » et lancent le même dispatch automatique lorsqu'aucun livreur n'est choisi.
- Configurez les zones et leurs tarifs dans « Zones et tarifs » avant de prendre des commandes. Chaque frais de livraison doit être d'au moins 2 000 FCFA ; les clients et l'administration choisissent une zone dans une liste et le tarif est ajouté au total QR.
- Livreur : activation volontaire de la disponibilité, partage de position limité à l'application ouverte, acceptation/refus des propositions, étapes de livraison, QR marchand fixe.
- Écrans Livreurs et Comptes marchands (avec upload du QR fixe) inclus dans l'interface administrateur.
- Assistant Gemini : aide publique limitée au suivi vérifié et assistant de gestion pour l'équipe. Les actions de gestion exigent une confirmation explicite ; les conversations ne sont pas enregistrées.

La géolocalisation du navigateur nécessite HTTPS (déjà utilisé par Netlify/Render) ou `localhost` en développement. Le livreur doit garder l'application ouverte et sa disponibilité activée pour recevoir des propositions. Les paiements ne sont confirmés automatiquement qu'après réception d'une transaction réelle et un rapprochement sans ambiguïté ; les paiements ambigus restent à vérifier.
L'annulation d'une commande ne déclenche pas automatiquement un remboursement. L'alerte de récupération est affichée dans le tableau de bord administrateur pendant qu'il est ouvert.

### Configurer l'assistant IA
Configurez `GEMINI_API_KEY` dans l'environnement du backend, puis redémarrez Django. La clé ne doit jamais être ajoutée au frontend ni partagée dans le chat. `GEMINI_MODEL` est facultatif (par défaut : `gemini-2.5-flash`). Les messages envoyés à l'assistant sont transmis à Google Gemini après consentement.
