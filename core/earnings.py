"""Gains des livreurs : un gain par course livrée, calculé avec la règle en vigueur.

Tant qu'un gain n'est pas versé, il suit la règle (modifier la règle recalcule les gains non payés).
Un gain versé ne change plus jamais.
"""
from django.db import transaction as db_tx
from django.db.models import Count, Max, Sum

from .models import DriverEarning, DriverPayout, PaySettings, User


class PayoutError(Exception):
    pass


def record_earning(order):
    if not order.driver_id:
        return None
    rule = PaySettings.current()
    earning, _ = DriverEarning.objects.get_or_create(
        order=order, defaults={'driver_id': order.driver_id, 'amount': rule.earning_for(order)})
    return earning


def recompute_unpaid():
    rule = PaySettings.current()
    count = 0
    for earning in DriverEarning.objects.filter(payout__isnull=True).select_related('order'):
        amount = rule.earning_for(earning.order)
        if earning.amount != amount:
            earning.amount = amount
            earning.save(update_fields=['amount'])
            count += 1
    return count


def balances():
    """Une ligne par livreur : à payer, déjà payé, dernier versement."""
    unpaid = {r['driver']: r for r in DriverEarning.objects.filter(payout__isnull=True)
              .values('driver').annotate(total=Sum('amount'), count=Count('id'))}
    paid = {r['driver']: r for r in DriverPayout.objects.values('driver')
            .annotate(total=Sum('amount'), last=Max('paid_at'))}
    rows = []
    for driver in User.objects.filter(role=User.Role.DRIVER).order_by('first_name', 'username'):
        u, p = unpaid.get(driver.pk, {}), paid.get(driver.pk, {})
        rows.append({
            'driver': driver.pk,
            'driver_name': driver.get_full_name() or driver.username,
            'driver_phone': driver.phone,
            'unpaid_total': u.get('total') or 0,
            'unpaid_count': u.get('count') or 0,
            'paid_total': p.get('total') or 0,
            'last_payout_at': p.get('last'),
        })
    return rows


@db_tx.atomic
def pay_driver(driver, *, by, method='', note=''):
    earnings = list(DriverEarning.objects.select_for_update().filter(driver=driver, payout__isnull=True))
    total = sum((e.amount for e in earnings), 0)
    if not earnings or total <= 0:
        raise PayoutError('Rien à verser à ce livreur pour le moment.')
    payout = DriverPayout.objects.create(driver=driver, amount=total, method=method, note=note, paid_by=by)
    DriverEarning.objects.filter(pk__in=[e.pk for e in earnings]).update(payout=payout)
    return payout


def driver_summary(driver):
    from datetime import timedelta

    from django.utils import timezone

    today = timezone.localdate()
    week_start = today - timedelta(days=today.weekday())
    mine = DriverEarning.objects.filter(driver=driver)

    def total(qs):
        return qs.aggregate(t=Sum('amount'))['t'] or 0

    from django.db.models import Avg

    rule = PaySettings.current()
    rated = driver.ratings.all()
    avg = rated.aggregate(a=Avg('stars'))['a']
    return {
        'rating': {'average': round(avg, 1) if avg is not None else None, 'count': rated.count(),
                   'recent': [{'stars': r.stars, 'comment': r.comment, 'order': r.order_id, 'created_at': r.created_at}
                              for r in rated[:5]]},
        'rule': {'mode': rule.mode, 'value': rule.value},
        'balance': total(mine.filter(payout__isnull=True)),
        'today': total(mine.filter(created_at__date=today)),
        'week': total(mine.filter(created_at__date__gte=week_start)),
        'month': total(mine.filter(created_at__date__gte=today.replace(day=1))),
        'deliveries_month': mine.filter(created_at__date__gte=today.replace(day=1)).count(),
        'earnings': [{
            'id': e.pk, 'order': e.order_id, 'amount': e.amount, 'created_at': e.created_at,
            'zone': e.order.delivery_zone.name if e.order.delivery_zone else '',
            'customer_address': e.order.customer.address, 'paid': e.payout_id is not None,
        } for e in mine.select_related('order__delivery_zone', 'order__customer')[:40]],
        'payouts': [{'id': p.pk, 'amount': p.amount, 'method': p.method, 'note': p.note, 'paid_at': p.paid_at,
                     'count': p.earnings.count()} for p in driver.payouts.all()[:20]],
    }
