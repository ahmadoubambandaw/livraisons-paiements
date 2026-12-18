"""Statistiques chiffrées pour le tableau de bord admin (sur une période)."""
from collections import defaultdict
from datetime import date, timedelta

from django.utils import timezone

from .models import DeliveryEvent, Order

DS = Order.DeliveryStatus


def _minutes(start, end):
    return max(0, (end - start).total_seconds() / 60)


def compute(start: date, end: date):
    orders = list(Order.objects.filter(created_at__date__gte=start, created_at__date__lte=end)
                  .select_related('delivery_zone', 'driver', 'earning', 'rating'))
    delivered_at = {}
    for ev in DeliveryEvent.objects.filter(order__in=[o.pk for o in orders], status=DS.DELIVERED).order_by('created_at'):
        delivered_at.setdefault(ev.order_id, ev.created_at)

    monthly = (end - start).days > 62
    def bucket(d):
        return d.replace(day=1) if monthly else d

    series = {}
    cursor = bucket(start)
    while cursor <= end:
        series[cursor] = {'date': cursor, 'orders': 0, 'delivered': 0, 'failed': 0, 'revenue': 0}
        cursor = (cursor.replace(day=28) + timedelta(days=4)).replace(day=1) if monthly else cursor + timedelta(days=1)

    zones = defaultdict(lambda: {'orders': 0, 'delivered': 0, 'failed': 0, 'revenue': 0})
    drivers = defaultdict(lambda: {'delivered': 0, 'failed': 0, 'revenue': 0, 'earnings': 0, 'minutes': [], 'stars': []})
    all_stars = []
    totals = {'orders': 0, 'delivered': 0, 'failed': 0, 'cancelled': 0, 'in_progress': 0,
              'revenue': 0, 'unpaid_delivered': 0, 'driver_earnings': 0}
    all_minutes = []

    for o in orders:
        day = bucket(timezone.localtime(o.created_at).date())
        paid = o.payment_status == Order.PaymentStatus.CONFIRMED
        amount = int(o.amount)
        row = series.setdefault(day, {'date': day, 'orders': 0, 'delivered': 0, 'failed': 0, 'revenue': 0})
        zone = zones[o.delivery_zone.name if o.delivery_zone else 'Sans zone']
        totals['orders'] += 1
        row['orders'] += 1
        zone['orders'] += 1
        if paid:
            totals['revenue'] += amount
            row['revenue'] += amount
            zone['revenue'] += amount
        status = o.delivery_status
        if status == DS.DELIVERED:
            totals['delivered'] += 1
            row['delivered'] += 1
            zone['delivered'] += 1
            if not paid:
                totals['unpaid_delivered'] += amount
        elif status == DS.FAILED:
            totals['failed'] += 1
            row['failed'] += 1
            zone['failed'] += 1
        elif status == DS.CANCELLED:
            totals['cancelled'] += 1
        else:
            totals['in_progress'] += 1
        earning = getattr(o, 'earning', None)
        if earning:
            totals['driver_earnings'] += int(earning.amount)
        if o.driver_id:
            d = drivers[o.driver_id]
            d['name'] = o.driver.get_full_name() or o.driver.username
            if status == DS.DELIVERED:
                d['delivered'] += 1
            elif status == DS.FAILED:
                d['failed'] += 1
            if paid:
                d['revenue'] += amount
            if earning:
                d['earnings'] += int(earning.amount)
            rating = getattr(o, 'rating', None)
            if rating:
                d['stars'].append(rating.stars)
                all_stars.append(rating.stars)
            if o.pk in delivered_at:
                minutes = _minutes(o.created_at, delivered_at[o.pk])
                d['minutes'].append(minutes)
                all_minutes.append(minutes)

    finished = totals['delivered'] + totals['failed']
    totals['success_rate'] = round(100 * totals['delivered'] / finished) if finished else None
    totals['avg_delivery_minutes'] = round(sum(all_minutes) / len(all_minutes)) if all_minutes else None
    totals['margin'] = totals['revenue'] - totals['driver_earnings']
    totals['rating_average'] = round(sum(all_stars) / len(all_stars), 1) if all_stars else None
    totals['rating_count'] = len(all_stars)

    def avg(values):
        return round(sum(values) / len(values)) if values else None

    return {
        'start': start, 'end': end, 'granularity': 'month' if monthly else 'day',
        'totals': totals,
        'series': [series[k] for k in sorted(series)],
        'zones': sorted(({'name': k, **v} for k, v in zones.items()), key=lambda r: -r['orders']),
        'drivers': sorted(({'id': k, 'name': v['name'], 'delivered': v['delivered'], 'failed': v['failed'],
                            'revenue': v['revenue'], 'earnings': v['earnings'],
                            'avg_delivery_minutes': avg(v['minutes']),
                            'rating_average': round(sum(v['stars']) / len(v['stars']), 1) if v['stars'] else None,
                            'rating_count': len(v['stars'])} for k, v in drivers.items()),
                          key=lambda r: -r['delivered']),
    }
