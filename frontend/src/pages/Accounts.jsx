import { useEffect, useState } from 'react';
import { Plus, QrCode, Upload } from 'lucide-react';
import { api } from '../api';
import { useLoad, useToast, Provider, Badge, Drawer, Field, Empty, Skeleton, ErrorNote } from '../ui';

function AccountForm({ account, open, onClose, done }) {
  const [f, setF] = useState({});
  const [file, setFile] = useState(null);
  const [preview, setPreview] = useState('');
  const [err, setErr] = useState('');
  const toast = useToast();
  useEffect(() => {
    if (open) { setF(account ? { provider: account.provider, label: account.label, merchant_reference: account.merchant_reference } : { provider: 'wave', label: '', merchant_reference: '' }); setFile(null); setPreview(account?.qr_image || ''); setErr(''); }
  }, [open, account?.id]);
  const pick = (e) => { const x = e.target.files[0]; setFile(x); if (x) setPreview(URL.createObjectURL(x)); };
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const submit = async (e) => {
    e.preventDefault();
    const fd = new FormData();
    Object.entries(f).forEach(([k, v]) => fd.append(k, v ?? ''));
    if (file) fd.append('qr_image', file);
    try {
      await api(account ? `/merchant-accounts/${account.id}/` : '/merchant-accounts/', { method: account ? 'PATCH' : 'POST', body: fd });
      toast(account ? 'Compte mis à jour' : 'Compte marchand ajouté'); done(); onClose();
    } catch (x) { setErr(x.message); }
  };
  return (
    <Drawer open={open} onClose={onClose} title={account ? 'Modifier le compte' : 'Nouveau compte marchand'}
      footer={<><button className="btn ghost" onClick={onClose}>Annuler</button><button className="btn primary" form="acc">Enregistrer</button></>}>
      <form id="acc" className="form" onSubmit={submit}>
        <Field label="Prestataire">
          <div className="seg">{[['wave', 'Wave'], ['orange_money', 'Orange Money']].map(([v, l]) => (
            <label key={v} className={f.provider === v ? 'on' : ''}><input type="radio" name="p" value={v} checked={f.provider === v} onChange={set('provider')} />{l}</label>))}</div>
        </Field>
        <Field label="Nom du compte" hint="Ce que verra le livreur, par ex. « Boutique Sacré-Cœur »."><input required value={f.label || ''} onChange={set('label')} /></Field>
        <Field label="Référence marchand"><input value={f.merchant_reference || ''} onChange={set('merchant_reference')} /></Field>
        <Field label="QR code fixe" hint="Photo ou capture nette du QR fourni par le prestataire. C'est ce QR que le client scanne.">
          <label className="upload">
            {preview ? <img src={preview} alt="Aperçu du QR" /> : <><Upload size={22} /><span>Choisir une image</span></>}
            <input type="file" accept="image/*" onChange={pick} />
          </label>
        </Field>
        <ErrorNote>{err}</ErrorNote>
      </form>
    </Drawer>
  );
}

export default function Accounts() {
  const [accounts, reload, err] = useLoad('/merchant-accounts/');
  const [editing, setEditing] = useState(undefined);
  const toast = useToast();
  const toggle = async (a) => { await api(`/merchant-accounts/${a.id}/`, { method: 'PATCH', body: { is_active: !a.is_active } }); toast(a.is_active ? 'Compte masqué aux livreurs' : 'Compte visible par les livreurs'); reload(); };
  return (
    <div className="page">
      <div className="page-head">
        <div><h1>Comptes marchands</h1><p className="muted">Les QR codes que les livreurs présentent aux clients.</p></div>
        <button className="btn primary" onClick={() => setEditing(null)}><Plus size={18} />Nouveau compte</button>
      </div>
      <ErrorNote>{err}</ErrorNote>
      {!accounts ? <Skeleton /> : accounts.length === 0 ? <Empty icon={QrCode} title="Aucun compte marchand" text="Ajoutez votre compte Wave ou Orange Money avec son QR code pour que les clients puissent payer." action={<button className="btn primary" onClick={() => setEditing(null)}>Nouveau compte</button>} /> : (
        <div className="accounts">
          {accounts.map((a) => (
            <article key={a.id} className={'account p-' + a.provider + (a.is_active ? '' : ' off')}>
              <div className="account-qr">{a.qr_image ? <img src={a.qr_image} alt={'QR ' + a.label} /> : <button className="qr-missing" onClick={() => setEditing(a)}><QrCode size={32} strokeWidth={1.4} />Ajouter le QR code</button>}</div>
              <div className="account-info">
                <Provider p={a.provider} />
                <b>{a.label}</b>
                {a.merchant_reference && <small className="muted">{a.merchant_reference}</small>}
                {!a.is_active && <Badge s="failed">Masqué aux livreurs</Badge>}
                <div className="row">
                  <button className="btn ghost small" onClick={() => setEditing(a)}>Modifier</button>
                  <button className="btn ghost small" onClick={() => toggle(a)}>{a.is_active ? 'Masquer' : 'Afficher'}</button>
                </div>
              </div>
            </article>
          ))}
        </div>
      )}
      <AccountForm open={editing !== undefined} account={editing} onClose={() => setEditing(undefined)} done={reload} />
    </div>
  );
}
