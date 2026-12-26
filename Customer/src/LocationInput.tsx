import { ReactNode, useEffect, useRef, useState } from "react";
import { Heart, Loader2, MapPin, Navigation } from "lucide-react";
import type { SavedPlace } from "./api";
import { LatLngLiteral, loadGoogleMaps, placesAvailable } from "./googleMaps";

export type PopularPlace = { name: string; lat: number; lng: number };

/** Popular places with real coordinates, offered when Google Places isn't configured. */
export const POPULAR_PLACES: PopularPlace[] = [
  { name: "Mangaluru Central Railway Station", lat: 12.8638, lng: 74.8436 },
  { name: "Hampankatta Circle, Mangaluru", lat: 12.8698, lng: 74.843 },
  { name: "Panambur Beach, Mangaluru", lat: 12.9386, lng: 74.7997 },
  { name: "Mangaluru Lighthouse", lat: 12.8718, lng: 74.8433 },
  { name: "Kadri Hills, Mangaluru", lat: 12.8888, lng: 74.8558 },
  { name: "Kotekar, Mangaluru", lat: 12.7905, lng: 74.8612 },
  { name: "Deralakatte, Mangaluru", lat: 12.813, lng: 74.884 },
  { name: "Lalbagh, Mangaluru", lat: 12.881, lng: 74.842 },
  { name: "Surathkal NITK", lat: 13.0108, lng: 74.7943 },
  { name: "Sri Krishna Matha, Udupi", lat: 13.3409, lng: 74.7421 },
  { name: "Kapu Lighthouse, Udupi", lat: 13.2214, lng: 74.74 },
];

/** "12.87, 74.84" → coordinates (manual entry). */
export function parseCoordinates(text: string): LatLngLiteral | null {
  const m = text.trim().match(/^(-?\d{1,2}(?:\.\d+)?)\s*[, ]\s*(-?\d{1,3}(?:\.\d+)?)$/);
  if (!m) return null;
  const lat = Number(m[1]);
  const lng = Number(m[2]);
  return Math.abs(lat) <= 90 && Math.abs(lng) <= 180 ? { lat, lng } : null;
}

type Option = { key: string; label: string; sub?: string; icon: "saved" | "popular" | "coords"; coords: LatLngLiteral; address: string };

type Props = {
  value: string;
  coords: LatLngLiteral | null;
  label: string;
  ariaLabel: string;
  placeholder: string;
  dotClass: string;
  className: string;
  mapsConfigured: boolean;
  savedPlaces: SavedPlace[];
  onText: (text: string) => void;
  onSelect: (address: string, coords: LatLngLiteral) => void;
  right?: ReactNode;
};

