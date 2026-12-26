import { useCallback, useEffect, useId, useRef, useState, type DragEvent, type ReactNode } from "react";
import {
  AlertTriangle, ArrowRight, Briefcase, Camera, Check, Heart, Home, ImageMinus, ImagePlus, Loader2,
  LocateFixed, MapPin, MoreVertical, Navigation, Pencil, Plus, RefreshCw, Search, Trash2, Upload, X,
  type LucideIcon,
} from "lucide-react";
import { api, ApiError, PLACE_CATEGORIES, validatePhoto, withImageType, type PlaceCategory, type PlaceInput, type SavedPlace } from "./api";
import { cultureAssets } from "./cultureAssets";
import { DEFAULT_CENTER, loadGoogleMaps, TULNAD_MAP_STYLES, type LatLngLiteral } from "./googleMaps";
import "./savedPlaces.css";

const categoryMeta: Record<PlaceCategory, { icon: LucideIcon; image: string; label: string }> = {
  Home: { icon: Home, image: cultureAssets.guttuMane.src, label: "Home" },
  Office: { icon: Briefcase, image: cultureAssets.mangaluruLighthouse.src, label: "Office" },
  Favourite: { icon: Heart, image: cultureAssets.panamburBeach.src, label: "Favourite" },
  Other: { icon: MapPin, image: cultureAssets.coconutGroves.src, label: "Other" },
};

/** Popular landmarks customers can save in one tap. */
const suggestions: (PlaceInput & { image: string })[] = [
  { name: "Panambur Beach", address: "Panambur Beach Road, Panambur, Mangaluru, Karnataka 575010", category: "Favourite", lat: 12.9386, lng: 74.7997, image: cultureAssets.panamburBeach.src },
  { name: "Udupi Sri Krishna Matha", address: "Car Street, Thenkpete, Maruthi Veethika, Udupi, Karnataka 576101", category: "Favourite", lat: 13.3409, lng: 74.7421, image: cultureAssets.udupiKrishnaTemple.src },
  { name: "Mangaluru Lighthouse", address: "Light House Hill Road, Hampankatta, Mangaluru, Karnataka 575001", category: "Other", lat: 12.8718, lng: 74.8433, image: cultureAssets.mangaluruLighthouse.src },
  { name: "Pilikula Heritage Village", address: "Pilikula Nisargadhama, Vamanjoor, Mangaluru, Karnataka 575028", category: "Other", lat: 12.9275, lng: 74.8975, image: cultureAssets.guttuMane.src },
];

const errorText = (err: unknown) => (err instanceof ApiError || err instanceof Error ? err.message : "Something went wrong.");

type Props = {
  setNotice: (message: string) => void;
  onSetPickup: (place: SavedPlace) => void;
  onRideHere: (place: SavedPlace) => void;
  renderBanner: (addButton: ReactNode) => ReactNode;
};

type ModalState = { mode: "add"; preset?: PlaceInput } | { mode: "edit"; place: SavedPlace };

