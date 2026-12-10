import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { addDoc, collection, deleteDoc, deleteField, doc, updateDoc } from "firebase/firestore";
import { db } from "../config/firebase";
import { useFilament } from "../hooks/useFilaments";
import { useAuth } from "../hooks/useAuth";
import { LOCATIONS } from "../utils/locations";
import { SETTINGS_ORDER } from "../utils/settingsOrder";
import { SPOOL_SIZES, spoolsOf } from "../utils/spools";

const grams = (v) => Number(String(v).replace(",", "."));

const TAG_FIELDS = [
  ["material", "Materiał", "np. PLA"],
  ["brand", "Marka", "np. Anycubic"],
  ["type", "Typ", "np. Basic, Silk"],
  ["color", "Kolor", "np. White"],
  ["features", "Cechy", "np. Shiny, Matte"],
];

const list = (text) =>
  text
    .split(",")
    .map((t) => t.trim())
    .filter(Boolean);

function toForm(f) {
  const tags = f.tags || {};
  return {
    name: f.name || "",
    spools: f.id ? spoolsOf(f) : [{ size: 1000, left: 1000 }],
    location: tags.location?.[0] || "",
    bambuColor: f.bambuColor || "",
    buyLink: f.buyLink || "",
    settings: f.settings || {},
    ...Object.fromEntries(TAG_FIELDS.map(([k]) => [k, (tags[k] || []).join(", ")])),
  };
}

