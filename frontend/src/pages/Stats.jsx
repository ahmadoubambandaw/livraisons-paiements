import { useMemo, useState } from 'react';
import { Download } from 'lucide-react';
import { useLoad, money, Skeleton, ErrorNote, PageHead, Chips } from '../ui';

const iso = (d) => d.toISOString().slice(0, 10);
const daysAgo = (n) => { const d = new Date(); d.setDate(d.getDate() - n); return d; };
const PERIODS = {
  '7': ['7 jours', () => [iso(daysAgo(6)), iso(new Date())]],
  '30': ['30 jours', () => [iso(daysAgo(29)), iso(new Date())]],
  month: ['Ce mois', () => { const d = new Date(); return [iso(new Date(d.getFullYear(), d.getMonth(), 1, 12)), iso(d)]; }],
  '365': ['12 mois', () => { const d = new Date(); return [iso(new Date(d.getFullYear() - 1, d.getMonth() + 1, 1, 12)), iso(d)]; }],
};
const METRICS = { orders: ['Commandes', (v) => v], delivered: ['Livrées', (v) => v], revenue: ['Encaissé', money] };
const minutes = (m) => (m == null ? '—' : m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')}`);
const label = (row, granularity) => new Date(row.date + 'T12:00').toLocaleDateString('fr-FR', granularity === 'month' ? { month: 'short', year: '2-digit' } : { day: 'numeric', month: 'short' });

/* Histogramme à une seule série : une couleur, barres fines arrondies, info-bulle au survol. */
function BarChart({ rows, metric, granularity }) {
  const [hover, setHover] = useState(null);
  const [name, fmt] = METRICS[metric];
  const max = Math.max(1, ...rows.map((r) => r[metric]));
  const W = 720, H = 220, top = 12, bottom = 28, left = 8;
  const step = (W - left * 2) / rows.length;
  const bar = Math.max(3, Math.min(28, step * 0.62));
  const y = (v) => top + (H - top - bottom) * (1 - v / max);
  const every = Math.ceil(rows.length / 8);
  return (
    <div className="bar-chart" onMouseLeave={() => setHover(null)}>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${name} par ${granularity === 'month' ? 'mois' : 'jour'}`}>
        {[0.5, 1].map((f) => <line key={f} x1={left} x2={W - left} y1={y(max * f)} y2={y(max * f)} className="grid" />)}
        <line x1={left} x2={W - left} y1={H - bottom} y2={H - bottom} className="axis" />
        {rows.map((r, i) => {
          const x = left + step * i + (step - bar) / 2;
          const h = Math.max(r[metric] ? 2 : 0, H - bottom - y(r[metric]));
          return (
            <g key={r.date} onMouseEnter={() => setHover(i)} onFocus={() => setHover(i)} tabIndex={0}>
              <rect x={left + step * i} y={top} width={step} height={H - top - bottom} fill="transparent" />
              {h > 0 && (() => { const r = Math.min(4, h, bar / 2); return <path className={'bar' + (hover === i ? ' on' : '')} d={`M${x},${H - bottom} v${-(h - r)} q0,${-r} ${r},${-r} h${bar - 2 * r} q${r},0 ${r},${r} v${h - r} z`} />; })()}
              {i % every === 0 && <text x={left + step * i + step / 2} y={H - 8} textAnchor="middle">{label(r, granularity)}</text>}
            </g>
          );
        })}
        <text x={W - left} y={y(max) - 2} textAnchor="end" className="max">{fmt(max)}</text>
      </svg>
      {hover != null && rows[hover] && (
        <div className="bar-tip" style={{ left: `${((left + step * hover + step / 2) / W) * 100}%` }}>
          <b>{label(rows[hover], granularity)}</b>
          <span>{rows[hover].orders} commande(s) · {rows[hover].delivered} livrée(s)</span>
          <span>{money(rows[hover].revenue)} encaissé</span>
        </div>
      )}
    </div>
  );
}

function exportCsv(d) {
  const cell = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const lines = [
    [`Nio Far Logistic — statistiques du ${d.start} au ${d.end}`],
    [],
    ['Période', 'Commandes', 'Livrées', 'Échecs', 'Encaissé (F)'],
    ...d.series.map((r) => [r.date, r.orders, r.delivered, r.failed, r.revenue]),
    [],
    ['Zone', 'Commandes', 'Livrées', 'Échecs', 'Encaissé (F)'],
    ...d.zones.map((z) => [z.name, z.orders, z.delivered, z.failed, z.revenue]),
    [],
    ['Livreur', 'Livrées', 'Échecs', 'Encaissé (F)', 'Gains livreur (F)', 'Temps moyen (min)', 'Note moyenne', 'Nombre d’avis'],
    ...d.drivers.map((r) => [r.name, r.delivered, r.failed, r.revenue, r.earnings, r.avg_delivery_minutes ?? '', r.rating_average == null ? '' : String(r.rating_average).replace('.', ','), r.rating_count]),
  ];
  const csv = '\ufeff' + lines.map((l) => l.map(cell).join(';')).join('\r\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  a.download = `nio-far-statistiques-${d.start}-${d.end}.csv`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

export default function Stats() {
  const [period, setPeriod] = useState('30');
  const [metric, setMetric] = useState('orders');
  const [start, end] = useMemo(() => PERIODS[period][1](), [period]);
  const [d, , err] = useLoad(`/stats/?start=${start}&end=${end}`);
  const t = d?.totals;
  const tiles = t ? [
    ['Encaissé', money(t.revenue), `${t.delivered} livraison(s) réussie(s)`, 'main'],
    ['Marge après livreurs', money(t.margin), `Gains livreurs : ${money(t.driver_earnings)}`, 'net'],
    ['Taux de réussite', t.success_rate == null ? '—' : t.success_rate + ' %', `${t.failed} échec(s) · ${t.cancelled} annulée(s)`],
    ['Temps moyen de livraison', minutes(t.avg_delivery_minutes), 'De la commande à la remise'],
    ['Commandes', t.orders, `${t.in_progress} en cours`],
    ['Livré non payé', money(t.unpaid_delivered), 'À encaisser'],
    ['Note moyenne des livreurs', t.rating_average == null ? '—' : `${String(t.rating_average).replace('.', ',')} / 5`, `${t.rating_count} avis client(s)`],
  ] : [];
  return (
    <div className="page">
      <PageHead tag="Statistiques" title="Vos chiffres," accent={d ? `du ${new Date(d.start + 'T12:00').toLocaleDateString('fr-FR')} au ${new Date(d.end + 'T12:00').toLocaleDateString('fr-FR')}` : 'sur la période'}>
        {d && <button className="btn ghost" onClick={() => exportCsv(d)}><Download size={18} />Export Excel</button>}
      </PageHead>
      <Chips value={period} onChange={setPeriod} options={Object.entries(PERIODS).map(([k, [l]]) => [k, l])} />
      <ErrorNote>{err}</ErrorNote>
      {!d ? <Skeleton rows={6} /> : (<>
        <section className="stats stats-6" aria-label="Chiffres clés">
          {tiles.map(([l, v, hint, kind]) => <div key={l} className={'stat' + (kind ? ' ' + kind : '')}><b>{v}</b><span>{l}</span><small>{hint}</small></div>)}
        </section>
        <section className="panel">
          <div className="panel-head"><h2>{METRICS[metric][0]} par {d.granularity === 'month' ? 'mois' : 'jour'}</h2>
            <Chips value={metric} onChange={setMetric} options={Object.entries(METRICS).map(([k, [l]]) => [k, l])} /></div>
          {t.orders === 0 ? <p className="muted">Aucune commande sur cette période.</p> : <BarChart rows={d.series} metric={metric} granularity={d.granularity} />}
        </section>
        <div className="split">
          <section className="panel">
            <h2>Par zone</h2>
            {d.zones.length === 0 ? <p className="muted">Aucune donnée.</p> : <div className="table-wrap"><table className="table">
              <thead><tr><th>Zone</th><th>Commandes</th><th>Livrées</th><th>Échecs</th><th>Encaissé</th></tr></thead>
              <tbody>{d.zones.map((z) => <tr key={z.name}><td>{z.name}</td><td>{z.orders}</td><td>{z.delivered}</td><td>{z.failed}</td><td className="amount">{money(z.revenue)}</td></tr>)}</tbody>
            </table></div>}
          </section>
          <section className="panel">
            <h2>Par livreur</h2>
            {d.drivers.length === 0 ? <p className="muted">Aucune course attribuée.</p> : <div className="table-wrap"><table className="table">
              <thead><tr><th>Livreur</th><th>Livrées</th><th>Échecs</th><th>Temps moyen</th><th>Note</th><th>Gains</th></tr></thead>
              <tbody>{d.drivers.map((r) => <tr key={r.id}><td>{r.name}</td><td>{r.delivered}</td><td>{r.failed}</td><td>{minutes(r.avg_delivery_minutes)}</td><td>{r.rating_average == null ? '—' : `★ ${String(r.rating_average).replace('.', ',')} (${r.rating_count})`}</td><td className="amount">{money(r.earnings)}</td></tr>)}</tbody>
            </table></div>}
          </section>
        </div>
      </>)}
    </div>
  );
}
