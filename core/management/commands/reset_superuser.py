"""Réinitialise (ou crée) le super-administrateur à partir des variables d'environnement.

Ne fait rien tant que DJANGO_SUPERUSER_RESET ne vaut pas « 1 » : on l'active sur Render
le temps d'un déploiement pour récupérer l'accès, puis on la supprime.
"""
import os

from django.core.management.base import BaseCommand

from core.models import User


class Command(BaseCommand):
    help = "Réinitialise le super-administrateur si DJANGO_SUPERUSER_RESET=1."

    def handle(self, *args, **options):
        if os.environ.get('DJANGO_SUPERUSER_RESET') != '1':
            self.stdout.write('DJANGO_SUPERUSER_RESET absent : aucune réinitialisation.')
            return
        username = os.environ.get('DJANGO_SUPERUSER_USERNAME', '').strip()
        password = os.environ.get('DJANGO_SUPERUSER_PASSWORD', '')
        if not username or len(password) < 10:
            # Ne bloque pas le déploiement : on prévient seulement dans les logs Render.
            self.stderr.write(self.style.WARNING(
                'Réinitialisation ignorée : DJANGO_SUPERUSER_USERNAME et DJANGO_SUPERUSER_PASSWORD '
                '(10 caractères minimum) sont requis.'))
            return
        user = User.objects.filter(username__iexact=username).first() or User(username=username)
        user.email = os.environ.get('DJANGO_SUPERUSER_EMAIL', user.email or '')
        user.is_active = user.is_staff = user.is_superuser = True
        user.role = User.Role.ADMIN
        user.set_password(password)
        user.save()
        self.stdout.write(self.style.SUCCESS(f'Super-administrateur « {user.username} » réinitialisé.'))
