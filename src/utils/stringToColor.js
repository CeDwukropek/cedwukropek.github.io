const colorMap = {
  White: "#cfcfcf",
  Black: "#535353",
  Red: "#c7404b",
  Blue: "#2f39c2",
  Green: "#00FF00",
  Yellow: "#e6e659",
  Orange: "#f5b43b",
  Gray: "#808080",
  Pink: "#e05fa3",
  Purple: "#8e44ad",
  Brown: "#8b5a2b",
};

// Deterministic: same label -> same color on every render (used to be random).
function hashColor(str) {
  let h = 0;
  for (const ch of str) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  const hue = h % 360;
  // hex, because callers append alpha like `color + "55"`
  const l = 0.55, s = 0.6;
  const f = (n) => {
    const k = (n + hue / 30) % 12;
    const c = l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1));
    return Math.round(c * 255).toString(16).padStart(2, "0");
  };
  return `#${f(0)}${f(8)}${f(4)}`;
}

export function stringToColor(str) {
  str = String(str);
  // "Pearl Black", "Lemon Yellow" -> the base color they contain
  const base = Object.keys(colorMap).find((k) => new RegExp(`\\b${k}\\b`, "i").test(str));
  return colorMap[str] || colorMap[base] || hashColor(str);
}
