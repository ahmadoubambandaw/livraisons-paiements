import { useState } from 'react';
import { Phone, MapPin, QrCode, Camera, X, BellRing, PackageX, RefreshCw } from 'lucide-react';
import { api } from '../api';
import { useLoad, useToast, money, Badge, Rail, Chips, Drawer, Field, Empty, Skeleton, ErrorNote, Provider } from '../ui';

const NEXT = { assigned: ['picked_up', "J'ai récupéré le colis"], picked_up: ['on_the_way', 'Je pars livrer'], on_the_way: ['delivered', 'Colis remis au client'] };

function QrScreen({ accounts, onClose }) {
  const active = (accounts || []).filter((a) => a.qr_image);
  const [i, setI] = useState(0);
  const a = active[i];
  return (
    <div className="qr-screen" role="dialog" aria-modal="true" aria-label="QR code de paiement">
      <button className="icon close" onClick={onClose} aria-label="Fermer"><X size={26} /></button>
      {!a ? <p>Aucun QR code configuré. Prévenez l'administrateur.</p> : (<>
        <Provider p={a.provider} /><h2>{a.label}</h2>
        <img src={a.qr_image} alt={'QR code ' + a.label} />
        <p>Le client scanne ce code avec son application et paie directement l'entreprise.</p>
        {active.length > 1 && <div className="seg">{active.map((x, k) => <button key={x.id} className={k === i ? 'on' : ''} onClick={() => setI(k)}>{x.provider === 'wave' ? 'Wave' : 'Orange Money'}</button>)}</div>}
      </>)}
    </div>
  );
}

