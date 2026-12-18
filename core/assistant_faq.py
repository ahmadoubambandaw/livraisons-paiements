"""Réponses de secours de l'assistant client quand Gemini ne répond pas (questions courantes)."""
import unicodedata

from .models import CompanyInfo, DeliveryZone


def _norm(text):
    text = unicodedata.normalize('NFKD', text.lower())
    return ''.join(ch for ch in text if not unicodedata.combining(ch))


def _contact():
    company = CompanyInfo.current()
    return f" Vous pouvez aussi joindre l'équipe au {company.phone}." if company.phone else ''


def _tarifs():
    zones = list(DeliveryZone.objects.filter(is_active=True).order_by('fee', 'name')[:12])
    if not zones:
        return "Les tarifs dépendent de la zone de livraison : ils s'affichent quand vous placez l'adresse sur la carte en passant commande."
    lines = ', '.join(f"{z.name} : {int(z.fee):,} F".replace(',', ' ') for z in zones)
    return f"Nos tarifs de livraison par zone : {lines}. Le prix exact s'affiche dès que vous placez l'adresse sur la carte."


TOPICS = [
    (('suivi', 'suivre', 'ou est', 'colis', 'arrive', 'livreur', 'position'),
     lambda: "Pour suivre votre colis, ouvrez « Suivre un colis » et saisissez le numéro de commande avec le "
             "téléphone du destinataire. Vous verrez l'étape en cours, la fiche du livreur et sa position sur la carte."),
    (('tarif', 'prix', 'combien', 'cout', 'zone', 'frais'), _tarifs),
    (('pay', 'wave', 'orange', 'om ', 'argent', 'qr'),
     lambda: "Le paiement se fait par Wave ou Orange Money : en ligne au moment de la commande, ou à la livraison "
             "en scannant le QR code présenté par le livreur. Le livreur n'encaisse jamais d'espèces."),
    (('annul', 'rembours'),
     lambda: "Vous pouvez annuler depuis la page de suivi tant que le colis n'a pas été récupéré par le livreur."),
    (('commander', 'envoyer', 'expedier', 'nouvelle', 'livraison'),
     lambda: "Pour envoyer un colis, choisissez « Demander une livraison » : indiquez le point d'enlèvement, "
             "le destinataire et son adresse sur la carte. Un livreur disponible à proximité est trouvé automatiquement."),
    (('contact', 'appeler', 'joindre', 'telephone', 'numero', 'whatsapp'),
     lambda: "Notre équipe vous répond depuis la page de suivi (section « Votre avis ou signalement »)."),
]


def answer(message):
    text = _norm(message)
    for words, reply in TOPICS:
        if any(w in text for w in words):
            return reply() + _contact()
    return ("Je peux vous aider pour : suivre un colis, connaître les tarifs par zone, payer par Wave ou Orange Money, "
            "annuler une commande ou envoyer un nouveau colis. Posez-moi votre question sur l'un de ces sujets." + _contact())
