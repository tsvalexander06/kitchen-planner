// CSV helpers + guessing the 3D/symbol type from a product name
// (English and Bulgarian keywords, so product lists can be imported as-is).

export function parseCSV(text) {
  text = text.replace(/^﻿/, "");
  const first = text.split(/\r?\n/)[0] || "";
  const delim = [";", ",", "\t"].sort((a, b) => first.split(b).length - first.split(a).length)[0];
  const rows = [];
  let row = [], cell = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') q = false;
      else cell += c;
    } else if (c === '"') q = true;
    else if (c === delim) { row.push(cell); cell = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(cell); cell = "";
      if (row.some((x) => x.trim() !== "")) rows.push(row);
      row = [];
    } else cell += c;
  }
  row.push(cell);
  if (row.some((x) => x.trim() !== "")) rows.push(row);
  if (!rows.length) return [];
  const head = rows[0].map((h) => h.trim().toLowerCase());
  return rows.slice(1).map((r) => {
    const o = {};
    head.forEach((h, i) => (o[h] = (r[i] ?? "").trim()));
    // decimal comma → dot for numeric-looking cells
    for (const k of Object.keys(o)) if (/^-?\d+,\d+$/.test(o[k])) o[k] = o[k].replace(",", ".");
    return o;
  });
}

export function toCSV(rows) {
  if (!rows.length) return "";
  const keys = Object.keys(rows[0]);
  const cell = (v) => {
    const s = String(v ?? "");
    return /[",;\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  };
  return [keys.join(","), ...rows.map((r) => keys.map((k) => cell(r[k])).join(","))].join("\r\n");
}

export function parseOpts(s) {
  const o = {};
  String(s || "").split(/[;,&]/).forEach((p) => {
    const [k, v] = p.split("=").map((x) => x && x.trim());
    if (k) o[k] = v === undefined || v === "" ? 1 : isFinite(+v) ? +v : v;
  });
  return o;
}
export function optsToString(o) {
  return Object.entries(o || {}).map(([k, v]) => `${k}=${v}`).join("; ");
}

const RULES = [
  [/hood.?type|куполна|капакова/i, "hooddishwasher"],
  [/hood|аспиратор|абсорбатор|чадър/i, "hood"],
  [/combi|конвектомат|пароконвектомат/i, "combi"],
  [/salamander|саламандър/i, "salamander"],
  [/pizza oven|пещ за пица|фурна за пица/i, "pizza"],
  [/stand|стойка|поставка/i, "stand"],
  [/oven|фурна|пещ/i, "oven"],
  [/fryer|фритюр|pasta|макарон/i, "fryer"],
  [/wok|уок/i, "wok"],
  [/griddle|fry ?top|плоча|тепан/i, "griddle"],
  [/grill|скара|грил/i, "grill"],
  [/range|burner|cooker|hob|котлон|печка|готварска/i, "range"],
  [/bain|бемари|бен-мари/i, "bainmarie"],
  [/blast|шоков/i, "blastchiller"],
  [/ice|лед/i, "icemaker"],
  [/cold ?room|хладилна камера|камера/i, "coldroom"],
  [/pizza|saladette|салатиер|пица/i, "prepcounter"],
  [/counter|маса.*хлад|хладилна маса|охлаждаема маса/i, "counterfridge"],
  [/fridge|freezer|refrig|хладилн|фризер|witrin|витрин/i, "fridge"],
  [/hand ?wash|мивка за ръце/i, "handsink"],
  [/sink|мивка|мивки/i, "sink"],
  [/conveyor|тунел/i, "conveyor"],
  [/dish|glass ?wash|миялн|съдомиял/i, "dishwasher"],
  [/rack|shelving|стелаж/i, "rack"],
  [/shelf|рафт|етажерка/i, "shelf"],
  [/wall cabinet|стенен шкаф|горен шкаф/i, "wallcabinet"],
  [/cabinet|cupboard|шкаф/i, "cabinet"],
  [/mixer|миксер|тестомес|месачка/i, "mixer"],
  [/slicer|cutter|blender|слайсер|резачка|машина|робот/i, "appliance"],
  [/table|маса|работен плот/i, "table"],
  [/door|врата/i, "door"],
  [/window|прозорец/i, "window"],
  [/column|колона/i, "column"],
  [/drain|сифон|трап/i, "drain"],
  [/grease|мазнин/i, "greasetrap"],
];
export function guessType(name, cat = "") {
  const s = `${name} ${cat}`;
  for (const [re, t] of RULES) if (re.test(s)) return t;
  return "cabinet";
}
