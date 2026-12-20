import { lazy, Suspense, useMemo, useState } from 'react';
import { ArrowLeft, ArrowRight, Bell, Bike, BriefcaseBusiness, Camera, ChevronRight, CreditCard, Eye, EyeOff, Headset, History, LockKeyhole, Mail, MapPin, Menu, Navigation, Package, Phone, Search, ShieldCheck, Sparkles, Tag, UserRound, Wallet, X } from 'lucide-react';
import { api, setToken, clearToken, DEMO } from '../api';
import { ErrorNote, Field, useLoad } from '../ui';

const DakarMiniMap = lazy(() => import('../DakarMiniMap'));

const fcfa = (n) => Number(n).toLocaleString('fr-FR').replace(/\u202f|\u00a0/g, ' ') + ' F';
const normalize = (s) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();

// Coordonnées approximatives de quartiers de Dakar, pour placer les zones de livraison réelles sur la mini-carte.
const ZONE_COORDS = {
  plateau: [14.6708, -17.4316],
  medina: [14.6833, -17.4500],
  fann: [14.6870, -17.4700],
  'point e': [14.6940, -17.4650],
  mermoz: [14.7080, -17.4800],
  'sacre coeur': [14.7150, -17.4700],
  liberte: [14.7040, -17.4560],
  ouakam: [14.7230, -17.4890],
  ngor: [14.7558, -17.5133],
  almadies: [14.7461, -17.5125],
  yoff: [14.7500, -17.4800],
  'grand yoff': [14.7270, -17.4530],
  'parcelles assainies': [14.7550, -17.4330],
  pikine: [14.7547, -17.3900],
  guediawaye: [14.7770, -17.3980],
  'keur massar': [14.7830, -17.3190],
  rufisque: [14.7167, -17.2667],
};
const findZoneCoords = (name) => {
  const n = normalize(name || '');
  const key = Object.keys(ZONE_COORDS).find((k) => n.includes(k) || k.includes(n));
  return key ? ZONE_COORDS[key] : null;
};

const PHONE_GROUPS = [
  { label: 'Suivi', rows: [['Alertes de livraison', Bell], ['Localisation', MapPin]] },
  { label: 'Paiement', rows: [['Wave, Orange Money, Espèces', CreditCard]] },
  { label: 'Compte', rows: [['Historique des commandes', History], ['Adresses enregistrées', MapPin]] },
];

const FAQ = [
  ['Combien coûte une livraison à Dakar ?', 'Le prix dépend du quartier de livraison. Il s’affiche avant que vous validiez la commande, sans surprise.'],
  ['Comment payer ma livraison ?', 'En ligne par Wave ou Orange Money, ou en espèces à la livraison : vous choisissez au moment de commander.'],
  ['Comment suivre mon colis ?', 'Après la commande, vous recevez un lien de suivi : il montre chaque étape et la position du livreur en direct.'],
  ['Qui récupère mon colis ?', 'Le livreur disponible le plus proche du point d’enlèvement reçoit la course, pour aller vite.'],
  ['Puis-je annuler une commande ?', 'Oui, depuis la page de suivi, tant que le livreur n’a pas encore récupéré le colis.'],
];

