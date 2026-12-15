import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, Check, PackageCheck, Send } from 'lucide-react';
import { api } from '../api';
import { ErrorNote, Field, money, useLoad } from '../ui';
import MapPicker from '../MapPicker';
import { reverseGeocode, searchAddresses } from '../geocoding';

const EMPTY = {
  pickup_name: '', pickup_phone: '', pickup_address: '',
  customer_name: '', customer_phone: '', customer_address: '',
  items_description: '', delivery_zone: '',
};

export default function PublicOrder({ onBack }) {
  const [form, setForm] = useState(EMPTY);
  const [zones, , zonesError] = useLoad('/delivery-zones/');
  const [pickup, setPickup] = useState(null);
  const [dropoff, setDropoff] = useState(null);
  const [suggestions, setSuggestions] = useState([]);
  const [searching, setSearching] = useState(false);
  const [suggestionError, setSuggestionError] = useState('');
  const [suggestionsOpen, setSuggestionsOpen] = useState(false);
  const [addressSelected, setAddressSelected] = useState(false);
  const [manualAddressForPoint, setManualAddressForPoint] = useState(false);
  const [geocodeError, setGeocodeError] = useState('');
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
  const reverseRequest = useRef(0);
  const set = (key) => (event) => setForm((value) => ({ ...value, [key]: event.target.value }));
  const hasPickup = pickup?.latitude !== undefined && pickup.latitude !== ''
    && pickup?.longitude !== undefined && pickup.longitude !== ''
    && Number.isFinite(Number(pickup.latitude)) && Number.isFinite(Number(pickup.longitude));
  const hasDropoff = dropoff?.latitude !== undefined && dropoff.latitude !== ''
    && dropoff?.longitude !== undefined && dropoff.longitude !== ''
    && Number.isFinite(Number(dropoff.latitude)) && Number.isFinite(Number(dropoff.longitude));

  useEffect(() => {
    const query = form.pickup_address.trim();
    if (addressSelected || query.length < 3) {
      setSuggestions([]);
      setSearching(false);
      setSuggestionError('');
      return undefined;
    }

    const controller = new AbortController();
    const timer = setTimeout(async () => {
      setSearching(true);
      setSuggestionError('');
      try {
        setSuggestions(await searchAddresses(query, controller.signal));
        setSuggestionsOpen(true);
      } catch (e) {
        if (!controller.signal.aborted) setSuggestionError(e.message);
      } finally {
        if (!controller.signal.aborted) setSearching(false);
      }
    }, 350);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [form.pickup_address, addressSelected]);

  const updatePickupFromMap = async (point) => {
    const requestId = ++reverseRequest.current;
    setPickup(point);
    setManualAddressForPoint(false);
    setForm((value) => ({ ...value, pickup_address: '' }));
    setAddressSelected(true);
    setSuggestions([]);
    setGeocodeError('');
    setError('');
    try {
      const address = await reverseGeocode(point.latitude, point.longitude);
      if (requestId === reverseRequest.current) {
        setForm((value) => ({ ...value, pickup_address: address }));
      }
    } catch (e) {
      if (requestId === reverseRequest.current) {
        setManualAddressForPoint(true);
        setGeocodeError(e.message);
      }
    }
  };

  const selectSuggestion = (place) => {
    reverseRequest.current += 1;
    setPickup({ latitude: place.latitude, longitude: place.longitude });
    setManualAddressForPoint(false);
    setForm((value) => ({ ...value, pickup_address: place.label }));
    setAddressSelected(true);
    setSuggestions([]);
    setSuggestionsOpen(false);
    setGeocodeError('');
    setError('');
  };

  const changePickupAddress = (event) => {
    reverseRequest.current += 1;
    if (!manualAddressForPoint) setPickup(null);
    setForm((value) => ({ ...value, pickup_address: event.target.value }));
    setAddressSelected(false);
    setSuggestionsOpen(true);
    setGeocodeError('');
  };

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
      }).forEach(([key, value]) => body.append(key, value));
      if (itemsPhoto) body.append('items_photo', itemsPhoto);
      const result = await api('/public/orders/', {
        method: 'POST',
        body,
      });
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
    setError('');
    setStep((current) => Math.min(current + 1, 2));
  };

  return (
    <main className="public-order-page">
      <header className="assistant-header">
        <div className="assistant-brand"><span><PackageCheck size={20} /></span><div><b>Noo Faar Logistique</b><small>Nouvelle livraison</small></div></div>
        <button className="assistant-back" onClick={onBack}><ArrowLeft size={16} />Retour</button>
      </header>
      <section className="public-order-layout">
        <div className="public-order-intro">
          <span className="assistant-kicker">ÉTAPE {step + 1} SUR 3 · LIVRAISON</span>
          <h1>{step === 0 ? <>Où récupérer<br /><span>votre colis&nbsp;?</span></> : step === 1 ? <>À qui remettre<br /><span>votre colis&nbsp;?</span></> : <>Détails de<br /><span>l’envoi.</span></>}</h1>
          <p>{step === 0 ? 'Indiquez le point de départ et placez-le sur la carte : il sert à trouver un livreur disponible à proximité.' : step === 1 ? 'Renseignez le destinataire et la zone de livraison.' : 'Décrivez le colis. Vous payez par QR uniquement le tarif de livraison de la zone choisie.'}</p>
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
              <Field label="Nom de la boutique ou de l’expéditeur"><input required maxLength={150} value={form.pickup_name} onChange={set('pickup_name')} /></Field>
              <Field label="Téléphone de l’expéditeur"><input required type="tel" inputMode="tel" autoComplete="tel" value={form.pickup_phone} onChange={set('pickup_phone')} /></Field>
              <Field label="Adresse d’enlèvement" hint="Saisissez une adresse et choisissez une suggestion pour placer le point sur la carte.">
                <div className="pickup-address-control" onBlur={(event) => {
                  if (!event.currentTarget.contains(event.relatedTarget)) setSuggestionsOpen(false);
                }}>
                  <textarea
                    required
                    maxLength={1000}
                    rows={2}
                    value={form.pickup_address}
                    onChange={changePickupAddress}
                    onFocus={() => setSuggestionsOpen(true)}
                    role="combobox"
                    aria-autocomplete="list"
                    aria-expanded={suggestionsOpen && suggestions.length > 0}
                    aria-controls="pickup-address-suggestions"
                  />
                  {suggestionsOpen && suggestions.length > 0 && <ul id="pickup-address-suggestions" className="pickup-address-suggestions" role="listbox">
                    {suggestions.map((place) => <li key={`${place.latitude},${place.longitude},${place.label}`}>
                      <button type="button" role="option" aria-selected="false" onClick={() => selectSuggestion(place)}>
                        <span>{place.label}</span>
                      </button>
                    </li>)}
                  </ul>}
                </div>
                {searching && <span className="hint" role="status">Recherche d’adresses…</span>}
                {suggestionError && <span className="pickup-address-error" role="alert">{suggestionError}</span>}
                {geocodeError && <span className="pickup-address-error" role="alert">{geocodeError}</span>}
                <span className="hint">Suggestions par Photon · données OpenStreetMap.</span>
              </Field>
              <MapPicker label="Point d’enlèvement sur la carte" value={hasPickup ? pickup : null} onChange={updatePickupFromMap} />
              {error && <p className="public-order-error" role="alert">{error}</p>}
            </fieldset>}
            {step === 1 && <fieldset ref={activeFields}>
              <legend>Coordonnées du destinataire</legend>
              <Field label="Nom du destinataire"><input required maxLength={150} value={form.customer_name} onChange={set('customer_name')} /></Field>
              <Field label="Téléphone du destinataire"><input required type="tel" inputMode="tel" value={form.customer_phone} onChange={set('customer_phone')} /></Field>
              <Field label="Adresse de livraison"><textarea required maxLength={1000} rows={2} value={form.customer_address} onChange={(event) => {
                setDropoff(null);
                setForm((value) => ({ ...value, customer_address: event.target.value }));
              }} /></Field>
              <MapPicker
                label="Point de livraison sur la carte"
                value={hasDropoff ? dropoff : null}
                onChange={(point) => { setDropoff(point); setError(''); }}
              />
              {error && <p className="public-order-error" role="alert">{error}</p>}
              <Field label="Zone de livraison">
                <select required value={form.delivery_zone} onChange={set('delivery_zone')}>
                  <option value="">Choisir une zone</option>
                  {(zones || []).map((zone) => <option key={zone.id} value={zone.id}>{zone.name} · {money(zone.fee)}</option>)}
                </select>
              </Field>
              <ErrorNote>{zonesError}</ErrorNote>
              {zones && zones.length === 0 && <p className="public-order-error">Les zones de livraison ne sont pas encore configurées. Contactez l’équipe avant de passer commande.</p>}
            </fieldset>}
            {step === 2 && <fieldset ref={activeFields}>
              <legend>Contenu et paiement</legend>
              <Field label="Nature du colis (facultatif)"><textarea maxLength={1000} rows={2} value={form.items_description} onChange={set('items_description')} /></Field>
              <Field label="Photo du colis (facultative)" hint="Elle aidera le livreur à reconnaître le colis.">
                <input key={itemsPhoto ? "photo" : "empty"} type="file" accept="image/*" capture="environment" onChange={(event) => setItemsPhoto(event.target.files?.[0] || null)} />
                {itemsPhotoUrl && <span className="items-photo-preview"><img src={itemsPhotoUrl} alt="Aperçu du colis" /><button type="button" className="btn link" onClick={() => setItemsPhoto(null)}>Retirer la photo</button></span>}
              </Field>
              {form.delivery_zone && <p className="muted"><b>À payer par QR (tarif de livraison) : {money(zones?.find((zone) => zone.id === Number(form.delivery_zone))?.fee || 0)}</b></p>}
            </fieldset>}
            {step === 2 && <ErrorNote>{error}</ErrorNote>}
            <div className="public-order-actions">
              {step > 0 && <button type="button" className="public-order-previous" onClick={() => { setError(''); setStep((current) => current - 1); }}><ArrowLeft size={16} />Précédent</button>}
              {step < 2
                ? <button type="button" className="btn primary big" onClick={continueStep}>Continuer <ArrowRight size={17} /></button>
                : <button className="btn primary big" disabled={busy || !hasPickup || !hasDropoff || !zones?.length}>{busy ? 'Enregistrement…' : <>Demander une livraison <Send size={17} /></>}</button>}
            </div>
            {step === 0 && <small className="public-order-disclaimer">Votre position est utilisée uniquement pour rechercher un livreur proche du point d’enlèvement.</small>}
          </form>
        )}
      </section>
    </main>
  );
}
