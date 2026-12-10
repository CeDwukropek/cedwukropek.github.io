import { LOW_STOCK_G } from "../utils/locations";
import { openSpools } from "../utils/spools";

const num = (n, digits = 0) =>
  n.toLocaleString("pl-PL", { maximumFractionDigits: digits });

function Stats({ filaments, logs }) {
  const total = filaments.reduce((sum, f) => sum + (f.quantity || 0), 0);
  const spools = filaments.reduce((n, f) => n + openSpools(f).length, 0);
  const low = filaments.filter((f) => (f.quantity || 0) < LOW_STOCK_G);
  const empty = low.filter((f) => !f.quantity).length;

  // logs are sorted newest first
  const last = logs.find((l) => l.quantity < 0);
  const lastName = last && filaments.find((f) => f.id === last.filamentID)?.name;

  return (
    <section className="stats" aria-label="Podsumowanie">
      <div className="stat">
        <div className="stat-label">Na stanie</div>
        <div className="stat-value">{num(total / 1000, 1)} kg</div>
        <div className="stat-note">w {spools} szpulach</div>
      </div>
      <div className="stat">
        <div className="stat-label">Kończy się</div>
        <div className={`stat-value ${low.length ? "warn" : ""}`}>{low.length}</div>
        <div className="stat-note">
          poniżej {LOW_STOCK_G} g{empty ? `, w tym ${empty} ${empty === 1 ? "pusta" : "puste"}` : ""}
        </div>
      </div>
      <div className="stat">
        <div className="stat-label">Ostatni wydruk</div>
        <div className="stat-value">{last ? `${num(-last.quantity, 1)} g` : "—"}</div>
        <div className="stat-note">{lastName || "brak wydruków"}</div>
      </div>
    </section>
  );
}

export default Stats;
