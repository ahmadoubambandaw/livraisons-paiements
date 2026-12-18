"""Reçus de paiement et relevés mensuels en PDF (ReportLab)."""
from calendar import monthrange
from datetime import date
from io import BytesIO
from pathlib import Path

from django.db import IntegrityError, transaction as db_tx
from django.utils import timezone
from reportlab.lib import colors
from reportlab.lib.enums import TA_RIGHT
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
from reportlab.lib.units import mm
from reportlab.platypus import Image, Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle

from .models import CompanyInfo, MonthlyStatement, Order

LOGO = Path(__file__).resolve().parent / 'assets' / 'logo.jpg'
GREEN = colors.HexColor('#0b5a43')
INK = colors.HexColor('#16231f')
MUTED = colors.HexColor('#5f6f69')
LINE = colors.HexColor('#d9e2de')
MONTHS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre',
          'octobre', 'novembre', 'décembre']
PROVIDERS = {'wave': 'Wave', 'orange_money': 'Orange Money'}

_base = getSampleStyleSheet()
S = {
    'title': ParagraphStyle('t', parent=_base['Title'], fontSize=18, textColor=GREEN, alignment=TA_RIGHT, spaceAfter=2),
    'right': ParagraphStyle('r', parent=_base['Normal'], fontSize=9, textColor=MUTED, alignment=TA_RIGHT, leading=12),
    'small': ParagraphStyle('s', parent=_base['Normal'], fontSize=8.5, textColor=MUTED, leading=11),
    'body': ParagraphStyle('b', parent=_base['Normal'], fontSize=10, textColor=INK, leading=14),
    'h': ParagraphStyle('h', parent=_base['Normal'], fontSize=10, textColor=GREEN, fontName='Helvetica-Bold',
                        spaceBefore=8, spaceAfter=4),
    'total': ParagraphStyle('tt', parent=_base['Normal'], fontSize=14, textColor=INK, fontName='Helvetica-Bold',
                            alignment=TA_RIGHT, leading=20, spaceAfter=2),
    'cell': ParagraphStyle('c', parent=_base['Normal'], fontSize=9, textColor=INK, leading=11),
}


def fcfa(value):
    return f'{int(value or 0):,}'.replace(',', ' ') + ' F CFA'


def _esc(text):
    return str(text or '').replace('&', '&amp;').replace('<', '&lt;').replace('>', '&gt;')


def _local(dt):
    return timezone.localtime(dt).strftime('%d/%m/%Y à %H:%M') if dt else '—'


def _header(company, title, lines):
    logo = Image(str(LOGO), width=30 * mm, height=30 * mm) if LOGO.exists() else ''
    who = [f'<b>{_esc(company.name)}</b>']
    who += [_esc(x) for x in (company.address, company.phone, company.email) if x]
    legal = ' · '.join(x for x in (f'NINEA {company.ninea}' if company.ninea else '',
                                   f'RCCM {company.rccm}' if company.rccm else '') if x)
    if legal:
        who.append(_esc(legal))
    right = [Paragraph(title, S['title'])] + [Paragraph(x, S['right']) for x in lines]
    table = Table([[logo, Paragraph('<br/>'.join(who), S['small']), right]],
                  colWidths=[33 * mm, 70 * mm, 77 * mm])
    table.setStyle(TableStyle([('VALIGN', (0, 0), (-1, -1), 'TOP'), ('LEFTPADDING', (0, 0), (-1, -1), 0)]))
    return [table, Spacer(1, 6 * mm)]


def _footer_flow(company, extra=''):
    text = ' · '.join(x for x in (extra, company.legal_mention,
                                   f'Document généré le {timezone.localtime().strftime("%d/%m/%Y")}') if x)
    return [Spacer(1, 10 * mm), Paragraph(_esc(text), S['small'])]


