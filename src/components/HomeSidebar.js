import { Link } from "react-router-dom";
import { usedGrams } from "../utils/stats";

const num = (n, digits = 0) => n.toLocaleString("pl-PL", { maximumFractionDigits: digits });

export function MaterialStock({ filaments }) {
  const byMaterial = {};
  filaments.forEach((f) => {
    const m = f.tags?.material?.[0] || "inne";
    byMaterial[m] = (byMaterial[m] || 0) + Math.max(f.quantity || 0, 0);
  });
  const rows = Object.entries(byMaterial).sort((a, b) => b[1] - a[1]);
  const max = rows[0]?.[1] || 1;

  return (
    <section className="panel" aria-labelledby="stock-title">
      <h2 id="stock-title">Stan wg materiału</h2>
      {rows.map(([name, g]) => (
        <div key={name} className="stock-row">
          <div className="stock-label">
            <span>{name}</span>
            <span>{num(g / 1000, 1)} kg</span>
          </div>
          <div className="stock-bar">
            <div style={{ width: `${(g / max) * 100}%` }} />
          </div>
        </div>
      ))}
    </section>
  );
}

const STATUS = {
  finished: ["✓", "ok", "Ukończony"],
  sliced: ["✓", "ok", "Pocięty"],
  failed: ["✕", "bad", "Anulowany"],
  printing: ["▶", "run", "Drukuje"],
  stopped: ["❚❚", "pause", "Wstrzymany"],
};

export function RecentPrints({ logs, filaments }) {
  const prints = logs.filter((l) => l.quantity < 0).slice(0, 4);

  return (
    <section className="panel" aria-labelledby="recent-title">
      <h2 id="recent-title">Ostatnie wydruki</h2>
      {prints.map((l) => {
        const [icon, tone, label] = STATUS[l.status] || STATUS.finished;
        const name =
          filaments.find((f) => f.id === l.filamentID)?.name ||
          `nieprzypisany ${l.type || ""} ${l.color ? `#${l.color}` : ""}`.trim();
        const planned = num(-l.quantity, 1);
        const date = l.time?.seconds
          ? new Date(l.time.seconds * 1000).toLocaleDateString("pl-PL", { day: "2-digit", month: "2-digit" })
          : "";
        return (
          <div key={l.id} className="recent">
            <span className={`recent-icon ${tone}`} aria-hidden="true">
              {icon}
            </span>
            <div className="recent-body">
              <div className="recent-top">
                <span className="recent-qty">
                  {l.status === "failed" ? `−${num(usedGrams(l), 1)} z ${planned} g` : `−${planned} g`}
                </span>
                <span className="recent-date">{date}</span>
              </div>
              <div className="recent-name">{name}</div>
              <div className="recent-note">
                {[label, l.job, l.source === "bambu" && "z drukarki"].filter(Boolean).join(" · ")}
              </div>
            </div>
          </div>
        );
      })}
      {!prints.length && <p className="empty-note">Brak wydruków.</p>}
      <Link to="/logs" className="more-link">
        Wszystkie logi →
      </Link>
    </section>
  );
}
