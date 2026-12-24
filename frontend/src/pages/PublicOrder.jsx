import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, Check, MapPinned, PackageCheck, Send } from 'lucide-react';
import { api } from '../api';
import { ErrorNote, Field, money, useLoad } from '../ui';
import AddressPicker from '../AddressPicker';
import PlacePicker from '../PlacePicker';
import { rememberTracking } from '../trackingSession';
import { hasCircle, zoneForPoint } from '../zones';

const EMPTY = {
  pickup_name: '', pickup_phone: '', pickup_address: '',
  customer_name: '', customer_phone: '', customer_address: '',
  items_description: '', delivery_zone: '',
};

const validPoint = (p) => p && p.latitude !== '' && p.longitude !== '' && p.latitude != null && p.longitude != null
  && Number.isFinite(Number(p.latitude)) && Number.isFinite(Number(p.longitude));

export default function PublicOrder({ onBack }) {
  const [form, setForm] = useState(EMPTY);
  const [zones, , zonesError] = useLoad('/delivery-zones/');
  const [payOptions] = useLoad('/public/payment-options/');
  const [payWith, setPayWith] = useState('on_delivery');
  const online = Boolean(payOptions?.online);
  const [pickup, setPickup] = useState(null);
  const [dropoff, setDropoff] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [order, setOrder] = useState(null);
  const [itemsPhoto, setItemsPhoto] = useState(null);
  const [step, setStep] = useState(0);
  const [itemsPhotoUrl, setItemsPhotoUrl] = useState('');
  useEffect(() => {
    if (!itemsPhoto) { setItemsPhotoUrl(''); return undefined; }
    const url = URL.createObjectURL(itemsPhoto);
    setItemsPhotoUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [itemsPhoto]);
  const activeFields = useRef(null);
  const set = (key) => (event) => setForm((value) => ({ ...value, [key]: event.target.value }));
  const setValue = (key) => (value) => setForm((current) => ({ ...current, [key]: value }));
  const hasPickup = validPoint(pickup);
  const hasDropoff = validPoint(dropoff);

  /* Lien carte ↔ zones : la zone (et donc le tarif) suit le point de livraison. */
  const mapZones = useMemo(() => (zones || []).filter(hasCircle), [zones]);
  const manualZones = useMemo(() => (zones || []).filter((zone) => !hasCircle(zone)), [zones]);
  const detectedZone = useMemo(() => zoneForPoint(zones, hasDropoff ? dropoff : null), [zones, dropoff, hasDropoff]);
  const outsideZones = hasDropoff && !detectedZone && mapZones.length > 0 && manualZones.length === 0;
  useEffect(() => {
    if (detectedZone) setForm((value) => ({ ...value, delivery_zone: String(detectedZone.id) }));
    else setForm((value) => (manualZones.some((zone) => String(zone.id) === value.delivery_zone) ? value : { ...value, delivery_zone: '' }));
  }, [detectedZone, manualZones]);
  const selectedZone = (zones || []).find((zone) => zone.id === Number(form.delivery_zone));

  const submit = async (event) => {
    event.preventDefault();
    if (!hasPickup || !hasDropoff) {
      setError("Placez les points d'enlèvement et de livraison sur la carte avant d'envoyer la commande.");
      return;
    }
    setBusy(true);
    setError('');
    try {
      const body = new FormData();
      Object.entries({
        ...form,
        delivery_zone: Number(form.delivery_zone),
        pickup_latitude: Number(pickup.latitude),
        pickup_longitude: Number(pickup.longitude),
        dropoff_latitude: Number(dropoff.latitude),
        dropoff_longitude: Number(dropoff.longitude),
        payment_choice: online && payWith !== 'on_delivery' ? 'online' : 'on_delivery',
      }).forEach(([key, value]) => body.append(key, value));
      if (itemsPhoto) body.append('items_photo', itemsPhoto);
      const result = await api('/public/orders/', {
        method: 'POST',
        body,
      });
      // Pas de SMS : on ouvre directement la page de suivi, qui affichera le livreur dès son attribution.
      rememberTracking(result.id, form.customer_phone);
      if (online && payWith !== 'on_delivery') {
        // Paiement immédiat : on part sur la page Wave / Orange Money ; en cas de souci, la page de suivi propose de réessayer.
        try {
          const pay = await api('/public/orders/pay/', { method: 'POST', body: { order_id: result.id, phone: form.customer_phone, method: payWith } });
          location.assign(pay.checkout_url);
          return;
        } catch { /* on retombe sur la page de suivi */ }
      }
      location.assign('/?suivi=' + result.id);
      setOrder(result);
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  const continueStep = () => {
    const fields = [...(activeFields.current?.querySelectorAll('input, textarea, select') || [])];
    const invalid = fields.find((field) => !field.checkValidity());
    if (invalid) {
      invalid.reportValidity();
      return;
    }
    if (step === 0 && !hasPickup) {
      setError("Placez le point d'enlèvement sur la carte avant de continuer.");
      return;
    }
    if (step === 1 && !hasDropoff) {
      setError("Placez le point de livraison sur la carte avant de continuer.");
      return;
    }
    if (step === 1 && !selectedZone) {
      setError(outsideZones
        ? 'Ce point de livraison est en dehors de nos zones desservies.'
        : 'Choisissez la zone de livraison avant de continuer.');
      return;
    }
    setError('');
    setStep((current) => Math.min(current + 1, 2));
  };

  return (
    <main className="public-order-page">
      <header className="assistant-header">
        <div className="assistant-brand"><span><PackageCheck size={20} /></span><div><b>Nio Far Logistic</b><small>Nouvelle livraison</small></div></div>
        <button className="assistant-back" onClick={onBack}><ArrowLeft size={16} />Retour</button>
      </header>
      <section className="public-order-layout">
        <div className="public-order-intro">
          <span className="assistant-kicker">ÉTAPE {step + 1} SUR 3 · LIVRAISON</span>
          <h1>{step === 0 ? <>Où récupérer<br /><span>votre colis&nbsp;?</span></> : step === 1 ? <>À qui remettre<br /><span>votre colis&nbsp;?</span></> : <>Détails de<br /><span>l’envoi.</span></>}</h1>
          <p>{step === 0 ? 'Indiquez le point de départ et placez-le sur la carte : il sert à trouver un livreur disponible à proximité.' : step === 1 ? 'Renseignez le destinataire et la zone de livraison.' : 'Décrivez le colis et choisissez comment payer le tarif de livraison de la zone.'}</p>
          <div className="assistant-privacy"><PackageCheck size={17} /><span>Le livreur doit accepter la course. Les paiements ne sont confirmés qu’après vérification d’une transaction réelle.</span></div>
        </div>
        {order ? (
          <section className="public-order-success" aria-live="polite">
            <PackageCheck size={34} />
            <span className="assistant-kicker">DEMANDE ENREGISTRÉE</span>
            <h2>Commande #{order.id}</h2>
            <p>{order.detail} Livraison {order.delivery_zone} : {money(order.amount)} à payer par QR. Gardez le numéro de commande pour le suivi.</p>
            <p className="public-order-sms" role="status">{order.sms_status === 'sent'
              ? 'Un SMS de confirmation a été envoyé au numéro du destinataire. Vous recevrez les prochaines étapes par SMS.'
              : order.sms_status === 'failed'
                ? 'Le SMS de confirmation n’a pas pu être envoyé. Vous pouvez tout de même suivre votre commande avec son numéro et le téléphone du destinataire.'
                : 'Gardez le numéro de commande et le téléphone du destinataire pour accéder au suivi et à la carte.'}</p>
            <a className="btn primary" href={'/?suivi=' + order.id}>Suivre la commande</a>
            <button className="btn ghost" onClick={onBack}>Retour à l’accueil</button>
          </section>
        ) : (
          <form className="public-order-form" onSubmit={submit}>
            <ol className="public-order-steps" aria-label="Progression de la commande">
              {['Enlèvement', 'Destinataire', 'Colis'].map((label, index) => <li key={label} className={index === step ? 'active' : index < step ? 'complete' : ''}><span>{index < step ? <Check size={13} /> : index + 1}</span><b>{label}</b></li>)}
            </ol>
            {step === 0 && <fieldset ref={activeFields}>
              <legend>Point d’enlèvement</legend>
              <PlacePicker
                id="pickup-place"
                label="🙎🏽‍♂️/🙍🏽‍♀️ Nom de la boutique ou de l’expéditeur"
                hint="Tapez le nom d’une enseigne connue : les suggestions proches de vous remplissent aussi l’adresse et la carte."
                name={form.pickup_name}
                onName={setValue('pickup_name')}
                onPick={({ address, latitude, longitude }) => {
                  setValue('pickup_address')(address);
                  setPickup({ latitude, longitude });
                  setError('');
                }}
              />
              <Field label="📞 Téléphone de l’expéditeur"><input required type="tel" inputMode="tel" autoComplete="tel" value={form.pickup_phone} onChange={set('pickup_phone')} /></Field>
              <AddressPicker
                id="pickup-address"
                label="Adresse d’enlèvement"
                mapLabel="Point d’enlèvement sur la carte"
                address={form.pickup_address}
                onAddress={setValue('pickup_address')}
                point={hasPickup ? pickup : null}
                onPoint={(point) => { setPickup(point); setError(''); }}
              />
              <span className="hint">Suggestions par Photon · données OpenStreetMap.</span>
              {error && <p className="public-order-error" role="alert">{error}</p>}
            </fieldset>}
            {step === 1 && <fieldset ref={activeFields}>
              <legend>Coordonnées du destinataire</legend>
              <Field label="🙎🏽‍♂️/🙍🏽‍♀️ Nom du destinataire"><input required maxLength={150} value={form.customer_name} onChange={set('customer_name')} /></Field>
              <Field label="📞 Téléphone du destinataire"><input required type="tel" inputMode="tel" value={form.customer_phone} onChange={set('customer_phone')} /></Field>
              <AddressPicker
                id="dropoff-address"
                label="Adresse de livraison"
                mapLabel="Point de livraison sur la carte"
                address={form.customer_address}
                onAddress={setValue('customer_address')}
                point={hasDropoff ? dropoff : null}
                onPoint={(point) => { setDropoff(point); setError(''); }}
                zones={mapZones}
                highlight={detectedZone?.id ?? null}
              />
              {error && <p className="public-order-error" role="alert">{error}</p>}
              <ErrorNote>{zonesError}</ErrorNote>
              {zones && zones.length === 0 && <p className="public-order-error">Les zones de livraison ne sont pas encore configurées. Contactez l’équipe avant de passer commande.</p>}
              {detectedZone && <p className="zone-detected" role="status"><MapPinned size={17} /><span>Zone détectée : <b>{detectedZone.name}</b> · livraison {money(detectedZone.fee)}</span></p>}
              {outsideZones && <p className="public-order-error" role="alert">Ce point est en dehors de nos zones de livraison (cercles sur la carte). Déplacez le repère ou contactez l’équipe.</p>}
              {!detectedZone && manualZones.length > 0 && <Field label="Zone de livraison" hint={mapZones.length ? 'Ce point est hors des zones dessinées : choisissez une zone dans la liste.' : 'Placez le point, puis choisissez la zone.'}>
                <select required value={form.delivery_zone} onChange={set('delivery_zone')}>
                  <option value="">Choisir une zone</option>
                  {manualZones.map((zone) => <option key={zone.id} value={zone.id}>{zone.name} · {money(zone.fee)}</option>)}
                </select>
              </Field>}
            </fieldset>}
            {step === 2 && <fieldset ref={activeFields}>
              <legend>Contenu et paiement</legend>
              <Field label="📦 Nature du colis (facultatif)"><textarea maxLength={1000} rows={2} value={form.items_description} onChange={set('items_description')} /></Field>
              <Field label="📷 Photo du colis (facultative)" hint="Elle aidera le livreur à reconnaître le colis.">
                <input key={itemsPhoto ? "photo" : "empty"} type="file" accept="image/*" capture="environment" onChange={(event) => setItemsPhoto(event.target.files?.[0] || null)} />
                {itemsPhotoUrl && <span className="items-photo-preview"><img src={itemsPhotoUrl} alt="Aperçu du colis" /><button type="button" className="btn link" onClick={() => setItemsPhoto(null)}>Retirer la photo</button></span>}
              </Field>
              {selectedZone && <p className="muted"><b>Livraison {selectedZone.name} : {money(selectedZone.fee)}</b></p>}
              {online ? (
                <div className="pay-choice" role="radiogroup" aria-label="Paiement de la livraison">
                  <span className="pay-choice-title">Comment voulez-vous payer ?</span>
                  {[['wave', 'Payer maintenant avec Wave', 'wave'], ['orange_money', 'Payer maintenant avec Orange Money', 'om'], ['on_delivery', 'Payer à la livraison', 'later']].map(([value, label, tone]) => (
                    <label key={value} className={'pay-option ' + tone + (payWith === value ? ' on' : '')}>
                      <input type="radio" name="pay-with" value={value} checked={payWith === value} onChange={() => setPayWith(value)} />
                      <span>{label}</span>
                    </label>
                  ))}
                  <span className="hint">{payWith === 'on_delivery' ? 'Le livreur vous présentera un QR code Wave ou Orange Money à la remise du colis.' : 'Vous serez redirigé vers une page de paiement sécurisée, puis vers le suivi de votre commande.'}</span>
                </div>
              ) : selectedZone && <p className="hint">Paiement par QR code Wave ou Orange Money à la livraison.</p>}
            </fieldset>}
            {step === 2 && <ErrorNote>{error}</ErrorNote>}
            <div className="public-order-actions">
              {step > 0 && <button type="button" className="public-order-previous" onClick={() => { setError(''); setStep((current) => current - 1); }}><ArrowLeft size={16} />Précédent</button>}
              {step < 2
                ? <button type="button" className="btn primary big" onClick={continueStep}>Continuer <ArrowRight size={17} /></button>
                : <button className="btn primary big" disabled={busy || !hasPickup || !hasDropoff || !selectedZone}>{busy ? 'Enregistrement…' : online && payWith !== 'on_delivery' ? <>Commander et payer {selectedZone ? money(selectedZone.fee) : ''} <Send size={17} /></> : <>Demander une livraison <Send size={17} /></>}</button>}
            </div>
            {step === 0 && <small className="public-order-disclaimer">Votre position est utilisée uniquement pour rechercher un livreur proche du point d’enlèvement.</small>}
          </form>
        )}
      </section>
    </main>
  );
}
