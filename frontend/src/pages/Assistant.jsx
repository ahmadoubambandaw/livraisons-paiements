import { useState } from 'react';
import { ArrowLeft, Bot, CheckCircle2, Send, Sparkles } from 'lucide-react';
import { api } from '../api';

const ACTION_LABELS = {
  create_order: 'Créer une commande',
  change_delivery_status: 'Modifier le statut de livraison',
  match_payment: 'Rapprocher un paiement',
  draft_customer_reply: 'Préparer une réponse client',
};

export default function Assistant({ isPublic = false, onBack }) {
  const [message, setMessage] = useState('');
  const [consent, setConsentState] = useState(() => { try { return localStorage.getItem('assistant-consent') === '1'; } catch { return false; } });
  const setConsent = (value) => { setConsentState(value); try { localStorage.setItem('assistant-consent', value ? '1' : '0'); } catch { /* rien */ } };
  const [credentials, setCredentials] = useState({ order_id: '', phone: '' });
  const [messages, setMessages] = useState([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const submit = async (event) => {
    event.preventDefault();
    const text = message.trim();
    if (!text) return;
    if (!consent) { setError('Cochez d’abord la case d’accord ci-dessous pour envoyer votre message à l’assistant.'); return; }
    setBusy(true);
    setError('');
    setMessages((items) => [...items, { role: 'user', text }]);
    setMessage('');
    try {
      const body = { message: text, consent };
      if (isPublic && credentials.order_id && credentials.phone.trim()) {
        body.order_id = Number(credentials.order_id);
        body.phone = credentials.phone.trim();
      }
      const result = await api('/assistant/chat/', { method: 'POST', body });
      setMessages((items) => [...items, {
        role: 'assistant',
        text: result.reply,
        fallback: Boolean(result.fallback),
        action: result.action,
        actionJson: result.action?.type !== 'none' ? JSON.stringify(result.action.data, null, 2) : '',
      }]);
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  const confirmAction = async (action, index) => {
    if (!window.confirm(`Confirmer cette action : ${ACTION_LABELS[action.type]} ?\n\n${JSON.stringify(action.data, null, 2)}`)) return;
    setBusy(true);
    setError('');
    try {
      const result = await api('/assistant/execute/', { method: 'POST', body: { action: action.type, data: action.data } });
      setMessages((items) => items.map((item, i) => i === index ? { ...item, action: null, confirmed: result.detail } : item));
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  const copyDraft = async (text) => {
    try {
      await navigator.clipboard.writeText(text);
      setError('');
    } catch {
      setError('Impossible de copier le message. Sélectionnez-le puis copiez-le manuellement.');
    }
  };

  return (
    <main className={isPublic ? 'assistant-page public' : 'assistant-page'}>
      <header className="assistant-header">
        <div className="assistant-brand"><span><Sparkles size={20} /></span><div><b>Assistant Nio Far</b><small>{isPublic ? 'Aide et suivi client' : 'Assistant de gestion'}</small></div></div>
        {isPublic && <button className="assistant-back" onClick={onBack}><ArrowLeft size={16} />Retour</button>}
      </header>
      <section className="assistant-layout">
        <div className="assistant-intro">
          <span className="assistant-kicker">NIO FAR LOGISTIC · SÉNÉGAL</span>
          <h1>{isPublic ? <>Une question sur<br /><span>votre livraison ?</span></> : <>Votre équipe,<br /><span>mieux coordonnée.</span></>}</h1>
          <p>{isPublic
            ? "Posez une question sur nos livraisons ou demandez de l’aide pour suivre votre colis."
            : "Analyse les livraisons, aide à préparer des commandes, suit leur affectation automatique et signale les paiements à vérifier."}</p>
          <div className="assistant-privacy"><CheckCircle2 size={17} /><span>Le chat n’est pas enregistré. Chaque action de gestion doit être confirmée.</span></div>
        </div>
        <section className="assistant-chat">
          <div className="assistant-chat-title"><span><Bot size={19} /></span><div><b>Comment puis-je aider ?</b><small>Les réponses IA peuvent nécessiter une vérification.</small></div></div>
          {isPublic && (
            <fieldset className="assistant-track">
              <legend>Suivi vérifié (facultatif)</legend>
              <div>
                <input type="number" min="1" inputMode="numeric" placeholder="N° de commande" aria-label="Numéro de commande" value={credentials.order_id} onChange={(e) => setCredentials({ ...credentials, order_id: e.target.value })} />
                <input type="tel" inputMode="tel" autoComplete="tel" placeholder="Téléphone de la commande" aria-label="Téléphone utilisé à la commande" value={credentials.phone} onChange={(e) => setCredentials({ ...credentials, phone: e.target.value })} />
              </div>
              <small>Ces informations servent uniquement à vérifier le suivi. Elles ne sont pas envoyées à Gemini.</small>
            </fieldset>
          )}
          <div className="assistant-messages" aria-live="polite">
            {!messages.length && <p className="assistant-welcome">{isPublic ? 'Ex. « Comment suivre mon colis ? »' : 'Ex. « Quels paiements sont à vérifier ? » ou « Quelles commandes attendent un livreur ? »'}</p>}
            {messages.map((item, index) => (
              <article key={`${index}-${item.role}`} className={`assistant-message ${item.role}`}>
                <p>{item.text}</p>
                {item.fallback && <small className="assistant-fallback">Réponse automatique : l’assistant IA est très demandé en ce moment.</small>}
                {item.action?.type !== 'none' && item.action && (
                  <div className="assistant-proposal">
                    <b>{ACTION_LABELS[item.action.type] || 'Action proposée'}</b>
                    {item.action.type === 'draft_customer_reply'
                      ? <><pre>{item.action.data.message || ''}</pre><button className="btn ghost small" onClick={() => copyDraft(item.action.data.message || '')}>Copier le brouillon</button></>
                      : !isPublic && <><textarea className="assistant-action-edit" rows="5" aria-label="Modifier les données de l’action proposée" value={item.actionJson} onChange={(e) => setMessages((items) => items.map((entry, i) => i === index ? { ...entry, actionJson: e.target.value } : entry))} />
                        <button className="btn primary small" disabled={busy} onClick={() => {
                          try {
                            const data = JSON.parse(item.actionJson);
                            if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error();
                            confirmAction({ ...item.action, data }, index);
                          } catch {
                            setError('Les données de l’action doivent être un objet JSON valide.');
                          }
                        }}>Confirmer et appliquer</button></>}
                  </div>
                )}
                {item.confirmed && <small className="assistant-confirmed"><CheckCircle2 size={14} />{item.confirmed}</small>}
              </article>
            ))}
            {busy && <article className="assistant-message assistant typing"><p>L’assistant écrit<span className="dots"><i>.</i><i>.</i><i>.</i></span></p></article>}
          </div>
          {error && <p className="assistant-error" role="alert">{error}</p>}
          <form className="assistant-form" onSubmit={submit}>
            <label className={'assistant-consent' + (!consent && error ? ' missing' : '')}><input type="checkbox" checked={consent} onChange={(e) => { setConsent(e.target.checked); if (e.target.checked) setError(''); }} />
              <span>J’accepte l’envoi de mon message à Google Gemini pour générer la réponse. N’incluez pas de coordonnées personnelles dans le texte.</span>
            </label>
            <div className="assistant-compose">
              <textarea rows="3" maxLength="1200" required value={message} onChange={(e) => setMessage(e.target.value)} placeholder="Écrivez votre question…" aria-label="Votre message" />
              <button className="btn primary" disabled={busy || !message.trim()} aria-label="Envoyer le message">{busy ? 'Envoi…' : <><Send size={17} />Envoyer</>}</button>
            </div>
          </form>
        </section>
      </section>
    </main>
  );
}
