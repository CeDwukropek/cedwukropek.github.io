import React from "react";
import { Link } from "react-router-dom";
import { stringToColor } from "../utils/stringToColor";
import { LOW_STOCK_G } from "../utils/locations";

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
  const state =
    level === "empty"
      ? "Pusta"
      : level === "low"
      ? "Kończy się"
      : q > 1000
      ? `${(q / 1000).toLocaleString("pl-PL", { maximumFractionDigits: 1 })} szpuli`
      : "";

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
      <div className="meter" role="presentation">
        <div style={{ width: `${Math.min(q / 1000, 1) * 100}%` }} />
      </div>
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