export function LocationInput({ value, coords, label, ariaLabel, placeholder, dotClass, className, mapsConfigured, savedPlaces, onText, onSelect, right }: Props) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const onSelectRef = useRef(onSelect);
  onSelectRef.current = onSelect;
  const [open, setOpen] = useState(false);
  const [finding, setFinding] = useState(false);
  const [error, setError] = useState("");
  // Google search is used only once we know Places answers for this key; until then (or if it doesn't) local choices show.
  const [placesOk, setPlacesOk] = useState(false);
  useEffect(() => {
    if (!mapsConfigured) return;
    let active = true;
    placesAvailable().then((ok) => active && setPlacesOk(ok));
    return () => { active = false; };
  }, [mapsConfigured]);

  useEffect(() => {
    if (!placesOk) return;
    let active = true;
    let listener: any = null;
    loadGoogleMaps()
      .then((google) => {
        if (!active || !inputRef.current || !google?.maps?.places) return;
        const ac = new google.maps.places.Autocomplete(inputRef.current, { componentRestrictions: { country: "in" }, fields: ["formatted_address", "geometry", "name"] });
        listener = ac.addListener("place_changed", () => {
          const place = ac.getPlace();
          const loc = place?.geometry?.location;
          if (!loc) { setError("Choose a place from the list so we know its exact location."); return; }
          const name = place.name && place.formatted_address && !place.formatted_address.startsWith(place.name) ? `${place.name}, ${place.formatted_address}` : place.formatted_address || place.name;
          setError("");
          setOpen(false);
          onSelectRef.current(name, { lat: loc.lat(), lng: loc.lng() });
        });
      })
      .catch(() => undefined); // The map panel explains configuration problems.
    return () => { active = false; listener?.remove?.(); };
  }, [placesOk]);

  const q = value.trim().toLowerCase();
  const typedCoords = parseCoordinates(value);
  const options: Option[] = [];
  if (typedCoords) options.push({ key: "coords", label: `Use coordinates ${typedCoords.lat.toFixed(5)}, ${typedCoords.lng.toFixed(5)}`, icon: "coords", coords: typedCoords, address: `${typedCoords.lat.toFixed(5)}, ${typedCoords.lng.toFixed(5)}` });
  // With Google Places the typed search uses Google's own list; saved places show while the field is empty.
  const showLocal = !placesOk || !q;
  if (showLocal) {
    savedPlaces
      .filter((p) => p.lat !== null && p.lng !== null && (!q || p.name.toLowerCase().includes(q) || p.address.toLowerCase().includes(q)))
      .slice(0, 4)
      .forEach((p) => options.push({ key: `saved-${p.id}`, label: p.name, sub: p.address, icon: "saved", coords: { lat: p.lat as number, lng: p.lng as number }, address: p.address }));
    if (!placesOk) {
      POPULAR_PLACES.filter((p) => !q || p.name.toLowerCase().includes(q)).slice(0, 5)
        .forEach((p) => options.push({ key: `pop-${p.name}`, label: p.name, sub: "Popular place", icon: "popular", coords: { lat: p.lat, lng: p.lng }, address: p.name }));
    }
  }

  const choose = (o: Option) => { setOpen(false); setError(""); onSelect(o.address, o.coords); };

  // Manual entry: Enter looks the typed address up (Google Geocoding) or accepts typed coordinates.
  const resolveTyped = async () => {
    if (coords || !value.trim()) return;
    if (typedCoords) { choose(options[0]); return; }
    if (!placesOk) { setError(mapsConfigured ? "Address search isn't available right now. Pick a saved or popular place, tap the map, use your current location, or type coordinates like 12.8698, 74.8430." : "Pick a saved or popular place, use your current location, or type coordinates like 12.8698, 74.8430."); return; }
    setFinding(true);
    setError("");
    try {
      const google = await loadGoogleMaps();
      const results: any[] = await new Promise((resolve) => new google.maps.Geocoder().geocode({ address: value, region: "IN" }, (r: any[], status: string) => resolve(status === "OK" ? r : [])));
      const hit = results[0];
      if (!hit?.geometry?.location) setError("We couldn't find that address. Try a nearby landmark, or tap the place on the map.");
      else { setOpen(false); onSelect(hit.formatted_address, { lat: hit.geometry.location.lat(), lng: hit.geometry.location.lng() }); }
    } catch {
      setError("Address search is unavailable right now. Tap the place on the map or use a saved place.");
    } finally {
      setFinding(false);
    }
  };

  return (
    <div className="location-input-wrap">
      <label className={`location-field ${className}`}>
        <span className={`location-dot ${dotClass}`} />
        <span className="location-label">{label}{coords ? <i className="pinned-tag" title={`${coords.lat.toFixed(5)}, ${coords.lng.toFixed(5)}`}>pinned</i> : null}</span>
        <input
          ref={inputRef}
          aria-label={ariaLabel}
          aria-invalid={Boolean(error) || undefined}
          value={value}
          autoComplete="off"
          onFocus={() => setOpen(true)}
          onBlur={() => window.setTimeout(() => setOpen(false), 150)}
          onChange={(e) => { setError(""); setOpen(true); onText(e.target.value); }}
          onKeyDown={(e) => { if (e.key === "Enter" && !(placesOk && document.querySelector(".pac-container .pac-item-selected"))) { e.preventDefault(); resolveTyped(); } }}
          placeholder={placeholder}
        />
        {finding ? <span className="location-right-btn" aria-label="Finding address"><Loader2 size={15} className="spin" /></span> : right}
      </label>
      {open && options.length > 0 && (
        <div className="location-suggestions" role="listbox" aria-label={`${ariaLabel} suggestions`}>
          {options.map((o) => (
            <button key={o.key} type="button" role="option" aria-selected={false} onMouseDown={(e) => { e.preventDefault(); choose(o); }}>
              {o.icon === "saved" ? <Heart size={13} /> : o.icon === "coords" ? <Navigation size={13} /> : <MapPin size={13} />}
              <span>{o.label}{o.sub && <small>{o.sub}</small>}</span>
            </button>
          ))}
        </div>
      )}
      {error && <p className="location-error-msg" role="alert">{error}</p>}
    </div>
  );
}
