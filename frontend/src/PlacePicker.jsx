import { useEffect, useRef, useState } from 'react';
import { Field } from './ui';
import { searchAddresses } from './geocoding';

/* Nom d'un lieu (boutique, enseigne...) avec suggestions biaisées vers la position
   actuelle de l'utilisateur, quand il l'autorise (sans jamais bloquer la saisie libre).
   En choisir une remplit aussi l'adresse et place le point sur la carte, via onPick. */
export default function PlacePicker({ id, label, hint, name, onName, onPick }) {
  const [suggestions, setSuggestions] = useState([]);
  const [open, setOpen] = useState(false);
  const [searching, setSearching] = useState(false);
  const [picked, setPicked] = useState(false);
  const near = useRef(null);
  const locationRequested = useRef(false);

  useEffect(() => {
    const query = name.trim();
    if (picked || query.length < 2) {
      setSuggestions([]);
      setSearching(false);
      return undefined;
    }
    // Demandée seulement à la première recherche réelle, pas au chargement de la page.
    if (!locationRequested.current && navigator.geolocation) {
      locationRequested.current = true;
      navigator.geolocation.getCurrentPosition(
        ({ coords }) => { near.current = { latitude: coords.latitude, longitude: coords.longitude }; },
        () => {}, // refusée ou indisponible : la recherche reste nationale, sans biais de proximité
        { enableHighAccuracy: false, timeout: 8000, maximumAge: 5 * 60 * 1000 },
      );
    }
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      setSearching(true);
      try {
        setSuggestions(await searchAddresses(query, controller.signal, near.current));
        setOpen(true);
      } catch {
        // champ à saisie libre : une recherche indisponible ne bloque rien
      } finally {
        if (!controller.signal.aborted) setSearching(false);
      }
    }, 350);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [name, picked]);

  const choose = (place) => {
    onName(place.name || place.label.split(',')[0]);
    onPick({ address: place.label, latitude: place.latitude, longitude: place.longitude });
    setPicked(true);
    setSuggestions([]);
    setOpen(false);
  };

  const listId = `${id}-suggestions`;
  return (
    <Field label={label} hint={hint}>
      <div className="pickup-address-control" onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
      }}>
        <input
          required
          maxLength={150}
          value={name}
          onChange={(event) => { setPicked(false); setOpen(true); onName(event.target.value); }}
          onFocus={() => setOpen(true)}
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={open && suggestions.length > 0}
          aria-controls={listId}
        />
        {open && suggestions.length > 0 && <ul id={listId} className="pickup-address-suggestions" role="listbox">
          {suggestions.map((place) => <li key={`${place.latitude},${place.longitude},${place.label}`}>
            <button type="button" role="option" aria-selected="false" onClick={() => choose(place)}>
              <span>{place.name || place.label.split(',')[0]}</span>
              {place.name && <small>{place.label}</small>}
            </button>
          </li>)}
        </ul>}
      </div>
      {searching && <span className="hint" role="status">Recherche de lieux…</span>}
    </Field>
  );
}
