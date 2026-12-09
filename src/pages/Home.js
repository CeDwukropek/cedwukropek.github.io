import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { useAuth } from "../hooks/useAuth";
import FilamentCard from "../components/FilamentCard";
import SearchBar from "../components/SearchBar";
import Dashboard from "../components/Dashboard";
import Stats from "../components/Stats";
import { useFilaments } from "../hooks/useFilaments";
import { useLogs } from "../hooks/useLogs";
import Logs from "../components/Logs";
import UsageChart from "../components/UsageChart";
import { LOCATIONS, LOW_STOCK_G } from "../utils/locations";

function Home() {
  const { filaments, loading } = useFilaments();
  const { user, isAdmin } = useAuth();
  const { logs } = useLogs();
  const [search, setSearch] = useState("");
  const [selectedTags, setSelectedTags] = useState([]);
  const [location, setLocation] = useState(localStorage.getItem("location") || "");
  const [lowOnly, setLowOnly] = useState(false);

  useEffect(() => localStorage.setItem("location", location), [location]);

  const here = filaments.filter(
    (f) => !location || f.tags?.location?.includes(location)
  );

  const hereIds = new Set(here.map((f) => f.id));
  const hereLogs = location ? logs.filter((l) => hereIds.has(l.filamentID)) : logs;

  const selectedByGroup = selectedTags.reduce((acc, { group, tag }) => {
    if (!acc[group]) acc[group] = [];
    acc[group].push(tag);
    return acc;
  }, {});

  const filtered = here
    .filter((filament) => {
      const matchSearch = filament.name
        .toLowerCase()
        .includes(search.toLowerCase());

      const matchTags = Object.entries(selectedByGroup).every(
        ([group, filterTags]) => {
          if (!filament.tags || !filament.tags[group]) return false;
          return filterTags.some((tag) => filament.tags[group].includes(tag));
        }
      );

      return (
        matchSearch &&
        (Object.keys(selectedByGroup).length > 0 ? matchTags : true) &&
        (!lowOnly || (filament.quantity || 0) < LOW_STOCK_G)
      );
    })
    .sort((a, b) => (b.quantity || 0) - (a.quantity || 0));

  const groupedTags = here.reduce((acc, filament) => {
    Object.entries(filament.tags || {}).forEach(([group, tags]) => {
      if (!acc[group]) acc[group] = new Set();
      tags.forEach((tag) => acc[group].add(tag));
    });
    return acc;
  }, {});

  return (
    <div className="page">
      <div className="toolbar">
        <div className="segmented" role="group" aria-label="Lokalizacja">
          {["", ...LOCATIONS].map((l) => (
            <button
              key={l || "all"}
              aria-pressed={location === l}
              onClick={() => setLocation(l)}
            >
              {l || "Wszystkie"}
            </button>
          ))}
        </div>
        <SearchBar
          search={search}
          setSearch={setSearch}
          selectedTags={selectedTags}
          setSelectedTags={setSelectedTags}
          groupedTags={groupedTags}
        />
      </div>

      {user && !isAdmin && (
        <p className="notice" role="status">
          Zalogowano jako {user.email}, ale to konto nie ma uprawnień do edycji. Aby je
          nadać, utwórz w Firestore dokument <code>admins/{user.uid}</code>.
        </p>
      )}

      <Stats filaments={here} logs={hereLogs} />

      <div className="layout">
        <section className="spools" aria-label="Szpule">
          <div className="section-head">
            <h2>Szpule</h2>
            <span className="count">{filtered.length}</span>
            <button
              className="chip warn"
              aria-pressed={lowOnly}
              onClick={() => setLowOnly(!lowOnly)}
            >
              Kończy się
            </button>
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
          {!loading && filtered.length === 0 && (
            <p className="empty-note">Brak filamentów dla wybranych filtrów.</p>
          )}
        </section>

        <aside className="sidebar">
          <div className="panel">
            <Dashboard filaments={here} />
          </div>
          <div className="panel">
            <UsageChart logs={hereLogs} filaments={here} />
          </div>
          <Logs data={hereLogs} filaments={filaments} />
        </aside>
      </div>
    </div>
  );
}

export default Home;
