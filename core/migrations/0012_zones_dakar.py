"""Zones de livraison de la région de Dakar, avec leur cercle sur la carte.

Créées INACTIVES avec un tarif provisoire de 2 000 F : l'administrateur fixe le prix de chaque
zone puis l'active dans « Zones et tarifs ». Une zone qui existe déjà (même nom) garde son prix et
son état ; seule Keur Massar reçoit un cercle si elle n'en a pas, pour être détectée sur la carte.
Centres : OpenStreetMap (Nominatim). Rayons approximatifs : si deux cercles se chevauchent,
le plus petit l'emporte ; « Dakar – autres quartiers » couvre ce qui reste.
"""
from django.db import migrations

ZONES = [
    # nom, latitude, longitude, rayon (km)
    ('Plateau', 14.6700, -17.4370, 1.6),
    ('Médina', 14.6805, -17.4509, 0.9),
    ('Gueule Tapée – Fass – Colobane', 14.6829, -17.4573, 0.9),
    ('Fann – Point E – Amitié', 14.6930, -17.4650, 1.0),
    ('Grand Dakar', 14.7055, -17.4541, 0.7),
    ('Biscuiterie', 14.7095, -17.4498, 0.7),
    ('HLM', 14.7101, -17.4442, 0.7),
    ('Hann Bel-Air', 14.7156, -17.4356, 1.8),
    ('Sicap-Liberté', 14.7230, -17.4616, 0.9),
    ('Dieuppeul-Derklé', 14.7198, -17.4532, 0.7),
    ('Mermoz – Sacré-Cœur', 14.7095, -17.4716, 1.2),
    ('Ouakam', 14.7247, -17.4851, 1.6),
    ('Ngor', 14.7488, -17.5150, 1.2),
    ('Almadies', 14.7400, -17.5220, 1.2),
    ('Yoff', 14.7604, -17.4682, 2.0),
    ('Grand Yoff', 14.7367, -17.4528, 1.3),
    ("Patte d'Oie", 14.7465, -17.4407, 1.0),
    ('Parcelles Assainies', 14.7594, -17.4385, 1.6),
    ('Cambérène', 14.7710, -17.4237, 1.0),
    ('Pikine', 14.7515, -17.3964, 2.5),
    ('Guédiawaye', 14.7771, -17.3901, 2.5),
    ('Thiaroye', 14.7473, -17.3688, 2.0),
    ('Yeumbeul', 14.7758, -17.3571, 2.0),
    ('Mbao', 14.7415, -17.3262, 2.5),
    ('Rufisque', 14.7164, -17.2738, 3.0),
    ('Keur Massar', 14.7823, -17.3112, 2.5),
    ('Dakar – autres quartiers', 14.7300, -17.4000, 18.0),
]


def create_zones(apps, schema_editor):
    DeliveryZone = apps.get_model('core', 'DeliveryZone')
    for name, latitude, longitude, radius in ZONES:
        existing = DeliveryZone.objects.filter(name__iexact=name).first()
        if existing:
            if existing.radius_km is None:
                existing.center_latitude, existing.center_longitude, existing.radius_km = latitude, longitude, radius
                existing.save(update_fields=['center_latitude', 'center_longitude', 'radius_km'])
            continue
        DeliveryZone.objects.create(name=name, fee=2000, is_active=False, center_latitude=latitude,
                                    center_longitude=longitude, radius_km=radius)


def remove_zones(apps, schema_editor):
    DeliveryZone = apps.get_model('core', 'DeliveryZone')
    # On ne supprime que les zones jamais modifiées (inactives, tarif provisoire) et sans commande.
    for name, *_ in ZONES:
        DeliveryZone.objects.filter(name=name, is_active=False, fee=2000, orders__isnull=True).delete()


class Migration(migrations.Migration):
    dependencies = [('core', '0011_deliveryzone_map_circle')]
    operations = [migrations.RunPython(create_zones, remove_zones)]
