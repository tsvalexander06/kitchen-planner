# Kitchen Planner

A browser app for designing professional kitchens for clients. You get:

- **A 2D blueprint (top view)** with walls, doors and windows, every unit numbered, and dimension chains along each wall. When you select a unit, it shows the clearance to the nearest wall or unit in each direction.
- **A live 3D view** of the same layout (orbit, top and front views, and a "dollhouse" mode that hides the walls nearest the camera) for showing the client.
- **An equipment list with prices**, built from the units you place.
- **A blueprint sheet to print or save as PDF**: page 1 is the plan with a legend and title block, page 2 is three 3D views, and page 3 is the equipment list and quote.
- **An editable equipment catalog.** Import your products from a CSV or JSON file, add them by hand, and export them again.

There is no build step and no server code. It's plain HTML and JavaScript, with three.js included in `vendor/`.

## Using it

| Action | How |
|---|---|
| Add a unit | Click it in the left list, or drag it onto the plan |
| Move | Drag it on the plan. It snaps to walls, to the edges of other units and to the grid |
| Rotate | **R** (Shift+R rotates the other way) or the *Rotate* button |
| Exact position | Right panel: *From left wall* / *From top wall* (mm, measured to the unit's outer edge) |
| Wall-mounted units | Set *Mounting height* (hoods, shelves, salamanders…). They're drawn dashed on the plan |
| Duplicate / delete | **Ctrl+D** / **Del** |
| Nudge | Arrow keys: 10 mm, or 100 mm with Shift |
| Undo / redo | **Ctrl+Z** / **Ctrl+Y** |
| Room size | Click empty floor and edit it in the right panel |
| Doors and windows | Add them from the *Room* category. They attach to the nearest wall automatically |

A unit outlined in red overlaps another unit or sticks out of the room.

### Rooms that aren't rectangles

Click empty floor, then **📐 Custom room shape…** in the right panel (on a tablet: **✎ Edit**). Start at a corner and walk around the room **clockwise**. For each side, give its direction (→ ↓ ← ↑), its length in mm, and whether it's a **Wall** or **Open** (no wall, e.g. an opening into another room). The last side closes the outline by itself, and a live preview shows the result with dimensions.

- **Doors and windows** come from the *Room* category. They attach to the nearest wall of any shape, facing into the room.
- **Columns and partition walls** are also in *Room*. They can stand partly outside the room line.
- **Back to a plain rectangle** in the same window removes the custom shape.

### On a tablet or phone (e.g. Galaxy Z Fold)

On screens narrower than about 1280 px, and on touch screens, the screen shows only the **2D plan** or the **3D view**. Switch between them at the top right. Everything else is in the sidebar on the left:

| Icon | Opens |
|---|---|
| ＋ Add | Equipment catalog. Tap an item to add it, then drag it into place |
| ✎ Edit | The selected unit's size, position, price and notes. With nothing selected, it shows the room and project details |
| ☰ List | Equipment list with totals |
| ⋯ More | Projects, Blueprint / PDF, exports, catalog management, settings and backup |
| ↶ ↷ | Undo / redo |

Tap a unit to get a floating bar with **rotate, duplicate, edit and delete**. Pinch with two fingers to zoom the plan, and drag empty floor to pan. Tap empty floor to close the open panel. In 3D, drag to orbit and pinch to zoom.

## Loading your own equipment

Open **📦 Catalog → Import CSV / JSON**. In Excel, save the sheet as CSV. Semicolons, commas and decimal commas all work.

| column | required | notes |
|---|---|---|
| `name` | ✔ | |
| `width`, `depth`, `height` | ✔ | millimetres |
| `sku` | | used to update existing items on re-import |
| `category` | | groups the list (any text) |
| `type` | | picks the 3D model / 2D symbol. If it's empty, the type is guessed from the name (English and Bulgarian keywords) |
| `elevation` | | mounting height in mm (hoods, wall shelves) |
| `price` | | appears in the equipment list and quote |
| `url` | | link to the product page on your website |
| `image` | | picture URL for the catalog list |
| `options` | | e.g. `doors=2; burners=6; bowls=2; splash=1` |

Types: `range griddle grill fryer bainmarie wok neutral combi oven pizza salamander stand fridge counterfridge prepcounter blastchiller icemaker coldroom table cabinet appliance mixer sink handsink dishwasher hooddishwasher conveyor hood shelf wallcabinet rack door window column wall drain greasetrap`.

*Catalog → Download CSV template* gives you a sample file to start from.

## Where data is stored

Projects, the catalog and settings are saved in **this browser's local storage**. Nothing is sent anywhere. To move work between computers or colleagues:

- **Export → Project file (.json)** for one project, and **Projects → Import** to open it elsewhere
- **⚙ Settings → Download full backup / Restore backup** for everything at once

Put your company name, contact line and logo in **⚙ Settings**. They appear in the app and on the blueprint header.

## Hosting

Every push to `main` runs `.github/workflows/deploy-pages.yml`, which publishes the app at
`https://<owner>.github.io/kitchen-planner/`. You can also start it by hand under **Actions → Deploy Kitchen Planner to Pages → Run workflow**.

One-time setup: **Settings → Pages → Build and deployment → Source: GitHub Actions**.

Note that **GitHub Pages sites are public** to anyone who has the link, even if the repository is private, unless you use GitHub Enterprise Cloud with private Pages. The page tells search engines not to index it, and client data stays in each user's browser. Still, if the URL must be truly private, put it behind an access gate: Cloudflare Pages + Cloudflare Access (free for small teams), or Netlify with password protection.

To run it locally, serve the folder with any static server, for example `python3 -m http.server` in the repository folder, and open http://localhost:8000. ES modules don't load from `file://`.

## Editing walls on the plan

Click **🧱 Edit walls** above the 2D plan (or in the Room panel):

- **Drag a wall's grip** to push it in or out. Neighbouring walls stretch to follow, and a wall that runs straight on gets a step.
- **Drag a corner** to move it (it locks to right angles when it's close).
- **Tap a wall** to type its exact length, move it by a set amount, split it in two, or mark it *Open* (no wall).
- **Tap a corner** to type its position or remove it.
- The Room panel has **Floor, all sides ±** (grows or shrinks the whole floor) and **Wall height ±**.

Doors and windows move with their wall. Everything can be undone.

## Publishing

Every push to `main` redeploys the site. Pushes to any `claude/*` branch are merged into
`main` and published automatically (`.github/workflows/auto-publish.yml`), so changes go
live without merging a pull request.
