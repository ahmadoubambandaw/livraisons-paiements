from django.core.management.base import BaseCommand

from core.notifications import notify_overdue_pickups


class Command(BaseCommand):
    help = 'Envoie une notification SMS pour les enlèvements en retard.'

    def handle(self, *args, **options):
        notify_overdue_pickups()
        self.stdout.write(self.style.SUCCESS('Vérification des enlèvements en retard terminée.'))