export default function Login({ onDone, onTrack, onRegister, onAssistant, onOrder }) {
  const [f, setF] = useState({ username: '', password: '' });
  const [role, setRole] = useState('admin');
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [professionalOpen, setProfessionalOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [zones] = useLoad('/delivery-zones/');
  const [company] = useLoad('/public/company/');
  const activeZones = (zones || []).filter((z) => z.is_active).sort((a, b) => a.fee - b.fee || a.name.localeCompare(b.name, 'fr'));
  const cheapest = activeZones[0]?.fee;
  const [heroZone, setHeroZone] = useState(null);
  const heroPoints = useMemo(() => activeZones
    .map((z) => ({ coords: findZoneCoords(z.name), label: z.name, data: z }))
    .filter((p) => p.coords)
    .slice(0, 6), [zones]); // eslint-disable-line react-hooks/exhaustive-deps

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true); setErr('');
    try {
      const r = await api('/auth/login/', { method: 'POST', body: f });
      setToken(r.token);
      const me = await api('/me/');
      if (me.role !== role) {
        clearToken();
        setErr(role === 'admin'
          ? 'Ce compte est un compte livreur. Choisissez « Livreur » pour continuer.'
          : 'Ce compte est un compte administrateur. Choisissez « Administration » pour continuer.');
        return;
      }
      onDone();
    } catch (x) {
      clearToken();
      const msg = x?.message || '';
      setErr(/attente de validation|injoignable|redémarre/.test(msg) ? msg
        : "Identifiant ou mot de passe incorrect. Vérifiez la saisie, ou demandez à l'administrateur de réinitialiser votre accès.");
    }
    finally { setBusy(false); }
  };

  if (professionalOpen) {
    return (
      <main className="client-app client-professional">
        <header className="client-app-header">
          <button className="client-icon-button" type="button" onClick={() => { setProfessionalOpen(false); setErr(''); }} aria-label="Retour à l’accueil"><ArrowLeft size={21} /></button>
          <a className="client-brand" href="#client-home"><img src="/noo-faar-logo.jpeg" alt="" /><span><b>Nio Far</b><small>Logistic</small></span></a>
          <span className="client-header-spacer" />
        </header>
        <section className="client-professional-content">
          <div className="client-professional-intro"><span className="client-eyebrow">ESPACE PROFESSIONNEL</span><h1>Connectez-vous à votre espace.</h1><p>Accédez à la gestion des livraisons, des livreurs et des paiements.</p></div>
          <form className="login-form client-login-form" onSubmit={submit}>
            <div className="login-form-head"><span className="login-form-icon"><LockKeyhole size={19} /></span><span className="login-eyebrow">ACCÈS SÉCURISÉ</span><h2>Connexion</h2><p className="muted">Choisissez votre espace puis connectez-vous.</p></div>
            <div className="login-role-switch" role="group" aria-label="Choisir un espace de connexion">
              <button type="button" className={role === 'admin' ? 'active' : ''} aria-pressed={role === 'admin'} onClick={() => { setRole('admin'); setErr(''); }}><BriefcaseBusiness size={17} /><span>Administration</span></button>
              <button type="button" className={role === 'driver' ? 'active' : ''} aria-pressed={role === 'driver'} onClick={() => { setRole('driver'); setErr(''); }}><Bike size={18} /><span>Livreur</span></button>
            </div>
            {DEMO && (
              <div className="demo-box">
                <b>Démo : choisissez un compte</b>
                <div className="demo-accounts">
                  {[['admin', 'admin123', 'Administratrice', 'admin'], ['moussa', 'livreur123', 'Livreur · Moussa', 'driver'], ['fatou', 'livreur123', 'Livreuse · Fatou', 'driver']].map(([u, p, l, r]) => (
                    <button type="button" key={u} className="btn ghost small" onClick={() => { setF({ username: u, password: p }); setRole(r); }}>{l}</button>
                  ))}
                </div>
                <small>Données fictives, remises à zéro à chaque rechargement.</small>
              </div>
            )}
            <Field label="Identifiant"><input autoComplete="username" autoCapitalize="none" required value={f.username} onChange={(e) => setF({ ...f, username: e.target.value })} /></Field>
            <Field label="Mot de passe">
              <div className="with-btn">
                <input type={show ? 'text' : 'password'} autoComplete="current-password" required value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} />
                <button type="button" className="icon" onClick={() => setShow(!show)} aria-label={show ? 'Masquer le mot de passe' : 'Afficher le mot de passe'}>{show ? <EyeOff size={18} /> : <Eye size={18} />}</button>
              </div>
            </Field>
            <ErrorNote>{err}</ErrorNote>
            <button className="btn primary big login-submit" disabled={busy}>{busy ? 'Connexion…' : <>Se connecter <ArrowRight size={18} /></>}</button>
            <div className="login-security"><ShieldCheck size={15} /><span>Connexion protégée · Réservée aux membres autorisés</span></div>
            <div className="login-extra-links"><button type="button" onClick={onRegister}>Créer un compte professionnel</button><button type="button" onClick={onAssistant}><Sparkles size={13} />Assistant IA</button></div>
          </form>
        </section>
      </main>
    );
  }

  return (
    <main className="client-app" id="client-home">
      <header className="client-app-header">
        <button className="client-icon-button" type="button" aria-label={menuOpen ? 'Fermer le menu' : 'Ouvrir le menu'} aria-expanded={menuOpen} onClick={() => setMenuOpen(!menuOpen)}>{menuOpen ? <X size={21} /> : <Menu size={21} />}</button>
        <a className="client-brand" href="#client-home" aria-label="Nio Far Logistic, accueil"><img src="/noo-faar-logo.jpeg" alt="" /><span><b>Nio Far</b><small>Logistic</small></span></a>
        <button className="client-icon-button" type="button" aria-label="Ouvrir l’espace professionnel" onClick={() => setProfessionalOpen(true)}><UserRound size={20} /></button>
        {menuOpen && <nav className="client-menu" aria-label="Menu client">
          <button type="button" onClick={() => { setMenuOpen(false); onOrder(); }}><Package size={18} />Commander une livraison</button>
          <button type="button" onClick={() => { setMenuOpen(false); onTrack(); }}><Search size={18} />Suivre un colis</button>
          <button type="button" onClick={() => { setMenuOpen(false); onAssistant(); }}><Headset size={18} />Aide et assistance</button>
          <button type="button" onClick={() => { setMenuOpen(false); setProfessionalOpen(true); }}><BriefcaseBusiness size={18} />Espace professionnel</button>
        </nav>}
      </header>

      <section className="client-home-content">
        <div className="client-hero">
          <div className="client-home-heading">
            <span className="client-eyebrow">NIO FAR · LIVRAISON À DAKAR</span>
            <h1>Livraison de colis à Dakar.<br /><span className="accent">Suivie en direct.</span></h1>
            <p>Envoyez un colis en quelques étapes{cheapest != null ? <> dès <b>{fcfa(cheapest)}</b></> : null}, payez par Wave, Orange Money ou à la livraison, et suivez son trajet en direct jusqu’à sa destination.</p>
            <div className="client-badges" aria-hidden="true">
              <span className="client-badge"><Navigation size={13} />Suivi GPS en direct</span>
              <span className="client-badge"><ShieldCheck size={13} />Livreurs vérifiés</span>
              <span className="client-badge"><Wallet size={13} />Wave · Orange Money · Espèces</span>
            </div>
            <div className="client-hero-actions">
              <button type="button" className="btn primary" onClick={onOrder}>Envoyer un colis <ArrowRight size={18} /></button>
              <button type="button" className="btn ghost" onClick={onTrack}>Suivre un colis</button>
            </div>
          </div>

          <div className="client-hero-map">
            <div className="client-hero-map-head"><span className="client-hero-map-live"><i />DISPATCH · DAKAR</span></div>
            {heroPoints.length > 1 ? (
              <Suspense fallback={<div className="client-hero-map-canvas client-map-fallback" />}>
                <DakarMiniMap
                  className="client-hero-map-canvas"
                  points={heroPoints.map((p) => ({ ...p, selected: p.data === heroZone }))}
                  onSelect={setHeroZone}
                />
              </Suspense>
            ) : (
              <div className="client-hero-map-canvas client-map-fallback" />
            )}
            {heroZone ? (
              <div className="client-hero-map-panel">
                <div className="client-hero-map-panel-head"><MapPin size={14} />{heroZone.name}</div>
                <div className="client-hero-map-panel-row"><Tag size={13} />Tarif : <b>{fcfa(heroZone.fee)}</b></div>
                <div className="client-hero-map-panel-row"><Navigation size={13} />Suivi GPS en direct jusqu’à la remise</div>
                <button type="button" className="btn primary small" onClick={onOrder}>Commander vers {heroZone.name} <ArrowRight size={14} /></button>
              </div>
            ) : (
              <p className="client-hero-map-hint">Cliquez sur un repère pour voir le tarif de la zone</p>
            )}
          </div>
        </div>

        <button className="client-location" type="button" onClick={onOrder}>
          <span className="client-location-icon"><MapPin size={19} /></span>
          <span><small>VOTRE ZONE</small><b>Dakar, Sénégal</b></span>
          <ArrowRight size={17} />
        </button>

        <div className="client-stats-row" role="list" aria-label="Pourquoi choisir Nio Far">
          <div className="client-stat" role="listitem"><Tag size={16} /><div><b>{cheapest != null ? fcfa(cheapest) : 'Tarif clair'}</b><span>Prix affiché avant validation, selon votre quartier</span></div></div>
          <div className="client-stat" role="listitem"><Navigation size={16} /><div><b>Suivi en direct</b><span>Chaque étape, position du livreur en temps réel</span></div></div>
          <div className="client-stat" role="listitem"><Camera size={16} /><div><b>Photo & code</b><span>Preuve de remise sécurisée à destination</span></div></div>
          <div className="client-stat" role="listitem"><Wallet size={16} /><div><b>3 moyens de paiement</b><span>Wave, Orange Money ou espèces à la livraison</span></div></div>
        </div>

        <div className="client-services" aria-label="Services">
          <button type="button" className="client-service-card client-service-primary" onClick={onOrder}>
            <span className="client-service-icon"><Package size={24} /></span>
            <b>Envoyer un colis</b><small>Planifier une livraison</small><ArrowRight className="client-service-arrow" size={18} />
          </button>
          <button type="button" className="client-service-card" onClick={onTrack}>
            <span className="client-service-icon"><Search size={23} /></span>
            <b>Suivre un colis</b><small>Voir les étapes en direct</small><ArrowRight className="client-service-arrow" size={18} />
          </button>
          <button type="button" className="client-service-card" onClick={onAssistant}>
            <span className="client-service-icon"><Headset size={23} /></span>
            <b>Besoin d’aide&nbsp;?</b><small>Parler à l’assistant</small><ArrowRight className="client-service-arrow" size={18} />
          </button>
          <button type="button" className="client-service-card" onClick={() => setProfessionalOpen(true)}>
            <span className="client-service-icon"><BriefcaseBusiness size={22} /></span>
            <b>Espace professionnel</b><small>Gérer votre activité</small><ArrowRight className="client-service-arrow" size={18} />
          </button>
        </div>

        <section className="client-seo-block client-how" aria-labelledby="how-title">
          <div className="client-how-list">
            <h2 id="how-title">Comment ça marche</h2>
            <ol className="client-steps-v2">
              <li><span>01</span><div><b>Vous commandez en ligne</b><p>Point d’enlèvement, adresse de livraison et quartier : le prix s’affiche tout de suite.</p></div></li>
              <li><span>02</span><div><b>Un livreur proche prend la course</b><p>Le livreur disponible le plus proche récupère votre colis.</p></div></li>
              <li><span>03</span><div><b>Vous suivez en direct</b><p>Chaque étape et la position du livreur, jusqu’à la remise du colis, avec un reçu.</p></div></li>
            </ol>
            <button type="button" className="client-text-link" onClick={onOrder}>Préparer ma livraison <ArrowRight size={16} /></button>
          </div>
          <div className="client-how-preview" aria-hidden="true">
            <div className="client-phone-mockup">
              <div className="client-phone-notch" />
              <div className="client-phone-screen client-phone-settings">
                <span className="client-phone-settings-title">Préférences</span>
                {PHONE_GROUPS.map((g) => (
                  <div className="client-phone-group" key={g.label}>
                    <span className="client-phone-group-label">{g.label}</span>
                    <div className="client-phone-group-card">
                      {g.rows.map(([text, Icon]) => (
                        <div className="client-phone-row" key={text}>
                          <span className="client-phone-row-icon"><Icon size={12} /></span>
                          <span>{text}</span>
                          <ChevronRight size={13} />
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </section>

        {activeZones.length > 0 && (
          <section className="client-seo-block" aria-labelledby="zones-title">
            <h2 id="zones-title">Zones desservies et tarifs</h2>
            <div className="client-zone-grid">
              {activeZones.map((z, i) => <div className={'client-zone-card' + (i === 0 ? ' cheapest' : '')} key={z.id}><span>{z.name}</span><b>{fcfa(z.fee)}</b></div>)}
            </div>
            <button type="button" className="client-text-link" onClick={onOrder}>Commander une livraison <ArrowRight size={16} /></button>
          </section>
        )}

        <section className="client-seo-block" aria-labelledby="faq-title">
          <h2 id="faq-title">Questions fréquentes</h2>
          <div className="client-faq">
            {FAQ.map(([q, a]) => <details key={q}><summary>{q}</summary><p>{a}</p></details>)}
          </div>
          <a className="client-text-link client-faq-more" href="/faq/">Toutes les questions fréquentes <ArrowRight size={16} /></a>
        </section>

        {company && (company.phone || company.email || company.address) && (
          <section className="client-contact-strip" aria-label="Nous contacter">
            {company.phone && <a href={'tel:' + company.phone}><Phone size={16} /><div><small>TÉLÉPHONE</small><b>{company.phone}</b></div></a>}
            {company.email && <a href={'mailto:' + company.email}><Mail size={16} /><div><small>E-MAIL</small><b>{company.email}</b></div></a>}
            {company.address && <span><MapPin size={16} /><div><small>LOCALISATION</small><b>{company.address}</b></div></span>}
          </section>
        )}
      </section>

      <nav className="client-bottom-nav" aria-label="Navigation client">
        <a className="active" href="#client-home" aria-current="page"><Package size={19} /><span>Accueil</span></a>
        <button type="button" onClick={onTrack}><Search size={19} /><span>Suivi</span></button>
        <button type="button" onClick={() => setProfessionalOpen(true)}><UserRound size={19} /><span>Compte pro</span></button>
      </nav>
      <footer className="client-footer">
        <nav className="client-footer-links" aria-label="Pages d'information">
          <a href="/faq/">Questions fréquentes</a><a href="/devenir-livreur/">Devenir livreur</a><a href="/a-propos/">À propos et contact</a>
          <a href="/conditions/">Conditions générales</a><a href="/confidentialite/">Confidentialité</a><a href="/mentions-legales/">Mentions légales</a>
        </nav>
        <div className="client-footer-bottom"><span>© {new Date().getFullYear()} Nio Far Logistic</span><button type="button" onClick={onRegister}>Rejoindre notre équipe de livraison <ArrowRight size={14} /></button></div>
      </footer>
    </main>
  );
}