export function SavedPlacesPage({ setNotice, onSetPickup, onRideHere, renderBanner }: Props) {
  const [places, setPlaces] = useState<SavedPlace[] | null>(null);
  const [loadError, setLoadError] = useState("");
  const [modal, setModal] = useState<ModalState | null>(null);
  const [toDelete, setToDelete] = useState<SavedPlace | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(() => {
    setLoadError("");
    api.listPlaces().then(setPlaces).catch((err) => setLoadError(errorText(err)));
  }, []);
  useEffect(load, [load]);

  const upsert = (place: SavedPlace) =>
    setPlaces((list) => {
      const rest = (list || []).filter((p) => p.id !== place.id);
      const existed = (list || []).some((p) => p.id === place.id);
      return existed ? (list || []).map((p) => (p.id === place.id ? place : p)) : [place, ...rest];
    });

  const changePhoto = async (place: SavedPlace, file: File) => {
    const problem = await validatePhoto(file);
    if (problem) return setNotice(problem);
    setBusyId(place.id);
    try {
      upsert(await api.uploadPhoto(place.id, withImageType(file)));
      setNotice(`Photo updated for ${place.name}.`);
    } catch (err) {
      setNotice(errorText(err));
    } finally {
      setBusyId(null);
    }
  };
  const removePhoto = async (place: SavedPlace) => {
    setBusyId(place.id);
    try {
      upsert(await api.removePhoto(place.id));
      setNotice(`Photo removed. ${place.name} is still saved.`);
    } catch (err) {
      setNotice(errorText(err));
    } finally {
      setBusyId(null);
    }
  };
  const confirmDelete = async () => {
    if (!toDelete) return;
    const target = toDelete;
    setBusyId(target.id);
    try {
      await api.deletePlace(target.id);
      setPlaces((list) => (list || []).filter((p) => p.id !== target.id));
      setNotice(`${target.name} was removed from your saved places.`);
      setToDelete(null);
    } catch (err) {
      setNotice(errorText(err));
    } finally {
      setBusyId(null);
    }
  };

  const savedNames = new Set((places || []).map((p) => p.name.toLowerCase()));
  const openSuggestions = suggestions.filter((s) => !savedNames.has(s.name.toLowerCase()));
  const addButton = (
    <button className="sp-add-btn" onClick={() => setModal({ mode: "add" })}>
      <Plus size={18} strokeWidth={2.6} /> Add New Place
    </button>
  );

  return (
    <div className="page saved-page">
      {renderBanner(addButton)}

      {loadError && (
        <div className="sp-alert" role="alert">
          <AlertTriangle size={17} /> <span>{loadError}</span>
          <button onClick={load}><RefreshCw size={14} /> Retry</button>
        </div>
      )}

      {places === null && !loadError && (
        <div className="saved-landmarks-grid" aria-busy="true">
          {[0, 1, 2].map((i) => <div className="panel sp-card sp-skeleton" key={i}><div /><span /><span /></div>)}
        </div>
      )}

      {places && places.length === 0 && (
        <section className="panel sp-empty">
          <span className="sp-empty-icon"><MapPin size={26} /></span>
          <h2>Save the places you ride to most</h2>
          <p>Add your home, office or favourite spots in Tulunad, with your own photos, for one-tap bookings.</p>
          <button className="sp-add-btn" onClick={() => setModal({ mode: "add" })}><Plus size={18} strokeWidth={2.6} /> Add your first place</button>
        </section>
      )}

      {places && places.length > 0 && (
        <div className="saved-landmarks-grid">
          {places.map((place) => (
            <PlaceCard
              key={place.id}
              place={place}
              busy={busyId === place.id}
              onEdit={() => setModal({ mode: "edit", place })}
              onChangePhoto={(file) => changePhoto(place, file)}
              onRemovePhoto={() => removePhoto(place)}
              onDelete={() => setToDelete(place)}
              onSetPickup={() => onSetPickup(place)}
              onRideHere={() => onRideHere(place)}
            />
          ))}
        </div>
      )}

      {places && openSuggestions.length > 0 && (
        <section className="sp-suggest">
          <div className="sp-suggest-head">
            <h3>Popular in Tulunad</h3>
            <p>Save a landmark in one tap. You can add your own photo later.</p>
          </div>
          <div className="sp-suggest-row">
            {openSuggestions.map(({ image, ...preset }) => (
              <button key={preset.name} className="sp-suggest-chip" onClick={() => setModal({ mode: "add", preset })}>
                <img src={image} alt="" loading="lazy" />
                <span><b>{preset.name}</b><small>{preset.address.split(",").slice(-3, -1).join(",").trim()}</small></span>
                <Plus size={16} />
              </button>
            ))}
          </div>
        </section>
      )}

      {modal && (
        <PlaceFormModal
          key={modal.mode === "edit" ? modal.place.id : "add"}
          state={modal}
          onClose={() => setModal(null)}
          onSaved={(place, warning) => {
            upsert(place);
            setModal(null);
            setNotice(warning || (modal.mode === "add" ? `${place.name} saved to your places.` : `${place.name} updated.`));
          }}
        />
      )}

      {toDelete && (
        <ConfirmDialog
          title={`Delete ${toDelete.name}?`}
          body="This removes the saved place and its photo from your account. This can't be undone."
          image={toDelete.photoUrl || categoryMeta[toDelete.category].image}
          confirmLabel="Delete place"
          busy={busyId === toDelete.id}
          onCancel={() => setToDelete(null)}
          onConfirm={confirmDelete}
        />
      )}
    </div>
  );
}

/* ---------------------------------- Card ---------------------------------- */

