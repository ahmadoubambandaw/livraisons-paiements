import { useEffect, useMemo, useState } from 'react';
import { MapPinned, Pencil, Plus, Save, X } from 'lucide-react';
import { api } from '../api';
import { useLoad, useToast, PageHead, Field, Skeleton, ErrorNote, money } from '../ui';
import MapPicker from '../MapPicker';
import { hasCircle, distanceKm } from '../zones';

const EMPTY = { name: '', fee: '2000', is_active: true, center: null, radius_km: '' };
const MIN_FEE = 500;

// Une zone B est une « sous-zone » d'une zone A si son centre tombe dans le cercle de A
// avec un rayon plus petit : d'après la règle du serveur, B l'emporterait sur A pour ce point.
const smallerInside = (child, parent) => hasCircle(child) && hasCircle(parent) && child.id !== parent.id
  && Number(child.radius_km) < Number(parent.radius_km)
  && distanceKm(Number(parent.center_latitude), Number(parent.center_longitude),
    Number(child.center_latitude), Number(child.center_longitude)) <= Number(parent.radius_km);

export default function DeliveryZones() {
  const [zones, reload, loadError] = useLoad('/delivery-zones/');
  const [form, setForm] = useState(EMPTY);
  const [editing, setEditing] = useState(null);
  const [subzoneOf, setSubzoneOf] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  const otherZones = useMemo(() => (zones || []).filter((zone) => zone.id !== editing), [zones, editing]);
  const currentZone = editing ? (zones || []).find((z) => z.id === editing) : null;
  const childrenOf = (parent) => (zones || []).filter((z) => smallerInside(z, parent));
  const parentOf = (zone) => (zones || []).filter((z) => smallerInside(zone, z)).sort((a, b) => a.radius_km - b.radius_km)[0] || null;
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

  const reset = () => { setEditing(null); setForm(EMPTY); setError(''); setSubzoneOf(null); };
  const cancelEdit = () => {
    if (subzoneOf) { setSubzoneOf(null); setEditing(subzoneOf.id); setError(''); }
    else reset();
  };
  const startSubzone = (parent) => {
    setError('');
    setSubzoneOf(parent);
    setForm({
      name: parent.name + ' — ',
      fee: String(parent.fee),
      is_active: true,
      center: { latitude: parent.center_latitude, longitude: parent.center_longitude },
      radius_km: String(Math.max(0.1, Math.round((parent.radius_km / 2) * 10) / 10)),
    });
    setEditing(0);
  };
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
      if (subzoneOf) { const parentId = subzoneOf.id; setSubzoneOf(null); setEditing(parentId); }
      else reset();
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
        {!editing && <button className="btn primary" onClick={() => { setError(''); setSubzoneOf(null); setEditing(0); setForm(EMPTY); }}>
          <Plus size={18} />Ajouter une zone
        </button>}
      </PageHead>
      <section className="panel">
        <div className="section-kicker">Calcul du paiement QR</div>
        <p className="muted">Saisissez les zones desservies et leur frais de livraison (minimum {money(MIN_FEE)}). Le client paie par QR uniquement ce tarif ; le prix du colis n’est pas ajouté. Chaque commande conserve le tarif appliqué lors de sa création.</p>
      </section>
      <ErrorNote>{loadError || error}</ErrorNote>
      {editing !== null && (
        <form className="form panel" onSubmit={save}>
          <fieldset>
            <legend>{editing ? 'Modifier la zone' : subzoneOf ? `Nouvelle sous-zone dans « ${subzoneOf.name} »` : 'Nouvelle zone'}</legend>
            {subzoneOf && <p className="muted">Cette sous-zone aura son propre tarif, propre à ce quartier précis. Le tarif de « {subzoneOf.name} » ne change pas.</p>}
            <Field label="Nom de la zone"><input required maxLength={120} value={form.name} onChange={set('name')} placeholder="Ex. Dakar Plateau" /></Field>
            <Field label="Frais de livraison (FCFA)" hint={`Le minimum accepté est ${money(MIN_FEE)}.`}>
              <input required type="number" min={MIN_FEE} step="1" inputMode="numeric" value={form.fee} onChange={set('fee')} />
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
          {editing !== 0 && currentZone && hasCircle(currentZone) && (
            <fieldset className="zone-subzones">
              <legend>Sous-zones à l'intérieur de « {currentZone.name} »</legend>
              <p className="muted">Un quartier précis de cette zone peut avoir un tarif différent : ajoutez-le ici, le tarif de « {currentZone.name} » ci-dessus reste inchangé pour le reste du secteur.</p>
              {childrenOf(currentZone).length === 0 ? (
                <p className="muted">Aucune sous-zone pour l'instant.</p>
              ) : (
                <ul className="zone-subzone-list">
                  {childrenOf(currentZone).map((child) => (
                    <li key={child.id}>
                      <span><b>{child.name}</b> — {money(child.fee)}</span>
                      <button type="button" className="btn ghost small" onClick={() => { setSubzoneOf(null); setEditing(child.id); }}><Pencil size={14} />Modifier</button>
                    </li>
                  ))}
                </ul>
              )}
              <button type="button" className="btn ghost small" onClick={() => startSubzone(currentZone)}><Plus size={14} />Ajouter une sous-zone ici</button>
            </fieldset>
          )}
          <ErrorNote>{error}</ErrorNote>
          <div className="actions">
            <button type="button" className="btn ghost" onClick={cancelEdit}><X size={16} />Annuler</button>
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
            <tbody>{(() => {
              const renderRows = (list, depth = 0) => list.flatMap((zone) => [
                <tr key={zone.id}>
                  <td style={depth ? { paddingLeft: 14 + depth * 18 } : undefined}>{depth > 0 && <span className="muted">↳ </span>}<b>{zone.name}</b></td>
                  <td className="r amount">{money(zone.fee)}</td>
                  <td>{hasCircle(zone) ? `Cercle de ${String(zone.radius_km).replace('.', ',')} km` : <span className="muted">Choix manuel</span>}</td>
                  <td>{zone.is_active ? 'Active' : 'Inactive'}</td>
                  <td className="r">
                    <button className="btn ghost small" onClick={() => { setError(''); setSubzoneOf(null); setEditing(zone.id); }}><Pencil size={15} />Modifier</button>
                    <button className="btn ghost small" onClick={() => toggle(zone)}>{zone.is_active ? 'Désactiver' : 'Activer'}</button>
                  </td>
                </tr>,
                ...renderRows(childrenOf(zone), depth + 1),
              ]);
              return renderRows(zones.filter((zone) => !parentOf(zone)));
            })()}</tbody>
          </table>
        </div>
      )}
    </div>
  );
}
