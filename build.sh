#!/usr/bin/env bash
set -o errexit
pip install -r requirements.txt
python manage.py collectstatic --noinput
python manage.py migrate --noinput
# Crée l'administrateur au premier déploiement (variables DJANGO_SUPERUSER_*)
python manage.py createsuperuser --noinput || true
# Récupération d’accès : actif seulement si DJANGO_SUPERUSER_RESET=1
python manage.py reset_superuser