function PlaceCard({ place, busy, onEdit, onChangePhoto, onRemovePhoto, onDelete, onSetPickup, onRideHere }: {
  place: SavedPlace;
  busy: boolean;
  onEdit: () => void;
  onChangePhoto: (file: File) => void;
  onRemovePhoto: () => void;
  onDelete: () => void;
  onSetPickup: () => void;
  onRideHere: () => void;
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const meta = categoryMeta[place.category];
  const Icon = meta.icon;

  useEffect(() => {
    if (!menuOpen) return;
    const close = (e: MouseEvent | KeyboardEvent) => {
      if (e instanceof KeyboardEvent ? e.key === "Escape" : !menuRef.current?.contains(e.target as Node)) setMenuOpen(false);
    };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", close);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", close);
    };
  }, [menuOpen]);

  const pick = (action: () => void) => () => { setMenuOpen(false); action(); };

  return (
    <article className={`panel sp-card ${busy ? "is-busy" : ""}`}>
      <div className="sp-photo">
        <img src={place.photoUrl || meta.image} alt={place.photoUrl ? `Photo of ${place.name}` : ""} loading="lazy" decoding="async" />
        {!place.photoUrl && <span className="sp-default-tag">Tulnad photo</span>}
        <span className="sp-badge"><Icon size={13} /> {meta.label}</span>
        <div className="sp-menu" ref={menuRef}>
          <button className="sp-menu-btn" aria-label={`Options for ${place.name}`} aria-haspopup="menu" aria-expanded={menuOpen} onClick={() => setMenuOpen(!menuOpen)}>
            <MoreVertical size={18} />
          </button>
          {menuOpen && (
            <div className="sp-menu-pop" role="menu">
              <button role="menuitem" onClick={pick(onEdit)}><Pencil size={15} /> Edit place</button>
              <button role="menuitem" onClick={pick(() => fileRef.current?.click())}><Camera size={15} /> {place.photoUrl ? "Change photo" : "Add photo"}</button>
              {place.photoUrl && <button role="menuitem" onClick={pick(onRemovePhoto)}><ImageMinus size={15} /> Remove photo</button>}
              <button role="menuitem" className="danger" onClick={pick(onDelete)}><Trash2 size={15} /> Delete place</button>
            </div>
          )}
        </div>
        {busy && <span className="sp-busy"><Loader2 size={22} className="spin" /></span>}
        <input
          ref={fileRef}
          type="file"
          accept="image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp"
          hidden
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = "";
            if (file) onChangePhoto(file);
          }}
        />
      </div>
      <div className="landmark-body">
        <div className="sp-title-row">
          <h3>{place.name}</h3>
          <button className="sp-edit-icon" aria-label={`Edit ${place.name}`} onClick={onEdit}><Pencil size={14} /></button>
        </div>
        <p className="sp-address" title={place.address}>{place.address}</p>
        {place.lat !== null && <small className="sp-pinned"><MapPin size={12} /> Pinned on map</small>}
        <div className="landmark-actions">
          <button className="btn btn-soft small" onClick={onSetPickup}><LocateFixed size={13} /> Set as Pickup</button>
          <button className="btn btn-green small" onClick={onRideHere}>Ride Here <ArrowRight size={13} /></button>
        </div>
      </div>
    </article>
  );
}

/* ------------------------------ Add / Edit modal ------------------------------ */

