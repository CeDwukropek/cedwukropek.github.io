import React from "react";
import { Link } from "react-router-dom";
import { stringToColor } from "../utils/stringToColor";
import { LOW_STOCK_G } from "../utils/locations";
import { openSpools, spoolsOf } from "../utils/spools";

export const spoolWord = (n) =>
  n === 1 ? "szpula" : [2, 3, 4].includes(n % 10) && ![12, 13, 14].includes(n % 100) ? "szpule" : "szpul";

// One bar per spool, as wide as the spool is big.
export function SpoolMeters({ filament }) {
  return (
    <div className="meters" role="img" aria-label={spoolsOf(filament).map((s) => `${Math.round(s.left)} z ${s.size} g`).join(", ")}>
      {spoolsOf(filament).map((s, i) => (
        <div key={i} className="meter" style={{ flexGrow: s.size }} title={`${Math.round(s.left)} / ${s.size} g`}>
          <div style={{ width: `${Math.min(s.left / s.size, 1) * 100}%` }} />
        </div>
      ))}
    </div>
  );
}

function FilamentCard({ filament }) {
  const tags = filament.tags || {};
  const temp = filament.settings?.["Printer Settings"]?.temperature;
  const bed = filament.settings?.["Printer Settings"]?.bed;
  const hasTemp = temp && temp !== "no data";

  // Real spool color when set for the Bambu tracker, else a color from the color tag.
  const swatch = filament.bambuColor
    ? `#${filament.bambuColor}`
    : stringToColor(tags.color?.[0] || filament.name);
  const meta = [tags.brand?.[0], tags.material?.[0]].filter((t) => t && t !== "None").join(" · ");

  const q = filament.quantity || 0;
  const level = q <= 0 ? "empty" : q < LOW_STOCK_G ? "low" : "ok";
  const n = openSpools(filament).length;
  const state =
    level === "empty" ? "Pusta" : level === "low" ? "Kończy się" : n > 1 ? `${n} ${spoolWord(n)}` : "";

  return (
    <article className={`card spool ${level}`}>
      <div className="spool-head">
        <span className="swatch" style={{ background: swatch }} aria-hidden="true" />
        <div className="spool-title">
          <h3>
            <Link to={`/filament/${filament.id}`} className="card-link">
              {filament.name}
            </Link>
          </h3>
          {meta && <div className="spool-meta">{meta}</div>}
        </div>
      </div>
      <div className="spool-qty">
        <span className="qty">{q.toLocaleString("pl-PL", { maximumFractionDigits: 0 })} g</span>
        {state && <span className="qty-state">{state}</span>}
      </div>
      <SpoolMeters filament={filament} />
      <div className="spool-foot">
        <span>{hasTemp ? `${temp} / ${bed}` : "brak ustawień"}</span>
        {tags.location?.[0] && (
          <span className="spool-loc">
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
              <path d="M12 21s7-6.2 7-12a7 7 0 1 0-14 0c0 5.8 7 12 7 12z" />
              <circle cx="12" cy="9" r="2.5" />
            </svg>
            {tags.location[0]}
          </span>
        )}
      </div>
    </article>
  );
}

export default FilamentCard;