function StepSheet({ mode, order, onClose, done }) {
  const [note, setNote] = useState('');
  const [file, setFile] = useState(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const toast = useToast();
  if (!mode) return null;
  const cfg = {
    delivered: ['Confirmer la remise', 'Colis remis', 'Note (facultatif)', false],
    failed: ['Signaler un échec', "Signaler l'échec", 'Que s\'est-il passé ?', true],
    claim: ['Le client dit avoir payé', 'Envoyer le signalement', 'Précision (facultatif), par ex. « payé par Wave à 14h »', false],
  }[mode];
  const submit = async (e) => {
    e.preventDefault(); setBusy(true); setErr('');
    try {
      if (mode === 'claim') {
        await api(`/orders/${order.id}/payment-claim/`, { method: 'POST', body: { note } });
        toast("Signalement envoyé. L'administrateur va vérifier le paiement.");
      } else {
        const fd = new FormData(); fd.append('status', mode); fd.append('note', note); if (file) fd.append('proof', file);
        await api(`/orders/${order.id}/delivery-status/`, { method: 'POST', body: fd });
        toast(mode === 'delivered' ? `Commande #${order.id} livrée` : 'Échec signalé', mode === 'delivered' ? 'ok' : 'warn');
      }
      done(); onClose();
    } catch (x) { setErr(x.message); } finally { setBusy(false); }
  };
  return (
    <Drawer open onClose={onClose} title={cfg[0]}
      footer={<><button className="btn ghost" onClick={onClose}>Annuler</button><button className={'btn ' + (mode === 'failed' ? 'danger' : 'primary')} form="step" disabled={busy}>{cfg[1]}</button></>}>
      <form id="step" className="form" onSubmit={submit}>
        {mode === 'delivered' && order.payment_status !== 'confirmed' && <p className="notice check">Le paiement n'est pas encore confirmé. Si le client n'a pas payé, montrez-lui le QR code avant de remettre le colis.</p>}
        {mode === 'claim' && <p className="notice">Ceci ne confirme pas le paiement. L'administrateur vérifiera que l'argent est bien arrivé sur le compte.</p>}
        <Field label={cfg[2]}><textarea rows={3} required={cfg[3]} value={note} onChange={(e) => setNote(e.target.value)} /></Field>
        {mode !== 'claim' && (
          <Field label="Photo (facultatif)">
            <label className="upload small">{file ? <img src={URL.createObjectURL(file)} alt="Photo jointe" /> : <><Camera size={20} /><span>Prendre une photo</span></>}
              <input type="file" accept="image/*" capture="environment" onChange={(e) => setFile(e.target.files[0])} /></label>
          </Field>
        )}
        <ErrorNote>{err}</ErrorNote>
      </form>
    </Drawer>
  );
}

function Mission({ o, onSheet, step }) {
  const next = NEXT[o.delivery_status];
  const closed = ['delivered', 'failed'].includes(o.delivery_status);
  return (
    <article className={'mission' + (closed ? ' closed' : '')}>
      <div className="mission-top">
        <div><span className="muted">#{o.id}</span><h3>{o.customer_name}</h3></div>
        <div className="mission-pay"><b className="amount">{money(o.amount)}</b><Badge s={o.payment_status} /></div>
      </div>
      <Rail status={o.delivery_status} />
      <p className="ico"><MapPin size={16} />{o.customer_address}</p>
      <p className="muted small-text">{o.items_description}</p>
      {!closed && (<>
        <div className="mission-links">
          <a className="btn ghost" href={'tel:' + o.customer_phone}><Phone size={18} />Appeler</a>
          <a className="btn ghost" href={'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(o.customer_address)} target="_blank" rel="noreferrer"><MapPin size={18} />Itinéraire</a>
        </div>
        {next && <button className="btn primary big" onClick={() => (next[0] === 'delivered' ? onSheet('delivered', o) : step(o, next[0]))}>{next[1]}</button>}
        <div className="mission-more">
          {o.payment_status !== 'confirmed' && <button className="btn link" onClick={() => onSheet('claim', o)}><BellRing size={16} />Le client dit avoir payé</button>}
          <button className="btn link danger-text" onClick={() => onSheet('failed', o)}><PackageX size={16} />Signaler un échec</button>
        </div>
      </>)}
    </article>
  );
}

export default function Driver({ me }) {
  const [orders, reload, err] = useLoad('/orders/');
  const [accounts] = useLoad('/merchant-accounts/');
  const [tab, setTab] = useState('live');
  const [qr, setQr] = useState(false);
  const [sheet, setSheet] = useState(null);
  const toast = useToast();
  const step = async (o, status) => {
    try { await api(`/orders/${o.id}/delivery-status/`, { method: 'POST', body: { status } }); reload(); toast(status === 'picked_up' ? 'Colis récupéré' : 'En route'); }
    catch (x) { toast(x.message, 'warn'); }
  };
  const live = (orders || []).filter((o) => !['delivered', 'failed'].includes(o.delivery_status));
  const done = (orders || []).filter((o) => ['delivered', 'failed'].includes(o.delivery_status));
  const list = tab === 'live' ? live : done;
  const toCollect = live.filter((o) => o.payment_status !== 'confirmed').reduce((s, o) => s + Number(o.amount), 0);
  return (
    <div className="driver">
      <div className="driver-head">
        <div><h1>Bonjour {me.first_name || me.username}</h1>
          <p>{live.length ? `${live.length} mission(s) en cours · ${money(toCollect)} à faire payer par QR` : 'Aucune mission en cours'}</p></div>
        <button className="icon" onClick={reload} aria-label="Actualiser"><RefreshCw size={20} /></button>
      </div>
      <Chips value={tab} onChange={setTab} options={[['live', 'En cours', live.length], ['done', 'Terminées', done.length]]} />
      <ErrorNote>{err}</ErrorNote>
      {!orders ? <Skeleton rows={3} /> : list.length === 0 ? (
        <Empty title={tab === 'live' ? 'Pas de mission pour le moment' : 'Aucune livraison terminée'} text={tab === 'live' ? "Les commandes que l'administrateur vous attribue apparaîtront ici." : ''} />
      ) : list.map((o) => <Mission key={o.id} o={o} step={step} onSheet={(mode, order) => setSheet({ mode, order })} />)}
      <p className="rule">Vous n'encaissez jamais d'argent. Le client paie uniquement par QR code.</p>
      <button className="qr-fab" onClick={() => setQr(true)}><QrCode size={22} />Montrer le QR code</button>
      {qr && <QrScreen accounts={accounts} onClose={() => setQr(false)} />}
      <StepSheet mode={sheet?.mode} order={sheet?.order} onClose={() => setSheet(null)} done={reload} />
    </div>
  );
}
