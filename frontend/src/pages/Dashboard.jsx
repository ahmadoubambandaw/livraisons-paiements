import { useEffect } from 'react';
import { AlertTriangle, BellRing, UserX, PackageX, ArrowRightLeft, FileWarning, Plus, Bike, MessageSquareText } from 'lucide-react';
import { fileStatus } from './Team';
import AppAlerts from '../AppAlerts';
import { useLoad, money, timeAgo, userName, Skeleton, ErrorNote, Rail, Badge, PageHead } from '../ui';

const ACTIONS = {
  'order.created': 'a créé la commande', 'order.updated': 'a modifié la commande', 'delivery.status': 'a mis à jour la livraison',
  'order.payment_claim_reported': 'signale un paiement client', 'transaction.recorded': 'a importé une transaction',
  'order.cancelled.public': 'a annulé la commande', 'customer.feedback.submitted': 'a transmis un retour client',
  'delivery.order.released.admin': 'a remis la commande en libre', 'delivery.order.released.driver': 'a refusé la commande',
  'payment.matched.manual': 'a rapproché manuellement une transaction', 'payment.matched.auto': 'Rapprochement automatique d\'une transaction',
  'driver_document.added': 'a ajouté une pièce au dossier de', 'driver_document.deleted': 'a retiré une pièce du dossier de',
  'merchant_account.updated': 'a modifié un compte marchand', 'user.deactivated': 'a désactivé un utilisateur',
  'driver.rated': 'Note client reçue pour la commande', 'statement.generated': 'a édité un relevé mensuel', 'company.updated': 'a modifié les coordonnées de l’entreprise', 'driver.payout': 'a enregistré un versement à un livreur',
   'pay_settings.updated': 'a modifié la rémunération des livreurs',
  'payment.online.started': 'Paiement en ligne ouvert', 'payment.online.paid': 'Paiement en ligne reçu', 'payment.online.cancelled': 'Paiement en ligne annulé',
};
export const describe = (l) => ACTIONS[l.action] || l.action;

