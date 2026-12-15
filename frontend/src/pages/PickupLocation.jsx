import { useEffect, useState } from 'react';
import { MapPin } from 'lucide-react';
import { api } from '../api';
import { useLoad, useToast, PageHead, Field, Skeleton, ErrorNote } from '../ui';
import AddressPicker from '../AddressPicker';

const EMPTY = { name: '', phone: '', address: '', latitude: '', longitude: '' };

export default function PickupLocation() {
  const [location, reload, loadError] = useLoad('/pickup-location/');
  const [form, setForm] = useState(EMPTY);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const toast = useToast();

  useEffect(() => {
    if (!location) return;
    setForm({
      name: location.name || '',
      phone: location.phone || '',
      address: location.address || '',
      latitude: location.latitude == null ? '' : String(location.latitude),
      longitude: location.longitude == null ? '' : String(location.longitude),
    });
  }, [location]);

  const set = (key) => (event) => setForm((value) => ({ ...value, [key]: event.target.value }));
  const hasPoint = form.latitude !== '' && form.longitude !== '';

  const submit = async (event) => {
    event.preventDefault();
    if (!hasPoint) { setError('Placez le point de collecte sur la carte.'); return; }
    setBusy(true);
    setError('');
    try {
      await api('/pickup-location/', {
        method: 'PUT',
        body: {
          ...form,
          latitude: Number(form.latitude),
          longitude: Number(form.longitude),
        },
      });
      toast('Point de collecte enregistré');
      reload();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="page">
      <PageHead tag="Dispatch GPS" title="Point de collecte," accent="configuré une seule fois" />
      <section className="panel">
        <div className="section-kicker">Attribution automatique</div>
        <p className="muted">
          Les nouvelles commandes créées par l’administration utiliseront ce lieu d’enlèvement.
          Le livreur disponible le plus proche recevra une proposition de course; s’il ne répond pas
          sous 2 minutes, elle sera proposée au suivant. L’administrateur n’a pas besoin de rester connecté.
        </p>
        <p className="muted">
          Placez le point sur la carte (ou utilisez « Ma position » depuis le lieu de collecte).
          Il sera conservé pour les prochaines commandes.
        </p>
      </section>
      <ErrorNote>{loadError}</ErrorNote>
      {!location ? <Skeleton rows={3} /> : (
        <form className="form panel" onSubmit={submit}>
          <fieldset>
            <legend>Lieu d’enlèvement</legend>
            <Field label="Nom du lieu"><input required maxLength={150} value={form.name} onChange={set('name')} placeholder="Ex. Boutique principale" /></Field>
            <Field label="Téléphone de contact (facultatif)"><input type="tel" inputMode="tel" value={form.phone} onChange={set('phone')} /></Field>
            <AddressPicker
              id="pickup-location"
              label="Adresse"
              mapLabel="Emplacement du point de collecte"
              hint="Tapez l’adresse et choisissez une suggestion, touchez la carte ou utilisez « Ma position »."
              address={form.address}
              onAddress={(address) => setForm((value) => ({ ...value, address }))}
              point={hasPoint ? { latitude: Number(form.latitude), longitude: Number(form.longitude) } : null}
              onPoint={({ latitude, longitude }) => setForm((value) => ({ ...value, latitude: String(latitude), longitude: String(longitude) }))}
            />
          </fieldset>
          <ErrorNote>{error}</ErrorNote>
          <button className="btn primary" disabled={busy}>{busy ? 'Enregistrement…' : <><MapPin size={17} />Enregistrer le point de collecte</>}</button>
        </form>
      )}
    </div>
  );
}