// Add (no id in the URL) or edit (/filament/:id/edit) a filament.
function FilamentForm() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { isAdmin, ready } = useAuth();
  const { filament } = useFilament(id);
  const [form, setForm] = useState(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (id) {
      // load once, so live updates (e.g. the tracker) don't overwrite what is being typed
      if (filament && !form) setForm(toForm({ ...filament, id }));
      return;
    }
    fetch(`${process.env.PUBLIC_URL}/filamentTemplate.json`)
      .then((r) => r.json())
      .then((t) => setForm(toForm({ settings: t[0].settings })))
      .catch(() => setForm(toForm({})));
  }, [id, filament, form]);

  if (ready && !isAdmin) {
    return (
      <div className="page narrow">
        <p>Edycja wymaga zalogowania na konto z uprawnieniami.</p>
        <Link to="/">← Powrót</Link>
      </div>
    );
  }
  if (!form) return <div className="page narrow">Ładowanie…</div>;

  const set = (key) => (e) => setForm({ ...form, [key]: e.target.value });
  const setSpool = (i, key) => (e) =>
    setForm({ ...form, spools: form.spools.map((sp, j) => (j === i ? { ...sp, [key]: e.target.value } : sp)) });
  const setSetting = (section, key) => (e) =>
    setForm({
      ...form,
      settings: { ...form.settings, [section]: { ...form.settings[section], [key]: e.target.value } },
    });

  const submit = async (e) => {
    e.preventDefault();
    const spools = form.spools.map((s) => ({ size: grams(s.size), left: grams(s.left) }));
    const hex = form.bambuColor.replace("#", "").trim().toUpperCase();
    if (!form.name.trim()) return alert("Podaj nazwę filamentu.");
    if (!spools.length) return alert("Dodaj co najmniej jedną szpulę.");
    if (spools.some((s) => !(s.size > 0) || !(s.left >= 0) || s.left > s.size))
      return alert("Każda szpula: rozmiar > 0 i pozostało od 0 do rozmiaru szpuli.");
    if (hex && !/^[0-9A-F]{6}$/.test(hex)) return alert("Kolor w Bambu w formacie hex, np. F72323.");

    const tags = { ...(filament?.tags || {}) };
    TAG_FIELDS.forEach(([k]) => (tags[k] = list(form[k])));
    if (form.location) tags.location = [form.location];
    else delete tags.location;

    const data = {
      name: form.name.trim(),
      spools,
      quantity: Math.round(spools.reduce((sum, s) => sum + s.left, 0) * 100) / 100,
      tags,
      settings: form.settings,
      buyLink: form.buyLink.trim(),
    };

    setSaving(true);
    try {
      if (id) {
        await updateDoc(doc(db, "filaments", id), { ...data, bambuColor: hex || deleteField() });
        navigate(`/filament/${id}`);
      } else {
        const ref = await addDoc(collection(db, "filaments"), hex ? { ...data, bambuColor: hex } : data);
        navigate(`/filament/${ref.id}`);
      }
    } catch (err) {
      alert(`Nie udało się zapisać: ${err.message}`);
      setSaving(false);
    }
  };

  const remove = async () => {
    if (!window.confirm(`Usunąć „${filament.name}”? Logi zostaną w historii jako nieprzypisane.`)) return;
    try {
      await deleteDoc(doc(db, "filaments", id));
      navigate("/");
    } catch (err) {
      alert(`Nie udało się usunąć: ${err.message}`);
    }
  };

  const sections = [
    ...SETTINGS_ORDER.filter((s) => form.settings[s]),
    ...Object.keys(form.settings).filter((s) => !SETTINGS_ORDER.includes(s)),
  ];

  return (
    <form className="page narrow filament-form" onSubmit={submit}>
      <Link to={id ? `/filament/${id}` : "/"} className="back-link">
        ← Powrót
      </Link>
      <h2>{id ? "Edytuj filament" : "Dodaj filament"}</h2>

      <fieldset>
        <legend>Podstawowe</legend>
        <label className="wide">
          Nazwa
          <input value={form.name} onChange={set("name")} required placeholder="np. PLA Biały Anycubic" />
        </label>
        <label>
          Lokalizacja
          <select value={form.location} onChange={set("location")}>
            <option value="">— brak —</option>
            {LOCATIONS.map((l) => (
              <option key={l}>{l}</option>
            ))}
          </select>
        </label>
        <label>
          Kolor w Bambu (hex)
          <input value={form.bambuColor} onChange={set("bambuColor")} placeholder="np. F72323" />
        </label>
        <label className="wide">
          Link do sklepu
          <input type="url" value={form.buyLink} onChange={set("buyLink")} placeholder="https://…" />
        </label>
      </fieldset>

      <fieldset className="spool-editor">
        <legend>Szpule (zużywane od góry)</legend>
        {form.spools.map((sp, i) => (
          <div key={i} className="spool-row">
            <label>
              Rozmiar szpuli (g)
              <input list="spool-sizes" value={sp.size} onChange={setSpool(i, "size")} inputMode="numeric" required />
            </label>
            <label>
              Zostało (g)
              <input value={sp.left} onChange={setSpool(i, "left")} inputMode="decimal" required />
            </label>
            <button type="button" className="danger" onClick={() => setForm({ ...form, spools: form.spools.filter((_, j) => j !== i) })}>
              Usuń
            </button>
          </div>
        ))}
        <datalist id="spool-sizes">
          {SPOOL_SIZES.map((g) => (
            <option key={g} value={g} />
          ))}
        </datalist>
        <button type="button" className="chip" onClick={() => setForm({ ...form, spools: [...form.spools, { size: 1000, left: 1000 }] })}>
          + Dodaj szpulę
        </button>
      </fieldset>

      <fieldset>
        <legend>Tagi (kilka wartości oddziel przecinkiem)</legend>
        {TAG_FIELDS.map(([k, label, hint]) => (
          <label key={k}>
            {label}
            <input value={form[k]} onChange={set(k)} placeholder={hint} />
          </label>
        ))}
      </fieldset>

      {sections.map((section) => (
        <fieldset key={section}>
          <legend>{section}</legend>
          {Object.entries(form.settings[section]).map(([key, val]) => (
            <label key={key}>
              {key}
              <input value={val} onChange={setSetting(section, key)} />
            </label>
          ))}
        </fieldset>
      ))}

      <div className="form-actions">
        {id && (
          <button type="button" className="danger" onClick={remove}>
            Usuń filament
          </button>
        )}
        <button type="submit" className="primary" disabled={saving}>
          {saving ? "Zapisywanie…" : id ? "Zapisz zmiany" : "Dodaj filament"}
        </button>
      </div>
    </form>
  );
}

export default FilamentForm;