export default function Dashboard({ go, me }) {
  const [d, reloadDashboard, err] = useLoad('/dashboard/');
  const [orders, reloadOrders, ordersError] = useLoad('/orders/');
  const [txs] = useLoad('/transactions/');
  const [logs] = useLoad('/audit-logs/');
  const [users] = useLoad('/users/');
  useEffect(() => {
    const timer = setInterval(() => { reloadOrders(); reloadDashboard(); }, 30000);
    return () => clearInterval(timer);
  }, [reloadOrders, reloadDashboard]);
  if (err) return <ErrorNote>{err}</ErrorNote>;
  if (ordersError) return <ErrorNote>{ordersError}</ErrorNote>;
  if (!d || !orders || !txs) return <Skeleton rows={6} />;

  const byId = Object.fromEntries((users || []).map((u) => [u.id, u]));
  const toCheck = txs.filter((t) => ['to_check', 'unidentified'].includes(t.status));
  const noDriver = orders.filter((o) => !o.driver && !['delivered', 'failed', 'cancelled'].includes(o.delivery_status));
  const pickupOverdue = orders.filter((o) => o.pickup_overdue);
  const feedbackCount = orders.reduce((count, order) => count + (order.feedbacks?.length || 0), 0);
  const failed = orders.filter((o) => o.delivery_status === 'failed');
  const claims = (logs || []).filter((l) => l.action === 'order.payment_claim_reported')
    .filter((l) => orders.find((o) => String(o.id) === l.object_id && o.payment_status !== 'confirmed'));
  const deliveredUnpaid = orders.filter((o) => o.delivery_status === 'delivered' && o.payment_status !== 'confirmed');
  const badFiles = (users || []).filter((u) => u.role === 'driver' && u.is_active && fileStatus(u)[0] !== 'ok');
  const live = orders.filter((o) => ['assigned', 'picked_up', 'on_the_way'].includes(o.delivery_status));

  const todo = [
    [toCheck.length, ArrowRightLeft, 'transaction(s) à rapprocher', 'Associez chaque paiement reçu à sa commande.', () => go('tx'), 'check'],
    [claims.length, BellRing, 'client(s) disent avoir payé', 'Vérifiez que la transaction est bien arrivée.', () => go('tx'), 'check'],
    [deliveredUnpaid.length, AlertTriangle, 'livrée(s) sans paiement confirmé', 'Marchandise remise, argent pas encore rapproché.', () => go('orders', { payment: 'pending' }), 'bad'],
    [noDriver.length, UserX, 'commande(s) sans livreur', 'Attribuez un livreur pour lancer la livraison.', () => go('orders', { delivery: 'created' }), 'wait'],
    [pickupOverdue.length, AlertTriangle, 'livreur(s) en retard à l’enlèvement', 'Plus de 5 minutes après attribution sans récupération.', () => go('orders', { pickupOverdue: true }), 'bad'],
    [feedbackCount, MessageSquareText, 'retour(s) client à consulter', 'Avis ou signalement transmis depuis le suivi.', () => go('orders', { feedbackOnly: true }), 'check'],
    [d.notifications_failed, BellRing, 'SMS client(s) en échec', 'Vérifiez la configuration Twilio ou renvoyez le SMS depuis la commande.', () => go('orders'), 'bad'],
    [badFiles.length, FileWarning, 'dossier(s) livreur incomplet(s)', 'Pièce manquante ou expirée : complétez le dossier.', () => go('team'), 'wait'],
    [failed.length, PackageX, 'livraison(s) en échec', 'Recontactez le client ou réattribuez.', () => go('orders', { delivery: 'failed' }), 'bad'],
  ].filter(([n]) => n > 0);

  const h = new Date().getHours();
  const stats = [
    ['Encaissé et rapproché', money(d.confirmed_total), `${txs.filter((t) => t.status === 'matched').length} paiement(s) Wave / Orange Money`, 'main'],
    ['En attente de paiement', money(d.pending_total), `${orders.filter((o) => o.payment_status !== 'confirmed').length} commande(s) non payée(s)`],
    ['Frais prestataires', money(d.fees), 'Prélevés sur les paiements reçus'],
    ['Net estimé', money(d.net_estimated), 'Encaissé − frais − remboursements', 'net'],
  ];
  return (
    <div className="page">
      <PageHead tag={new Date().toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' })}
        title={`${h < 18 ? 'Bonjour' : 'Bonsoir'} ${me.first_name || me.username},`}
        accent={live.length ? `${live.length} livraison(s) en cours` : 'aucune livraison en cours'}>
        <button className="btn primary" onClick={() => go('orders')}><Plus size={18} />Nouvelle commande</button>
      </PageHead>

      <AppAlerts role="admin" />

      <section className="delivery-banner" aria-label="Une livraison en mouvement">
        <div className="delivery-copy"><span className="delivery-eyebrow">Sur la route</span><strong>Vos livraisons avancent.</strong><small>Chaque colis, suivi jusqu’à sa destination.</small></div>
        <div className="delivery-road" aria-hidden="true"><span className="road-dashes" /><span className="delivery-bike"><Bike size={44} strokeWidth={1.8} /></span></div>
      </section>

      <section className="stats" aria-label="Encaissements">
        {stats.map(([label, value, hint, kind]) => (
          <div key={label} className={'stat' + (kind ? ' ' + kind : '')}><b>{value}</b><span>{label}</span><small>{hint}</small></div>
        ))}
      </section>

      <div className="split">
        <section className="panel">
          <h2>À traiter</h2>
          {todo.length === 0 ? <p className="all-good">Rien à traiter. Tous les paiements reçus sont rapprochés.</p> : (
            <ul className="todo">
              {todo.map(([n, Icon, label, hint, onClick, tone]) => (
                <li key={label}><button className={'todo-item t-' + tone} onClick={onClick}>
                  <span className="ico-badge"><Icon size={19} /></span><span><b>{n} {label}</b><small>{hint}</small></span></button></li>
              ))}
            </ul>
          )}
        </section>

        <section className="panel">
          <h2>En livraison maintenant</h2>
          {live.length === 0 ? <p className="muted">Aucune livraison en cours.</p> : (
            <ul className="live">
              {live.slice(0, 6).map((o) => (
                <li key={o.id} onClick={() => go('orders', { open: o.id })}>
                  <div className="live-top"><b>#{o.id} {o.customer_detail.name}</b><span className="amount">{money(o.amount)}</span></div>
                  <Rail status={o.delivery_status} compact />
                  <small className="muted">{userName(byId[o.driver])} · <Badge s={o.payment_status} /></small>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      <section className="panel">
        <h2>Activité récente</h2>
        {!logs ? <Skeleton rows={3} /> : logs.length === 0 ? <p className="muted">Aucune activité pour le moment.</p> : (
          <ul className="feed">
            {logs.slice(0, 8).map((l) => (
              <li key={l.id}><span className="feed-who">{l.user ? userName(byId[l.user]) : 'Système'}</span> {describe(l)} {l.object_type === 'Order' ? `#${l.object_id}` : l.object_type === 'User' ? userName(byId[l.object_id]) : ''}
                <time>{timeAgo(l.created_at)}</time></li>
            ))}
          </ul>
        )}
        <button className="btn link" onClick={() => go('log')}>Voir tout le journal</button>
      </section>
    </div>
  );
}
