import { useEffect, useMemo, useState } from 'react';
import { MapPinned, Pencil, Plus, Save, X } from 'lucide-react';
import { api } from '../api';
import { useLoad, useToast, PageHead, Field, Skeleton, ErrorNote, money } from '../ui';
import MapPicker from '../MapPicker';
import { hasCircle } from '../zones';

const EMPTY = { name: '', fee: '2000', is_active: true, center: null, radius_km: '' };

export default function DeliveryZones() {
  const [zones, reload, loadError] = useLoad('/delivery-zones/');
  const [form, setForm] = useState(EMPTY);
  const [editing, setEditing] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  const otherZones = useMemo(() => (zones || []).filter((zone) => zone.id !== editing), [zones, editing]);
  const set = (key) => (event) => setForm((value) => ({
    ...value,
    [key]: key === 'is_active' ? event.target.checked : event.target.value,
  }));

  useEffect(() => {
    if (!editing || !zones) return;
    const zone = zones.find((item) => item.id === editing);
    if (zone) setForm({
      name: zone.name, fee: String(zone.fee), is_active: zone.is_active,
      center: hasCircle(zone) ? { latitude: zone.center_latitude, longitude: zone.center_longitude } : null,
      radius_km: zone.radius_km == null ? '' : String(zone.radius_km),
    });
  }, [editing, zones]);

  const reset = () => { setEditing(null); setForm(EMPTY); setError(''); };
  const save = async (event) => {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      await api(editing ? `/delivery-zones/${editing}/` : '/delivery-zones/', {
        method: editing ? 'PATCH' : 'POST',
        body: {
          name: form.name.trim(), fee: Number(form.fee), is_active: form.is_active,
          center_latitude: form.center ? Number(form.center.latitude) : null,
          center_longitude: form.center ? Number(form.center.longitude) : null,
          radius_km: form.radius_km === '' ? null : Number(form.radius_km),
        },
      });
      toast(editing ? 'Zone mise à jour' : 'Zone ajoutée');
      reset();
      reload();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  const toggle = async (zone) => {
    setError('');
    try {
      await api(`/delivery-zones/${zone.id}/`, {
        method: 'PATCH',
        body: { is_active: !zone.is_active },
      });
      toast(zone.is_active ? 'Zone désactivée' : 'Zone activée');
      reload();
    } catch (e) {
      setError(e.message);
    }
  };

  return (
    <div className="page">
      <PageHead tag="Tarifs de livraison" title="Chaque zone," accent="son propre tarif">
        {!editing && <button className="btn primary" onClick={() => { setError(''); setEditing(0); setForm(EMPTY); }}>
          <Plus size={18} />Ajouter une zone
        </button>}
      </PageHead>
      <section className="panel">
        <div className="section-kicker">Calcul du paiement QR</div>
        <p className="muted">Saisissez les zones desservies et leur frais de livraison (minimum 2 000 FCFA). Le client paie par QR uniquement ce tarif ; le prix du colis n’est pas ajouté. Chaque commande conserve le tarif appliqué lors de sa création.</p>
      </section>
      <ErrorNote>{loadError || error}</ErrorNote>
      {editing !== null && (
        <form className="form panel" onSubmit={save}>
          <fieldset>
            <legend>{editing ? 'Modifier la zone' : 'Nouvelle zone'}</legend>
            <Field label="Nom de la zone"><input required maxLength={120} value={form.name} onChange={set('name')} placeholder="Ex. Dakar Plateau" /></Field>
            <Field label="Frais de livraison (FCFA)" hint="Le minimum accepté est 2 000 FCFA.">
              <input required type="number" min="2000" step="1" inputMode="numeric" value={form.fee} onChange={set('fee')} />
            </Field>
            <div className="zone-map-fields">
              <MapPicker
                label="Centre de la zone sur la carte (facultatif)"
                value={form.center}
                onChange={(center) => setForm((value) => ({ ...value, center, radius_km: value.radius_km || '2' }))}
                radiusKm={form.radius_km === '' ? null : Number(form.radius_km)}
                zones={otherZones}
                hint="Touchez le centre du quartier, puis réglez le rayon. Les autres zones sont en pointillés. Si le point de livraison d’un client tombe dans le cercle, la zone et son tarif s’appliquent automatiquement."
              />
              <Field label="Rayon de la zone (km)" hint="Entre 0,1 et 100 km. Si deux cercles se chevauchent, le plus petit l’emporte.">
                <input type="number" min="0.1" max="100" step="0.1" inputMode="decimal" value={form.radius_km}
                  required={Boolean(form.center)} disabled={!form.center} onChange={set('radius_km')} />
              </Field>
              {form.center && <button type="button" className="btn link" onClick={() => setForm((value) => ({ ...value, center: null, radius_km: '' }))}>Retirer la zone de la carte (choix manuel par le client)</button>}
            </div>
            {editing !== 0 && <label className="check"><input type="checkbox" checked={form.is_active} onChange={set('is_active')} />Zone disponible pour les nouvelles commandes</label>}
          </fieldset>
          <ErrorNote>{error}</ErrorNote>
          <div className="actions">
            <button type="button" className="btn ghost" onClick={reset}><X size={16} />Annuler</button>
            <button className="btn primary" disabled={busy}>{busy ? 'Enregistrement…' : <><Save size={16} />Enregistrer</>}</button>
          </div>
        </form>
      )}
      {!zones ? <Skeleton rows={3} /> : zones.length === 0 ? (
        <section className="empty"><MapPinned size={28} /><b>Aucune zone configurée</b><p>Ajoutez les zones et tarifs pour permettre aux clients et à l’administration de créer des commandes.</p></section>
      ) : (
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>Zone</th><th className="r">Tarif de livraison</th><th>Sur la carte</th><th>État</th><th className="r">Actions</th></tr></thead>
            <tbody>{zones.map((zone) => (
              <tr key={zone.id}>
                <td><b>{zone.name}</b></td>
                <td className="r amount">{money(zone.fee)}</td>
                <td>{hasCircle(zone) ? `Cercle de ${String(zone.radius_km).replace('.', ',')} km` : <span className="muted">Choix manuel</span>}</td>
                <td>{zone.is_active ? 'Active' : 'Inactive'}</td>
                <td className="r">
                  <button className="btn ghost small" onClick={() => { setError(''); setEditing(zone.id); }}><Pencil size={15} />Modifier</button>
                  <button className="btn ghost small" onClick={() => toggle(zone)}>{zone.is_active ? 'Désactiver' : 'Activer'}</button>
                </td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      )}
    </div>
  );
}