def _grid(rows, widths, money_cols=()):
    table = Table(rows, colWidths=widths, repeatRows=1)
    style = [
        ('FONT', (0, 0), (-1, 0), 'Helvetica-Bold', 9),
        ('FONT', (0, 1), (-1, -1), 'Helvetica', 9),
        ('TEXTCOLOR', (0, 0), (-1, 0), colors.white),
        ('BACKGROUND', (0, 0), (-1, 0), GREEN),
        ('LINEBELOW', (0, 1), (-1, -1), 0.4, LINE),
        ('VALIGN', (0, 0), (-1, -1), 'MIDDLE'),
        ('TOPPADDING', (0, 0), (-1, -1), 5), ('BOTTOMPADDING', (0, 0), (-1, -1), 5),
    ]
    for col in money_cols:
        style.append(('ALIGN', (col, 0), (col, -1), 'RIGHT'))
    table.setStyle(TableStyle(style))
    return table


def _build(flow, title):
    buffer = BytesIO()
    doc = SimpleDocTemplate(buffer, pagesize=A4, leftMargin=15 * mm, rightMargin=15 * mm,
                            topMargin=14 * mm, bottomMargin=14 * mm, title=title, author='Nio Far Logistic')
    doc.build(flow)
    return buffer.getvalue()


def payment_of(order):
    match = order.matches.select_related('transaction__merchant_account').order_by('-validated_at').first()
    if not match:
        return None
    tx = match.transaction
    return {'provider': PROVIDERS.get(tx.merchant_account.provider, tx.merchant_account.provider),
            'reference': tx.provider_reference, 'received_at': tx.received_at, 'amount': tx.amount}


def receipt_number(order):
    return f'REC-{timezone.localtime(order.created_at):%Y}-{order.pk:05d}'


def receipt_pdf(order):
    """Reçu d'une commande payée (paiement confirmé)."""
    company = CompanyInfo.current()
    pay = payment_of(order)
    number = receipt_number(order)
    flow = _header(company, 'REÇU DE PAIEMENT', [f'N° <b>{number}</b>',
                                                 f'Commande #{order.pk}',
                                                 f'Payé le {_local(pay["received_at"] if pay else order.updated_at)}'])
    parties = Table([[
        Paragraph('<b>Expéditeur</b><br/>' + '<br/>'.join(_esc(x) for x in (order.pickup_name, order.pickup_phone,
                                                                              order.pickup_address) if x), S['body']),
        Paragraph('<b>Destinataire</b><br/>' + '<br/>'.join(_esc(x) for x in (order.customer.name, order.customer.phone,
                                                                                order.customer.address) if x), S['body']),
    ]], colWidths=[90 * mm, 90 * mm])
    parties.setStyle(TableStyle([('VALIGN', (0, 0), (-1, -1), 'TOP'), ('LEFTPADDING', (0, 0), (-1, -1), 0)]))
    flow += [parties, Spacer(1, 6 * mm)]
    zone = order.delivery_zone.name if order.delivery_zone else '—'
    flow.append(_grid([
        ['Désignation', 'Zone', 'Montant'],
        [Paragraph(_esc(f'Livraison de colis — commande #{order.pk}'
                        + (f' ({order.items_description[:80]})' if order.items_description else '')), S['body']),
         zone, fcfa(order.amount)],
    ], [110 * mm, 40 * mm, 30 * mm], money_cols=(2,)))
    flow += [Spacer(1, 4 * mm), Paragraph(f'Total payé : {fcfa(pay["amount"] if pay else order.amount)}', S['total'])]
    if pay:
        flow += [Paragraph('Paiement', S['h']),
                 Paragraph(_esc(f'{pay["provider"]} · référence {pay["reference"]} · reçu le {_local(pay["received_at"])}'),
                           S['body'])]
    flow += _footer_flow(company, 'Merci pour votre confiance.')
    return _build(flow, f'Reçu {number}'), f'recu-{number}.pdf'


# ---- Relevés mensuels par expéditeur ----

def digits(phone):
    return ''.join(ch for ch in str(phone or '') if ch.isdigit())