function PlaceFormModal({ state, onClose, onSaved }: {
  state: ModalState;
  onClose: () => void;
  onSaved: (place: SavedPlace, warning?: string) => void;
}) {
  const editing = state.mode === "edit" ? state.place : null;
  const initial: PlaceInput = editing || (state.mode === "add" && state.preset) || { name: "", address: "", category: "Home", lat: null, lng: null };
  const [form, setForm] = useState<PlaceInput>(initial);
  const [photoFile, setPhotoFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<string | null>(editing?.photoUrl || null);
  const [photoRemoved, setPhotoRemoved] = useState(false);
  const [photoError, setPhotoError] = useState("");
  const [dragging, setDragging] = useState(false);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const titleId = useId();

  const set = <K extends keyof PlaceInput>(key: K, value: PlaceInput[K]) => setForm((f) => ({ ...f, [key]: value }));

  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && !saving && onClose();
    document.addEventListener("keydown", onKey);
    nameRef.current?.focus({ preventScroll: true });
    return () => {
      document.body.style.overflow = prev;
      document.removeEventListener("keydown", onKey);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Revoke object URLs created for local previews.
  useEffect(() => () => { if (preview?.startsWith("blob:")) URL.revokeObjectURL(preview); }, [preview]);

  const acceptFile = async (file: File | undefined) => {
    if (!file) return;
    setPhotoError("");
    const problem = await validatePhoto(file);
    if (problem) return setPhotoError(problem);
    setPhotoFile(file);
    setPhotoRemoved(false);
    setPreview(URL.createObjectURL(file));
  };
  const clearPhoto = () => {
    setPhotoFile(null);
    setPreview(null);
    setPhotoRemoved(Boolean(editing?.photoUrl));
    setPhotoError("");
  };
  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setDragging(false);
    acceptFile(e.dataTransfer.files?.[0]);
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;
    if (!form.name.trim()) return setError("Give this place a name, like Home or Amma's house.");
    if (!form.address.trim()) return setError("Add an address, or search and pin the location on the map.");
    setError("");
    setSaving(true);
    let place: SavedPlace;
    try {
      place = editing ? await api.updatePlace(editing.id, form) : await api.createPlace(form);
    } catch (err) {
      setSaving(false);
      return setError(errorText(err));
    }
    try {
      if (photoFile) place = await api.uploadPhoto(place.id, withImageType(photoFile));
      else if (photoRemoved && place.photoUrl) place = await api.removePhoto(place.id);
      onSaved(place);
    } catch (err) {
      // Details are saved even if the photo step fails; say so plainly.
      onSaved(place, `${place.name} was saved, but the photo didn't upload: ${errorText(err)}`);
    }
  };

  const meta = categoryMeta[form.category];

  return (
    <div className="modal-backdrop sp-backdrop" onMouseDown={(e) => e.target === e.currentTarget && !saving && onClose()}>
      <form className="sp-modal" role="dialog" aria-modal="true" aria-labelledby={titleId} onSubmit={submit} noValidate>
        <header className="sp-modal-head">
          <div className="sp-modal-motif" aria-hidden="true" />
          <div>
            <span className="sp-modal-eyebrow">ನಮ್ಮ ಊರು · MY TULUNAD PLACES</span>
            <h2 id={titleId}>{editing ? "Edit saved place" : "Add a new place"}</h2>
          </div>
          <button type="button" className="sp-modal-close" aria-label="Close" onClick={onClose} disabled={saving}><X size={18} /></button>
        </header>

        <div className="sp-modal-body">
          <div className="sp-col">
            <label className="sp-label" htmlFor={`${titleId}-name`}>Place name</label>
            <div className="field sp-field">
              <Pencil size={15} />
              <input id={`${titleId}-name`} ref={nameRef} maxLength={60} placeholder="e.g. Home, Amma's House, Office" value={form.name} onChange={(e) => set("name", e.target.value)} />
            </div>

            <span className="sp-label">Category</span>
            <div className="sp-cats" role="radiogroup" aria-label="Category">
              {PLACE_CATEGORIES.map((cat) => {
                const CatIcon = categoryMeta[cat].icon;
                return (
                  <button type="button" role="radio" aria-checked={form.category === cat} key={cat} className={form.category === cat ? "active" : ""} onClick={() => set("category", cat)}>
                    <CatIcon size={15} /> {cat}
                  </button>
                );
              })}
            </div>

            <MapPicker
              coords={form.lat !== null && form.lng !== null ? { lat: form.lat, lng: form.lng } : null}
              onPick={(coords, address, placeName) => {
                setForm((f) => ({
                  ...f,
                  lat: coords.lat,
                  lng: coords.lng,
                  address: address || f.address,
                  name: f.name.trim() ? f.name : placeName || f.name,
                }));
              }}
            />

            <label className="sp-label" htmlFor={`${titleId}-address`}>Location / full address</label>
            <div className="field sp-field sp-textarea">
              <MapPin size={15} />
              <textarea id={`${titleId}-address`} rows={2} maxLength={300} placeholder="House / street, area, city" value={form.address} onChange={(e) => set("address", e.target.value)} />
            </div>
            {form.lat !== null && form.lng !== null && (
              <small className="sp-coords">
                <Check size={12} /> Pinned at {form.lat.toFixed(5)}, {form.lng.toFixed(5)}
                <button type="button" onClick={() => setForm((f) => ({ ...f, lat: null, lng: null }))}>Clear pin</button>
              </small>
            )}
          </div>

          <div className="sp-col">
            <span className="sp-label">Place photo <em>(optional)</em></span>
            <div
              className={`sp-drop ${dragging ? "is-drag" : ""} ${preview ? "has-photo" : ""}`}
              onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
              onDragLeave={() => setDragging(false)}
              onDrop={onDrop}
            >
              {preview ? (
                <img src={preview} alt="Selected place photo preview" />
              ) : (
                <>
                  <img className="sp-drop-default" src={meta.image} alt="" />
                  <div className="sp-drop-cta">
                    <span className="sp-drop-icon"><ImagePlus size={24} /></span>
                    <b>Upload your own photo</b>
                    <small>Drag & drop, or tap to choose · JPG, PNG, WebP · up to 8 MB</small>
                    <button type="button" className="btn btn-green small" onClick={() => fileRef.current?.click()}><Upload size={14} /> Choose photo</button>
                  </div>
                </>
              )}
            </div>
            {preview && (
              <div className="sp-photo-actions">
                <button type="button" className="btn btn-soft small" onClick={() => fileRef.current?.click()}><RefreshCw size={13} /> Replace photo</button>
                <button type="button" className="btn btn-soft small sp-danger-soft" onClick={clearPhoto}><ImageMinus size={13} /> Remove photo</button>
              </div>
            )}
            {!preview && <small className="sp-hint">No photo? We'll show a Tulnad {meta.label.toLowerCase()} image instead.</small>}
            {photoRemoved && !preview && <small className="sp-hint warn">The current photo will be removed when you save. The place itself stays.</small>}
            {photoError && <small className="sp-hint error" role="alert">{photoError}</small>}
            <input
              ref={fileRef}
              type="file"
              accept="image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp"
              hidden
              onChange={(e) => { const file = e.target.files?.[0]; e.target.value = ""; acceptFile(file); }}
            />
          </div>
        </div>

        {error && <p className="sp-form-error" role="alert"><AlertTriangle size={15} /> {error}</p>}

        <footer className="sp-modal-foot">
          <button type="button" className="btn btn-soft" onClick={onClose} disabled={saving}>Cancel</button>
          <button type="submit" className="btn btn-green" disabled={saving}>
            {saving ? <><Loader2 size={15} className="spin" /> Saving…</> : <><Check size={15} /> Save Place</>}
          </button>
        </footer>
      </form>
    </div>
  );
}

/* ------------------------------ Google Maps picker ------------------------------ */

function MapPicker({ coords, onPick }: { coords: LatLngLiteral | null; onPick: (coords: LatLngLiteral, address?: string, placeName?: string) => void }) {
  const mapEl = useRef<HTMLDivElement>(null);
  const searchEl = useRef<HTMLInputElement>(null);
  const mapRef = useRef<any>(null);
  const markerRef = useRef<any>(null);
  const geocoderRef = useRef<any>(null);
  const onPickRef = useRef(onPick);
  onPickRef.current = onPick;
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const [mapError, setMapError] = useState("");
  const [locating, setLocating] = useState(false);
  const [geoError, setGeoError] = useState("");

  const reverseGeocode = (position: LatLngLiteral) => {
    if (!geocoderRef.current) return onPickRef.current(position);
    geocoderRef.current.geocode({ location: position }, (results: any[], geoStatus: string) => {
      onPickRef.current(position, geoStatus === "OK" ? results?.[0]?.formatted_address : undefined);
    });
  };
  const placeMarker = (position: LatLngLiteral, pan = true) => {
    const google = window.google;
    if (!mapRef.current || !google) return;
    if (!markerRef.current) {
      markerRef.current = new google.maps.Marker({ map: mapRef.current, position, draggable: true, animation: google.maps.Animation.DROP });
      markerRef.current.addListener("dragend", () => {
        const p = markerRef.current.getPosition();
        reverseGeocode({ lat: p.lat(), lng: p.lng() });
      });
    } else {
      markerRef.current.setPosition(position);
    }
    if (pan) {
      mapRef.current.panTo(position);
      if (mapRef.current.getZoom() < 15) mapRef.current.setZoom(16);
    }
  };

  useEffect(() => {
    let active = true;
    loadGoogleMaps()
      .then((google) => {
        if (!active || !mapEl.current) return;
        const map = new google.maps.Map(mapEl.current, {
          center: coords || DEFAULT_CENTER,
          zoom: coords ? 16 : 12,
          disableDefaultUI: true,
          zoomControl: true,
          gestureHandling: "greedy",
          clickableIcons: false,
          styles: TULNAD_MAP_STYLES,
        });
        mapRef.current = map;
        geocoderRef.current = new google.maps.Geocoder();
        if (coords) placeMarker(coords, false);
        map.addListener("click", (e: any) => {
          const position = { lat: e.latLng.lat(), lng: e.latLng.lng() };
          placeMarker(position, false);
          reverseGeocode(position);
        });
        if (searchEl.current && google.maps.places) {
          const ac = new google.maps.places.Autocomplete(searchEl.current, {
            componentRestrictions: { country: "in" },
            fields: ["formatted_address", "geometry", "name"],
          });
          ac.bindTo("bounds", map);
          ac.addListener("place_changed", () => {
            const place = ac.getPlace();
            if (!place?.geometry?.location) return;
            const position = { lat: place.geometry.location.lat(), lng: place.geometry.location.lng() };
            placeMarker(position);
            onPickRef.current(position, place.formatted_address || place.name, place.name);
          });
        }
        setStatus("ready");
      })
      .catch((err: Error) => {
        if (!active) return;
        setStatus("error");
        setMapError(err.message || "Google Maps couldn't load.");
      });
    return () => { active = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Keep the marker in sync if coordinates are cleared from outside.
  useEffect(() => {
    if (!coords && markerRef.current) {
      markerRef.current.setMap(null);
      markerRef.current = null;
    }
  }, [coords]);

  const useCurrentLocation = () => {
    if (!navigator.geolocation) return setGeoError("Your browser can't share location. Search or type the address instead.");
    setLocating(true);
    setGeoError("");
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLocating(false);
        const position = { lat: pos.coords.latitude, lng: pos.coords.longitude };
        placeMarker(position);
        reverseGeocode(position);
      },
      (err) => {
        setLocating(false);
        setGeoError(err.code === 1 ? "Location permission was denied. Search or pin the place instead." : "Couldn't find your location. Search or pin the place instead.");
      },
      { enableHighAccuracy: true, timeout: 10000 },
    );
  };

  return (
    <div className="sp-map-block">
      <span className="sp-label">Search & pin location</span>
      <div className="sp-search-row">
        <div className="field sp-field">
          <Search size={15} />
          <input
            ref={searchEl}
            placeholder={status === "error" ? "Map search unavailable. Type the address below" : "Search a place in Tulunad…"}
            disabled={status === "error"}
            onKeyDown={(e) => e.key === "Enter" && e.preventDefault()}
          />
        </div>
        <button type="button" className="sp-locate" onClick={useCurrentLocation} disabled={locating} aria-label="Use my current location" title="Use my current location">
          {locating ? <Loader2 size={17} className="spin" /> : <LocateFixed size={17} />}
        </button>
      </div>
      <div className="sp-map">
        <div ref={mapEl} className="sp-map-canvas" />
        {status === "loading" && <div className="sp-map-overlay"><Loader2 size={20} className="spin" /> Loading map…</div>}
        {status === "error" && (
          <div className="sp-map-overlay error">
            <AlertTriangle size={18} />
            <span>Map unavailable: {mapError}<br />You can still type the address and use your current location.</span>
          </div>
        )}
        {status === "ready" && !coords && <span className="sp-map-tip"><Navigation size={12} /> Tap the map to drop a pin</span>}
      </div>
      {geoError && <small className="sp-hint error">{geoError}</small>}
    </div>
  );
}

/* ------------------------------ Confirm dialog ------------------------------ */

function ConfirmDialog({ title, body, image, confirmLabel, busy, onCancel, onConfirm }: {
  title: string; body: string; image?: string; confirmLabel: string; busy: boolean; onCancel: () => void; onConfirm: () => void;
}) {
  const cancelRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    cancelRef.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && !busy && onCancel();
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [busy, onCancel]);
  return (
    <div className="modal-backdrop sp-backdrop" onMouseDown={(e) => e.target === e.currentTarget && !busy && onCancel()}>
      <div className="confirm-modal sp-confirm" role="alertdialog" aria-modal="true" aria-label={title}>
        {image && <img className="sp-confirm-img" src={image} alt="" />}
        <span className="modal-sos"><Trash2 size={22} /></span>
        <h2>{title}</h2>
        <p>{body}</p>
        <div className="modal-actions">
          <button ref={cancelRef} className="btn btn-soft" onClick={onCancel} disabled={busy}>Cancel</button>
          <button className="btn btn-danger" onClick={onConfirm} disabled={busy}>
            {busy ? <Loader2 size={15} className="spin" /> : <Trash2 size={15} />} {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
