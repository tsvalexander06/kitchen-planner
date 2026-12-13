// Default equipment catalog. All sizes are in millimetres:
//   w = width (left-right, as seen from the front)
//   d = depth (front-back)
//   h = height of the unit itself
//   z = mounting height above the floor (0 for floor-standing units)
// `type` picks the 2D symbol and 3D model; `opts` fine-tunes it
// (burners, doors, bowls, wells, tiers, splash, oven...).
// Replace or extend this list from the "Catalog" screen (CSV / JSON import),
// so you can load the real products from your own website.

export const CATEGORIES = [
  "Cooking",
  "Ovens",
  "Refrigeration",
  "Preparation",
  "Sinks",
  "Dishwashing",
  "Ventilation",
  "Storage",
  "Service",
  "Room",
];

export const TYPES = [
  "range", "griddle", "grill", "fryer", "bainmarie", "wok", "neutral",
  "combi", "oven", "pizza", "salamander", "stand",
  "fridge", "counterfridge", "prepcounter", "blastchiller", "icemaker", "coldroom",
  "table", "cabinet", "appliance", "mixer",
  "sink", "handsink",
  "dishwasher", "hooddishwasher", "conveyor",
  "hood", "shelf", "wallcabinet", "rack",
  "door", "window", "column", "wall", "drain", "greasetrap",
];

let n = 0;
const e = (cat, type, name, w, d, h, extra = {}) => ({
  id: "std-" + (++n),
  sku: extra.sku || "",
  name,
  cat,
  type,
  w, d, h,
  z: extra.z || 0,
  price: extra.price || 0,
  url: extra.url || "",
  img: extra.img || "",
  opts: extra.opts || {},
});

