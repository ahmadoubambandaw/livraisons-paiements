import { Star } from 'lucide-react';

/* Affichage d'une note (lecture seule) : ★ 4,6 (12 avis) */
export function StarsView({ value, count, size = 14 }) {
  if (value == null) return <span className="stars-view muted">Pas encore noté</span>;
  return (
    <span className="stars-view" aria-label={`Note ${value} sur 5${count != null ? `, ${count} avis` : ''}`}>
      <Star size={size} className="star on" />{String(value).replace('.', ',')}{count != null && <small> ({count} avis)</small>}
    </span>
  );
}

/* Sélecteur 1 à 5 étoiles */
export function StarsInput({ value, onChange }) {
  const words = ['', 'Très mauvais', 'Mauvais', 'Correct', 'Bien', 'Excellent'];
  return (
    <div className="stars-input" role="radiogroup" aria-label="Note de 1 à 5 étoiles">
      {[1, 2, 3, 4, 5].map((n) => (
        <button key={n} type="button" role="radio" aria-checked={value === n} aria-label={`${n} étoile${n > 1 ? 's' : ''} — ${words[n]}`}
          className={n <= value ? 'on' : ''} onClick={() => onChange(n)}><Star size={34} /></button>
      ))}
      <span className="stars-word">{words[value] || 'Touchez une étoile'}</span>
    </div>
  );
}