def month_range(month: date):
    return month.replace(day=1), month.replace(day=monthrange(month.year, month.month)[1])


def month_orders(month: date):
    start, end = month_range(month)
    return (Order.objects.filter(created_at__date__gte=start, created_at__date__lte=end,
                                 delivery_status=Order.DeliveryStatus.DELIVERED)
            .select_related('customer', 'delivery_zone').order_by('created_at'))


def senders(month: date):
    """Expéditeurs du mois (regroupés par téléphone) avec nombre de livraisons et montants."""
    groups = {}
    for o in month_orders(month):
        key = digits(o.pickup_phone)
        if not key:
            continue
        g = groups.setdefault(key, {'sender_phone': key, 'sender_name': o.pickup_name or key, 'count': 0,
                                    'total': 0, 'paid': 0})
        g['count'] += 1
        g['total'] += int(o.amount)
        if o.payment_status == Order.PaymentStatus.CONFIRMED:
            g['paid'] += int(o.amount)
    numbers = dict(MonthlyStatement.objects.filter(month=month.replace(day=1)).values_list('sender_phone', 'number'))
    rows = sorted(groups.values(), key=lambda g: -g['total'])
    for g in rows:
        g['number'] = numbers.get(g['sender_phone'])
    return rows


def _statement_for(month, phone, name):
    month = month.replace(day=1)
    existing = MonthlyStatement.objects.filter(month=month, sender_phone=phone).first()
    if existing:
        return existing
    for _ in range(3):
        seq = MonthlyStatement.objects.filter(month=month).count() + 1
        try:
            with db_tx.atomic():
                return MonthlyStatement.objects.create(number=f'REL-{month:%Y%m}-{seq:03d}', month=month,
                                                       sender_phone=phone, sender_name=name[:150])
        except IntegrityError:
            existing = MonthlyStatement.objects.filter(month=month, sender_phone=phone).first()
            if existing:
                return existing
    raise RuntimeError('Numérotation du relevé impossible, réessayez.')


def statement_pdf(month: date, phone: str):
    phone = digits(phone)
    orders = [o for o in month_orders(month) if digits(o.pickup_phone) == phone]
    if not orders:
        return None
    company = CompanyInfo.current()
    statement = _statement_for(month, phone, orders[-1].pickup_name or phone)
    label = f'{MONTHS[month.month - 1]} {month.year}'
    flow = _header(company, 'RELEVÉ MENSUEL', [f'N° <b>{statement.number}</b>', f'Période : {label}',
                                                     f'Client : {_esc(statement.sender_name)}',
                                                     f'Téléphone : {_esc(orders[-1].pickup_phone)}'])
    rows = [['Date', 'Commande', 'Destinataire', 'Zone', 'État', 'Montant']]
    total = paid = 0
    for o in orders:
        is_paid = o.payment_status == Order.PaymentStatus.CONFIRMED
        total += int(o.amount)
        paid += int(o.amount) if is_paid else 0
        rows.append([timezone.localtime(o.created_at).strftime('%d/%m'), f'#{o.pk}',
                     Paragraph(_esc(f'{o.customer.name} — {o.customer.address[:60]}'), S['cell']),
                     o.delivery_zone.name[:22] if o.delivery_zone else '—',
                     'Payé' if is_paid else 'À payer', fcfa(o.amount)])
    flow.append(_grid(rows, [17 * mm, 20 * mm, 63 * mm, 30 * mm, 20 * mm, 30 * mm], money_cols=(5,)))
    flow += [Spacer(1, 5 * mm),
             Paragraph(f'{len(orders)} livraison(s) · Total : {fcfa(total)}', S['total']),
             Paragraph(f'Déjà payé : {fcfa(paid)} · <b>Reste à payer : {fcfa(total - paid)}</b>', S['right'])]
    flow += _footer_flow(company, 'Livraisons effectuées pendant la période.')
    return _build(flow, f'Relevé {statement.number}'), f'releve-{statement.number}.pdf', statement
