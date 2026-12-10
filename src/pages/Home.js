import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { useAuth } from "../hooks/useAuth";
import Header from "../components/Header";
import FilamentCard from "../components/FilamentCard";
import Stats from "../components/Stats";
import { MaterialStock, RecentPrints } from "../components/HomeSidebar";
import { useFilaments } from "../hooks/useFilaments";
import { useLogs } from "../hooks/useLogs";
import { LOCATIONS, LOW_STOCK_G } from "../utils/locations";

function Home() {
  const { filaments, loading } = useFilaments();
  const { user, isAdmin } = useAuth();
  const { logs } = useLogs();
  const [search, setSearch] = useState("");
  const [material, setMaterial] = useState("");
  const [location, setLocation] = useState(localStorage.getItem("location") || "");
  const [lowOnly, setLowOnly] = useState(false);

  useEffect(() => localStorage.setItem("location", location), [location]);

  const here = filaments.filter((f) => !location || f.tags?.location?.includes(location));
  const hereIds = new Set(here.map((f) => f.id));
  const hereLogs = location ? logs.filter((l) => hereIds.has(l.filamentID)) : logs;

  const materials = [...new Set(here.map((f) => f.tags?.material?.[0]).filter(Boolean))].sort();
  const q = search.trim().toLowerCase();

  // Search looks at the name and every tag (brand, color, type, …), replacing the old tag dropdowns.
  const filtered = here
    .filter(
      (f) =>
        (!q || [f.name, ...Object.values(f.tags || {}).flat()].join(" ").toLowerCase().includes(q)) &&
        (!material || f.tags?.material?.[0] === material) &&
        (!lowOnly || (f.quantity || 0) < LOW_STOCK_G)
    )
    .sort((a, b) => (b.quantity || 0) - (a.quantity || 0));

  return (
    <>
      <Header>
        <div className="segmented" role="group" aria-label="Lokalizacja">
          {["", ...LOCATIONS].map((l) => (
            <button key={l || "all"} aria-pressed={location === l} onClick={() => setLocation(l)}>
              {l || "Wszystkie"}
            </button>
          ))}
        </div>
        <label className="search">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
            <circle cx="11" cy="11" r="7" />
            <path d="m20 20-3.5-3.5" />
          </svg>
          <input
            type="search"
            aria-label="Szukaj filamentu"
            placeholder="Szukaj filamentu…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </label>
      </Header>

      <main className="page">
        {user && !isAdmin && (
          <p className="notice" role="status">
            Zalogowano jako {user.email}, ale to konto nie ma uprawnień do edycji. Aby je nadać, utwórz w
            Firestore dokument <code>admins/{user.uid}</code>.
          </p>
        )}

        <Stats filaments={here} logs={hereLogs} />

        <div className="layout">
          <section className="spools" aria-label="Filamenty">
            <div className="section-head">
              <h2>Szpule</h2>
              {["", ...materials].map((m) => (
                <button key={m || "all"} className="chip" aria-pressed={material === m} onClick={() => setMaterial(m)}>
                  {m || "Wszystkie"}
                </button>
              ))}
              <button className="chip warn" aria-pressed={lowOnly} onClick={() => setLowOnly(!lowOnly)}>
                Kończy się
              </button>
              <span className="sort-note">Sortuj: ilość ↓</span>
              {isAdmin && (
                <Link to="/add" className="button-link">
                  + Dodaj filament
                </Link>
              )}
            </div>
            <div className="grid" aria-busy={loading}>
              {loading
                ? [1, 2, 3, 4, 5, 6].map((i) => <div key={i} className="card skeleton" />)
                : filtered.map((f) => <FilamentCard key={f.id} filament={f} />)}
            </div>
            {!loading && filtered.length === 0 && <p className="empty-note">Brak filamentów dla wybranych filtrów.</p>}
          </section>

          <aside className="sidebar">
            <MaterialStock filaments={here} />
            <RecentPrints logs={hereLogs} filaments={filaments} />
          </aside>
        </div>
      </main>
    </>
  );
}

export default Home;
