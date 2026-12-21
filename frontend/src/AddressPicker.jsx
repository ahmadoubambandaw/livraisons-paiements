import { useEffect, useRef, useState } from 'react';
import { Field, MapLink } from './ui';
import MapPicker from './MapPicker';
import { reverseGeocode, searchAddresses } from './geocoding';

/* Adresse + point sur la carte, reliés dans les deux sens :
   - taper une adresse propose des suggestions ; en choisir une place le point ;
   - toucher la carte (ou « Ma position ») remplit l'adresse.
   Modifier le texte à la main garde le point déjà placé : seule la carte fait foi pour la position. */
export default function AddressPicker({ id, label, mapLabel, address, onAddress, point, onPoint, zones, highlight, hint }) {
  const [suggestions, setSuggestions] = useState([]);
  const [open, setOpen] = useState(false);
  const [searching, setSearching] = useState(false);
  const [error, setError] = useState('');
  const [picked, setPicked] = useState(false); // le texte vient d'une suggestion ou de la carte
  const reverseRequest = useRef(0);

  useEffect(() => {
    const query = address.trim();
    if (picked || query.length < 2) {
      setSuggestions([]);
      setSearching(false);
      return undefined;
    }
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      setSearching(true);
      setError('');
      try {
        setSuggestions(await searchAddresses(query, controller.signal));
        setOpen(true);
      } catch (e) {
        if (!controller.signal.aborted) setError(e.message);
      } finally {
        if (!controller.signal.aborted) setSearching(false);
      }
    }, 350);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [address, picked]);

  const fromMap = async (next) => {
    const requestId = ++reverseRequest.current;
    onPoint(next);
    setPicked(true);
    setSuggestions([]);
    setError('');
    try {
      const label = await reverseGeocode(next.latitude, next.longitude);
      if (requestId === reverseRequest.current) onAddress(label);
    } catch (e) {
      if (requestId === reverseRequest.current) setError(`${e.message} Le point reste bien placé.`);
    }
  };

  const choose = (place) => {
    reverseRequest.current += 1;
    onPoint({ latitude: place.latitude, longitude: place.longitude });
    onAddress(place.label);
    setPicked(true);
    setSuggestions([]);
    setOpen(false);
    setError('');
  };

  const listId = `${id}-suggestions`;
  return (
    <>
      <Field label={label} hint={hint || 'Tapez l’adresse et choisissez une suggestion, ou touchez la carte.'}>
        <div className="pickup-address-control" onBlur={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
        }}>
          <textarea
            required
            maxLength={1000}
            rows={2}
            value={address}
            onChange={(event) => { reverseRequest.current += 1; setPicked(false); setOpen(true); onAddress(event.target.value); }}
            onFocus={() => setOpen(true)}
            role="combobox"
            aria-autocomplete="list"
            aria-expanded={open && suggestions.length > 0}
            aria-controls={listId}
          />
          {open && suggestions.length > 0 && <ul id={listId} className="pickup-address-suggestions" role="listbox">
            {suggestions.map((place) => <li key={`${place.latitude},${place.longitude},${place.label}`}>
              <button type="button" role="option" aria-selected="false" onClick={() => choose(place)}>
                <span>{place.label}</span>
              </button>
            </li>)}
          </ul>}
        </div>
        {searching && <span className="hint" role="status">Recherche d’adresses…</span>}
        {error && <span className="pickup-address-error" role="alert">{error}</span>}
        {point && <MapLink latitude={point.latitude} longitude={point.longitude} address={address} />}
      </Field>
      <MapPicker label={mapLabel} value={point} onChange={fromMap} zones={zones} highlight={highlight} />
    </>
  );
}