export const DEFAULT_CATALOG = [
  // Cooking line (900 mm depth series)
  e("Cooking", "range", "Gas range 4 burners", 800, 900, 850, { opts: { burners: 4 } }),
  e("Cooking", "range", "Gas range 6 burners", 1200, 900, 850, { opts: { burners: 6 } }),
  e("Cooking", "range", "Gas range 6 burners + oven", 1200, 900, 850, { opts: { burners: 6, oven: 1 } }),
  e("Cooking", "range", "Electric range 4 plates", 800, 700, 850, { opts: { burners: 4, plates: 1 } }),
  e("Cooking", "griddle", "Fry top (griddle)", 800, 900, 850),
  e("Cooking", "grill", "Lava stone grill", 800, 900, 850),
  e("Cooking", "fryer", "Deep fryer 1 × 15 L", 400, 900, 850, { opts: { wells: 1 } }),
  e("Cooking", "fryer", "Deep fryer 2 × 10 L", 800, 900, 850, { opts: { wells: 2 } }),
  e("Cooking", "fryer", "Pasta cooker 40 L", 400, 900, 850, { opts: { wells: 1, pasta: 1 } }),
  e("Cooking", "bainmarie", "Bain-marie GN", 800, 900, 850),
  e("Cooking", "wok", "Induction wok", 400, 900, 850),
  e("Cooking", "neutral", "Neutral work top", 400, 900, 850),
  e("Cooking", "neutral", "Neutral work top", 800, 900, 850),

  // Ovens
  e("Ovens", "combi", "Combi oven 6 × GN 1/1", 850, 780, 780, { z: 700 }),
  e("Ovens", "combi", "Combi oven 10 × GN 1/1", 850, 780, 1040, { z: 700 }),
  e("Ovens", "combi", "Combi oven 20 × GN 1/1 (floor)", 900, 880, 1800),
  e("Ovens", "stand", "Oven stand", 900, 700, 700),
  e("Ovens", "oven", "Convection oven 4 trays", 800, 700, 600, { z: 850 }),
  e("Ovens", "pizza", "Pizza oven 2 chambers", 1000, 1000, 700, { z: 800 }),
  e("Ovens", "salamander", "Salamander", 600, 480, 500, { z: 1400 }),

  // Refrigeration
  e("Refrigeration", "fridge", "Refrigerated cabinet 700 L", 740, 830, 2010, { opts: { doors: 1 } }),
  e("Refrigeration", "fridge", "Refrigerated cabinet 1400 L", 1480, 830, 2010, { opts: { doors: 2 } }),
  e("Refrigeration", "fridge", "Freezer cabinet 700 L", 740, 830, 2010, { opts: { doors: 1, freezer: 1 } }),
  e("Refrigeration", "counterfridge", "Refrigerated counter 2 doors", 1360, 700, 850, { opts: { doors: 2 } }),
  e("Refrigeration", "counterfridge", "Refrigerated counter 3 doors", 1795, 700, 850, { opts: { doors: 3 } }),
  e("Refrigeration", "prepcounter", "Pizza prep counter", 2000, 800, 1000, { opts: { doors: 3 } }),
  e("Refrigeration", "blastchiller", "Blast chiller 5 × GN 1/1", 750, 740, 850),
  e("Refrigeration", "icemaker", "Ice maker", 500, 600, 800),
  e("Refrigeration", "coldroom", "Cold room 2 × 2 m", 2000, 2000, 2200),

  // Preparation
  e("Preparation", "table", "Work table with undershelf", 1200, 700, 850),
  e("Preparation", "table", "Work table with undershelf", 1600, 700, 850),
  e("Preparation", "table", "Work table with undershelf", 2000, 700, 850),
  e("Preparation", "table", "Wall table with backsplash", 1400, 600, 850, { opts: { splash: 1 } }),
  e("Preparation", "cabinet", "Floor cabinet with doors", 1200, 700, 850, { opts: { doors: 2 } }),
  e("Preparation", "mixer", "Planetary mixer 40 L", 600, 800, 1300),
  e("Preparation", "appliance", "Vegetable cutter", 350, 300, 550, { z: 850 }),
  e("Preparation", "appliance", "Slicer", 500, 450, 400, { z: 850 }),

  // Sinks
  e("Sinks", "sink", "Sink unit 1 bowl", 1000, 700, 850, { opts: { bowls: 1, splash: 1 } }),
  e("Sinks", "sink", "Sink unit 2 bowls", 1400, 700, 850, { opts: { bowls: 2, splash: 1 } }),
  e("Sinks", "sink", "Pot wash sink", 1800, 700, 850, { opts: { bowls: 2, deep: 1, splash: 1 } }),
  e("Sinks", "handsink", "Hand wash basin", 400, 350, 300, { z: 600 }),

  // Dishwashing
  e("Dishwashing", "dishwasher", "Undercounter dishwasher", 600, 600, 820),
  e("Dishwashing", "hooddishwasher", "Hood-type dishwasher", 640, 740, 1450),
  e("Dishwashing", "sink", "Pre-wash table with sink", 1200, 750, 850, { opts: { bowls: 1, splash: 1 } }),
  e("Dishwashing", "table", "Clean dish table", 800, 750, 850, { opts: { splash: 1 } }),
  e("Dishwashing", "conveyor", "Rack conveyor dishwasher", 1800, 750, 1700),

  // Ventilation
  e("Ventilation", "hood", "Wall hood 2.0 m", 2000, 1000, 450, { z: 2000 }),
  e("Ventilation", "hood", "Wall hood 3.0 m", 3000, 1100, 450, { z: 2000 }),
  e("Ventilation", "hood", "Island hood 2.4 m", 2400, 1800, 450, { z: 2000, opts: { island: 1 } }),

  // Storage
  e("Storage", "rack", "Shelving rack 4 tiers", 1200, 500, 1800, { opts: { tiers: 4 } }),
  e("Storage", "rack", "Shelving rack 5 tiers", 1500, 600, 2000, { opts: { tiers: 5 } }),
  e("Storage", "shelf", "Wall shelf", 1200, 300, 40, { z: 1500 }),
  e("Storage", "wallcabinet", "Wall cabinet", 1200, 400, 650, { z: 1450, opts: { doors: 2 } }),

  // Service
  e("Service", "bainmarie", "Hot service counter", 1500, 700, 900),
  e("Service", "cabinet", "Heated cupboard", 1500, 700, 850, { opts: { doors: 2, heated: 1 } }),

  // Room & structure
  e("Room", "door", "Door 900", 900, 150, 2100),
  e("Room", "door", "Double door 1400", 1400, 150, 2100, { opts: { double: 1 } }),
  e("Room", "window", "Window 1200", 1200, 150, 1200, { z: 900 }),
  e("Room", "column", "Column 400 × 400", 400, 400, 3000),
  e("Room", "wall", "Partition wall", 2000, 100, 3000),
  e("Room", "drain", "Floor drain", 300, 300, 10),
  e("Room", "greasetrap", "Grease trap", 600, 400, 400),
];

// Colour of each category in the 2D plan (fill) and catalog chips.
export const CAT_COLORS = {
  Cooking: "#f4c7b8",
  Ovens: "#f2b8a0",
  Refrigeration: "#bcd8f2",
  Preparation: "#dfe3e8",
  Sinks: "#bfe6e0",
  Dishwashing: "#c9e3f7",
  Ventilation: "#e9e2f7",
  Storage: "#e6dccb",
  Service: "#f6e2b3",
  Room: "#d9d9d9",
};
