# Boxwright: technical design

How the [specification](SPECIFICATION.md) is implemented: architecture, data model, algorithms and delivery plan. Items marked **Open** still need a decision.

---

## 1. Key design choices

| # | Observation | Design consequence |
|---|---|---|
| 1 | The core promise is "I know my driver, I pick it in the bank". The bank must be large from day one, but republishing third-party data is legally uncertain. | The bank has three layers (section 11): a curated published set, a remote open-data source loaded by the browser, and the user's local imports. All three look identical in the driver picker. |
| 2 | Sealed, vented and passive-radiator loading are described by separate formulas. | **One lumped-element solver** (electrical + mechanical + acoustic, complex-valued) covers all three. A passive radiator is a vent with mass, compliance and losses. Less code, consistent results, comparison on one graph comes free. |
| 3 | "See what each parameter affects" is hard to build case by case. | Calculations form an explicit **dependency graph** of pure steps. A parameter's influence is read from the graph: highlight downstream nodes. |
| 4 | The scope is very large. | Lot 0 publishes a skeleton fast; lot 1 stays thin. The engine is split into packages testable without the UI. |
| 5 | Prices are volatile and not needed to pick a driver. | No prices in lot 1. Retailer links later; prices optional. |

---

## 2. Overview

```
┌───────────────────────── Browser (GitHub Pages, 100 % static) ──────────────────────────┐
│                                                                                          │
│  apps/web (React UI)                                                                     │
│   ├─ Step flow          ──►  Project store (single state, JSON) ◄── IndexedDB            │
│   ├─ 3D view (three.js)            │                                                     │
│   ├─ Charts (uPlot)                ▼                                                     │
│   └─ Exports                 Calculation pipeline (graph of pure, memoised steps)        │
│                                    │             │                │                      │
│                                    ▼             ▼                ▼                      │
│                             packages/engine  packages/geometry  packages/cutting (Worker)│
│                                                                                          │
│  Driver bank: data/drivers/*.json (published) + remote open data + local imports         │
└──────────────────────────────────────────────────────────────────────────────────────────┘
          ▲
          │ pull requests (reviewed)
┌─────────┴────────── GitHub Actions ─────────────┐
│  CI: lint, tests, build, deploy to Pages        │
│  Connectors (Node, rate-limited, manual/sched.) │
│   → open a PR, never commit directly            │
└─────────────────────────────────────────────────┘
```

Principles:

- **DOM-free engine**: `engine`, `geometry`, `cutting`, `drivers` are pure TypeScript, testable in Node, reusable (CLI, Docker, other UI).
- **SI units everywhere internally**; conversion only at display and import.
- **One data model** shared by 3D, calculations and cutting.
- **Display settings kept apart** from the computed project (transparency, camera, hidden panels): they never trigger a recomputation.

---

## 3. Tech stack

| Need | Choice | Why |
|---|---|---|
| Language | TypeScript, strict | Shared types between engine and UI |
| Monorepo | npm workspaces | Engine packages separate from the UI; nothing to install beyond Node |
| Build | Vite | Static output, native Web Workers, Pages base path |
| UI | React + Zustand | Decided; most mature 3D ecosystem (react-three-fiber) |
| 3D | three.js via @react-three/fiber + drei | Parametric geometry, raycasting for the context menu |
| Charts | uPlot | Small, fast, log axes, easy faded overlay |
| Schemas | Zod | One schema for projects, drivers, imports; usable error messages |
| Local storage | IndexedDB via `idb` | Projects, imported drivers, cached remote data |
| Tests | Vitest (+ Playwright for a few flows) | Same tool for engine and UI |
| Exports | pdf-lib, native SVG, small DXF R12 writer, CSV | No heavy dependency; DXF R12 is read by every CNC tool |
| i18n | English first, keys ready for other languages | French translation can be contributed later |

All listed dependencies are MIT, BSD or Apache-2.0: compatible with MIT.

---

## 4. Repository layout

```
boxwright/
├─ LICENSE                      # MIT (code)
├─ DATA_LICENSE.md              # CC-BY-4.0 (published driver data) + third-party data notes
├─ README.md / CONTRIBUTING.md
├─ apps/
│  └─ web/                      # UI, 3D, charts, exports
├─ packages/
│  ├─ units/                    # quantities, conversion, formatting
│  ├─ drivers/                  # driver schema, validators, importers, remote sources
│  ├─ engine/                   # acoustics: loading, baffle, crossover, room
│  ├─ geometry/                 # enclosure shapes, panels, placement, collisions
│  ├─ cutting/                  # sheet optimisation, cut order
│  └─ project/                  # project schema, migrations, calculation pipeline
├─ data/
│  ├─ drivers/<brand>/<model>.json
│  ├─ drivers/<brand>/<model>.frd|.zma
│  ├─ examples/                 # importer fixtures (see its README)
│  ├─ materials.json            # sheet materials and formats
│  └─ index.json                # generated at build time (fast search)
├─ connectors/                  # Node scripts, one per source (later lots)
├─ validation/                  # reference cases from WinISD / Hornresp / VituixCAD
└─ .github/workflows/           # ci.yml, deploy.yml, connectors.yml
```

---

## 5. Data model

### 5.1 Sourced value

Every driver value is traceable. Missing data is flagged, never invented.

```ts
type Sourced<T> = {
  value: T;
  unit: string;
  source: SourceId;            // key into the driver's `sources` map
  status: 'published' | 'derived' | 'estimated' | 'user' | 'conflict';
  alternatives?: { value: T; source: SourceId }[];
};
```

- `derived`: recomputed from other published values (Qts from Qes and Qms, Cms from Fs and Mms…). Exact, shown as derived.
- `estimated`: placeholder used **only for geometry** when a mechanical dimension is missing (e.g. cutout diameter from nominal size). Always shown with a warning and a "check the datasheet" prompt; never used for acoustics.

### 5.2 Driver

See `data/examples/synthetic-w165.driver.json` for a full example.

```ts
type Driver = {
  schemaVersion: 1;
  id: string;                        // "scanspeak/18w-8531g00"
  brand: string; model: string;
  kind: 'woofer' | 'midrange' | 'tweeter' | 'fullrange' | 'passive-radiator';
  license: string;                   // SPDX id, decides whether it may be published
  sources: Record<SourceId, { type; label; url?; retrievedAt? }>;
  ts: { fs, qts, qes, qms, vas, re, le, sd, xmax, bl, mms, cms: Sourced<number> };
  electrical: { zNominal, powerRms, sensitivity: Sourced<number> };
  mechanical: { outerDiameter, cutoutDiameter, depth, magnetDiameter, displacementVolume: Sourced<number> };
  curves?: { frd?: CurveRef; zma?: CurveRef };   // loaded on demand
  links?: { vendor: string; url: string; retrievedAt: string }[];   // lot 3, no prices required
};
```

Import checks (`packages/drivers`): units, `1/Qts = 1/Qes + 1/Qms`, `Fs = 1/(2π√(Mms·Cms))`, `Vas = ρc²·Sd²·Cms`, `Qes = 2π·Fs·Mms·Re/Bl²`, plausible ranges by size, disagreement between sources above a threshold → `conflict`.

### 5.3 Project

```ts
type Project = {
  schemaVersion: number;              // explicit migrations
  meta: { name, createdAt, updatedAt };
  context: { environment, room?, listening };
  targets: { splTarget, fLow, ampPower, maxVolume, priority };   // derived, editable
  ways: Way[];                        // 1 to 3 ways, each → driverId + count
  load: { kind: 'sealed' | 'vented' | 'passive-radiator'; params; placement };
  enclosure: { shape: ShapeId; shapeParams; material; thickness; joinery; bracing; damping; feet? };
  baffleLayout: { driverPositions; portPosition; edgeTreatment };
  crossover?: { mode: 'active' | 'passive'; filters };
  room?: { dims; t60 | absorption; speakers: Placement[]; listener };
  options: { battery?: BatteryOpts; waterproof?: WaterOpts };
  build: { stock: Sheet[]; method: CutMethod; kerf; margins; speakerCount };
};

type ViewState = { transparentPanels; hiddenPanels; isolated?; camera; exploded; section? };  // stored separately
```

---

## 6. Calculation pipeline

Each step is a pure function `(inputs) → outputs`, memoised on its inputs, declared as a graph:

```
context ─► targets ─┐
drivers ────────────┼─► loadRecommendation ─► boxVolume ─► enclosureGeometry ─► panels ─► cutPlan
                    │                             │               │                │
                    │                             ▼               ▼                ▼
                    │                       lowFreqResponse   baffleResponse    3D mesh
                    │                             └──────┬────────┘
crossover ──────────┴──────────────────────────────► systemResponse ─► roomResponse
```

What the graph gives:

- **Minimal recomputation**: changing the kerf only reruns `cutPlan`.
- **"What does this parameter affect?"**: hovering a field highlights downstream nodes, hence the curves and 3D elements involved. For Qts, the path visibly goes through `boxVolume`.
- **Faded previous curve**: each node keeps its previous output.
- **Reliability**: each curve carries a level (`ts-model`, `frd-measured`, `frd-plus-diffraction-model`, `statistical`), propagated through sums.
- Heavy steps (cutting, room level map) run in a Web Worker, debounced; the 3D follows live.

---

## 7. Acoustic engine

### 7.1 Low frequencies: one equivalent circuit

Lumped-element model solved in complex form, frequency by frequency (~200 log points, 10 Hz–20 kHz):

- Electrical: Re, Le as a semi-inductance (Leach / Wright: Z = K·(jω)^n with |Z| = ω·Le at 1 kHz, where datasheets measure it; n = 1 below 200 Hz, falling smoothly to 0.6 at 2 kHz). A pure inductor makes a full-range driver lose 15 dB between 1 and 8 kHz when its datasheet curve is flat; the semi-inductance about 9 dB, the rest being cone breakup and domes, which the model cannot see. Cable / crossover resistance.
- Mechanical: Mms, Cms, Rms, Bl.
- Acoustic: box compliance (Vb), leakage (Ql) and absorption (Qa) losses, then depending on the loading:
  - **sealed**: nothing more;
  - **vented**: acoustic mass of the vent (length + end corrections) + losses;
  - **passive radiator**: same branch with the radiator's Mms (+ added mass), Cms, Rms.

**Fibre fill** (Loading step, "Stuffing"). Wool or polyester makes the compression partly isothermal, so the box acts larger, and absorbs energy at the box resonance. The box compliance is taken on the apparent volume Vb × gain, with an absorption resistance from Qa in series with it. Light (walls lined): gain 1.04, Qa 40; medium (about half filled): 1.08, 20; heavy (filled, not packed): 1.15, 10. The tuning is kept, so the port is shortened for the apparent volume; the net volume shown stays the physical one. Checked on Zaph|Audio's ZRT (38 L, heavily stuffed, 30 Hz): the port comes out at 11.7 cm against 12.1 cm published, and the upper impedance peak of the woofer at 35 Ω measured sits between the medium (35 Ω) and heavy (29 Ω) models.

Outputs: SPL (complex sum of cone + vent / radiator), impedance, excursion, vent air speed, radiator excursion, group delay, maximum SPL limited by Xmax, power and vent speed. The specification's closed-form formulas are used to **initialise** the alignment and to explain it; the solver draws the curves.

The synthetic FRD/ZMA in `data/examples/` were generated from this model in free air / infinite baffle: the first engine test is to reproduce them.

### 7.2 Loading recommendation

1. Pre-sort by EBP (rule of thumb, shown as such).
2. For each loading, automatic alignment (sealed: Qtc 0.707 by default; vented: QB3/SBB4 depending on Qts; passive radiator: tuning + added mass, radiator picked from the bank or specified), constrained by `maxVolume`.
3. Score by the target priority (F3, max SPL at the target low frequency, volume) + penalties (vent does not fit, air speed > 17 m/s, radiator Xmax too small, radiator clearance too small).
4. Show the three curves and an explanation generated from the deciding criteria.

### 7.3 Passive radiator placement

- Placement is free: rear, bottom, sides, front. Default proposal: **rear**, then **bottom** if the rear panel is too small or the user wants the radiator fully hidden.
- Below the radiator's working range the wavelength is much larger than the box: position has almost no effect on the low-frequency response. It matters for clearance and installation.
- **Bottom**: feet are added to the model. Minimum clearance h ≥ D/4 + Xmax (D = radiator diameter), so the annular gap area (π·D·h) is not smaller than the radiator area. Feet appear in the 3D view and in the parts list.
- **Rear**: an installation note gives the same minimum distance to the wall.
- Two radiators mounted on opposite faces (both sides, or top and bottom) cancel each other's mechanical vibration: suggested when the user picks two.

### 7.4 Mid and high frequencies

- With an FRD: use it (assumed measured on an infinite or test baffle, shown).
- Without: rigid piston (directivity) + baffle model.
- Baffle step and diffraction: edge-diffraction model with secondary sources along the baffle outline (simplified Vanderkooy-type), attenuated by chamfer or round-over. Checked against VituixCAD's diffraction tool.

### 7.5 Multi-way and crossovers

- **Active**: biquads (Butterworth, Linkwitz-Riley, Bessel; orders 1–4), gain, polarity, delay.
- **Passive**: component network solved by complex nodal analysis on the **real ZMA** (or simulated impedance). Values snapped to E12/E24, shopping list.
- Complex sum of ways including acoustic-centre offsets at the listening point.

### 7.6 Room and outdoor

- Below Schroeder: modal sum for a rectangular room (point source and listener, damping from T60).
- Above: direct field + first-order image sources + statistical diffuse field.
- Multiple speakers: complex sum (5.0 / 5.1, subwoofer), level map on a horizontal plane at ear height.
- Outdoor: free field, distance decay, ground reflection.

### 7.7 Validation

`validation/`: 6–10 reference cases (sealed, vented, passive radiator, 2-way passive…) exported from WinISD / Hornresp / VituixCAD; tolerance tests (e.g. ±0.5 dB below 200 Hz, ±2 % on F3), run in CI.

---

## 8. Geometry and placement

### 8.1 Shape interface

```ts
interface EnclosureShape {
  id: ShapeId;
  internalVolume(params, thickness): number;
  solveForVolume(vNet, constraints): params;        // inverse: volume → dimensions
  panels(params, thickness, joinery): Panel[];      // 2D outline, thickness, bevel angles
  faces(params): Face[];                            // mountable faces (front, rear, bottom…)
  edges(params): Edge[];                            // for diffraction
  mesh(params): MeshDescription;                    // no three.js dependency
}
```

Lot 1: rectangle (dimensions only, no 3D yet). Later: slanted faces, portable format. Each new shape is one file implementing the interface.

### 8.2 Sizing

Target net volume → gross volume (+ drivers, vent / radiator, bracing, compartments, battery) → dimensions, under constraints:

- each face carrying a driver or radiator ≥ its cutout + 2 × margin;
- depth ≥ driver depth + magnet clearance, and ≥ vent length (folded if needed);
- ratios that limit standing waves (default 0.62 : 1 : 1.62, editable);
- dimensions can be locked by the user (e.g. fixed height): the solver adjusts the others;
- "fit the sheet" option: alternative proportions at constant volume.

### 8.3 Driver placement

Automatic initial layout: tweeter on top, minimum spacing, slight horizontal offset suggested, vent away from the woofer, radiator on the rear or bottom (section 7.3). Then free placement (fields or drag on the face). Simple 3D collision check (driver / magnet cylinders, vent, panels, bracing, feet).

---

## 9. Cutting

- Inputs: sheets (from `data/materials.json` or custom: L, W, thickness, quantity, grain), kerf, trimming margins, method, number of speakers.
- Parts: generated by `geometry.panels()` × number of speakers, sizes corrected for the joint type, rotation forbidden when grain matters.
- Algorithms:
  - **guillotine** (saws, store): guillotine heuristics (best area / shortest leftover, horizontal vs vertical first), several sort orders, then randomised local search within a time budget (~1 s in the worker);
  - **CNC**: free rectangle placement (MaxRects) with bit-diameter spacing, holes as contours.
- Grouping of identical settings (table saw) and cut order.
- Outputs: cut list, dimensioned plans per sheet, waste ratio, number of sheets, **maximum number of speakers** from the stock (binary search on the count).
- If it does not fit: alternative proportions at constant volume, effect shown on the curve (the dependency graph does this naturally).

### 9.1 Materials

`data/materials.json` lists density, common thicknesses, common retail sheet formats, grain, relative cost, acoustic suitability and notes. Defaults: MDF, birch plywood, poplar plywood, particle board, melamine board, glued laminated pine, three-layer spruce, OSB/3. The acoustic rating drives warnings (e.g. OSB on a midrange enclosure → suggest sealing and bracing), not prohibitions. Density feeds the speaker's mass, which matters for portable builds.

---

## 10. Interface

### 10.1 Layout

```
┌───────────────┬──────────────────────────────┬──────────────────────┐
│ Steps         │                              │  Charts              │
│ 1 Context     │        3D view               │  (SPL, Z, excursion, │
│ 2 Drivers     │                              │   vent speed…)       │
│ 3 Loading     │                              │  faded = previous    │
│ 4 Enclosure   ├──────────────────────────────┤                      │
│ 5 Crossover   │  Parameters of the current   │  reliability badge   │
│ 6 Room        │  step (hover → influence)    │                      │
│ 7 Cutting     │                              │  alerts              │
│ 8 Export      │                              │                      │
└───────────────┴──────────────────────────────┴──────────────────────┘
```

Mobile: tabs for 3D / charts / parameters; long press = context menu.

- **Theme**: System / Light / Dark switch in the header, remembered per browser (`localStorage`), applied before the first paint. Colours are CSS tokens redefined for each theme, charts included.
- **Step completion**: the step number turns into a filled badge (inverted colours) once the step is complete (`stepComplete` in `packages/project`): context fully answered, a driver with simulation-ready data, a loading chosen, a material and thickness chosen with a box that fits.

### 10.2 Driver picker (lot 1)

- Single search field: brand + model, fuzzy, instant (index built in memory).
- Filters: kind, nominal size, impedance, Fs, Qts, Vas.
- Each result shows its origin (published / open data / my imports) and a completeness badge (T/S complete, mechanical data missing, curves available).
- Picking a driver with missing values opens a short form for just those values, with the datasheet link if known.
- "Import a file" and "Enter manually" are always one click away.

### 10.5 Size preview before choosing the driver (lot 2)

Problem: the box size is only known once the driver is chosen, and can be far larger than wanted. The size has to be visible **before** the choice.

**Format in the context step.** A new question, "Format", with the target volume and example outside sizes (computed with the default proportions, panel thickness included, about 6 % added for the driver and port):

| Format | Net volume | Example outside size (W × H × D) | Typical drivers | Proportions |
|---|---|---|---|---|
| Portable | 1–6 L | 23 × 12 × 11 cm (1.5 L) to 34 × 16 × 15 cm (5 L) | 2–4″, passive radiators | Wide |
| Bookshelf | 5–20 L | 18 × 27 × 23 cm (6 L) to 23 × 36 × 29 cm (15 L) | 4–6.5″ | Bookshelf |
| Floor-standing | 20–60 L | 19 × 70 × 29 cm (25 L) to 24 × 93 × 38 cm (60 L) | 6.5–8″ | Tower |
| Party / PA | 30–120 L | 30 × 48 × 39 cm (40 L) to 42 × 68 × 55 cm (120 L) | 8–15″, high efficiency | Bookshelf |
| Subwoofer | 25–100 L | 35 cm cube (30 L) to 51 cm cube (100 L) | 10–15″ | Cube |
| No preference | — | — | all | Golden ratio |

The format sets, as editable defaults: the maximum volume target, the proportions preset, the priority (portable → compact) and the driver size filter of the picker. A small drawing next to each option shows the box beside a familiar object for scale (e.g. a 1.5 L bottle). The context step is complete only once a format is chosen.

**Estimate in the driver picker.** Each result shows, before it is picked:

- the net volume range it needs, from the smallest to the largest of its sealed, vented and passive-radiator alignments, computed without the volume limit (`recommend` in `packages/engine`);
- the matching approximate outside size, with the proportions of the format (`sizeRectangularBox`);
- a badge: *fits the format*, *larger than the format*, or *size unknown* (data incomplete).

Example: "≈ 9–16 L · about 23 × 36 × 29 cm · fits Bookshelf".

- **Size classes**: chips ≤ 4″, 5–6.5″, 8″, 10″ and more, from the nominal size, else from Sd. Combined with the format filter, sorted with fitting drivers first.
- **Boxdex drivers**: the index has no T/S values, so the visible results (at most 20 per search) are fetched on demand and cached in IndexedDB; the estimate appears as each one arrives. Already cached drivers show it at once. Never a bulk download.
- **After the choice**: if the chosen design is larger than the format, a warning on the loading and enclosure steps proposes the options: smaller driver, passive radiator, accept a higher Qtc, or another format.

Tests: volume range against `recommend`; badge logic at the range limits; no more than 20 remote fetches per search.

### 10.6 Build proposals (lot 2)

A second way in: describe the usage and the format first, then choose among complete builds instead of a bare driver.

**Flow.** Context (usage + format) → step 2 opens on **Suggested builds** when a format is chosen, with a second tab **I know my driver** (the search of section 10.2, with the size estimate of 10.5). Choosing a proposal fills the driver, the loading and its radiators or port in one go: steps 2 and 3 turn complete, and the user can still adjust everything afterwards.

**Proposal card.** Example: "Dayton RS150-8 + 2 × SB Acoustics SB13PFCR-00 · 9 L · F3 48 Hz · about 22 × 33 × 27 cm · radiators underneath, 45 mm feet". Each card shows the curve thumbnail, the reason it was chosen and the links to the datasheets and retailers.

**How proposals are built** (`packages/engine`, new `proposeBuilds`):

1. Candidates: drivers with complete data (curated set and the user's own drivers; not Boxdex, whose records lack mounting dimensions), whose size class suits the format.
2. For each driver, the three loadings with the volume capped by the format:
   - **sealed**: Qtc between 0.6 and 1.0 inside the volume, else rejected;
   - **vented**: port from `designVented`, rejected if it does not fit the box or exceeds the air-speed limit at the target power;
   - **passive radiator**: pairing with the radiators of the bank (1 or 2 units): the radiators must displace at least 1.5 × the driver (Sd·Xmax, 2 × preferred), reach the tuning with an added mass between 0 and the maximum allowed by the radiator, and fit on the chosen face (rear or bottom by default, section 7.3). The best pair is the one closest to 2 × displacement with the fewest units.
3. Score by the priority of the targets (deep bass, loudness, compact), as in section 7.2, with penalties for warnings. Show the 3 to 6 best, and at most two per driver so the list stays varied.
4. Nothing fits: say why (format too small for the bass target, not enough output…) and suggest relaxing one target.

Computed in a Web Worker: about 25 drivers × (3 loadings + radiator pairs) simulations, well under a second.

**Data this needs.** Proposals are only as good as the bank: the curated set must include passive radiators with Sd, Mms, Cms, Qms, Xmax, outer diameter and **maximum added mass** (new optional field `mechanical.maxAddedMass` in the driver schema, from the datasheet or the supplied weights), and mounting dimensions for every driver.

Tests: a known driver and radiator pair is proposed for the matching format; rejection rules (port too long, radiator too small, Qtc out of range); explanation when nothing fits.

### 10.7 3D-printed ports and response optimisation

**Port model** (`packages/engine`). A port can have flared mouths: a quarter-circle round-over of radius R_f at each end, tangent to the bore. For the tuning, a flared port counts as the straight bore of the same length with the usual end corrections (1.46 × the bore radius). Integrating M = ρ·∫dx/S(x) over the flare, as first done, asked for ports far too long: the flow does not fill the round-overs like a plane wave. On the Madisound MD38T (2" flared port, 38 L, 30 Hz, the box of Zaph|Audio's ZRT, whose impedance measurement confirms the tuning) it gave 17.6 cm against 12.1 cm published; the straight bore gives 14.0 cm, 11.7 cm with the box's heavy fill. Bends are assumed not to change the mass. The first pipe resonance c / (2·L_eff) is reported.

**Sizing.** Store tubes keep the common diameters and the 17 m/s limit. Printed ports try every bore from 20 to 120 mm in 5 mm steps, with R_f = 0.5 × the bore radius by default and a 20 m/s limit at the bore (flared mouths are much quieter than square-cut tubes: rule of thumb). They may be longer than the box: the route check decides.

**Route** (`packages/geometry`, `planPortRoute`). From the flange on the front, in order of preference:

1. straight, if the inner mouth keeps at least one mouth diameter of free air (20 mm minimum) in front of the back wall;
2. one 90° bend (L) up, down, left or right, the first leg as long as the depth allows;
3. two bends (U), coming back towards the front.

Bend radius on the centreline: one outer diameter of the tube. Every route is sampled and rejected if the tube touches a wall or the driver (seen as a cylinder of the cutout diameter, as deep as the driver). The baffle hole is sized for the tube.

**Printable mesh** (`portMesh`, `toStl`). The tube is swept along the route with rotation-minimising frames: inner and outer surfaces, end annuli, an 8 mm × 3 mm flange glued on the outside of the baffle; wall 2.4 mm by default. The mesh is watertight (tested). Binary STL in millimetres, flange on the build plate. Above a 250 mm build height, `printParts` cuts the first straight leg and gives the first part a 12 mm socket (0.2 mm clearance) the second slides into. The 3D view shows the same mesh.

**Optimiser** (`optimiseVentedTuning`, `optimisePort`). A grid of net volumes (up to the format limit) and tunings (0.45 to 1.8 × Fs) is simulated with the full model; designs with a bass bump above 0.5 dB are rejected and the rest ranked by F3, then by volume. The best ones are sized and checked with the whole project calculation (air speed, length, route) until one can be built. With the RS150-8 in a bookshelf format: 20 L tuned to 41 Hz, F3 44 Hz, against 11.4 L and 56 Hz for the rule-of-thumb alignment.

### 10.8 Filters for one driver

A "Filters" step (between Enclosure and Cutting) shapes the response of the chosen design. The wanted shape is flat, minus the part of the baffle step left on purpose for the placement (near a wall: half compensated, the wall gives the rest back; free-standing: fully compensated), with a Butterworth roll-off at the target F3 (order 2 sealed, 4 vented or radiator). Filters work only up to the piston limit: above it the T/S model knows nothing and the filters are held flat (treble correction needs FRD measurements, lot 3).

**Digital** (`fitEq`, `packages/engine/src/filters.ts`). RBJ biquads, evaluated as the DSP runs them at its sample rate. A fixed 2nd-order high-pass (vented and radiator boxes: 0.8 × Fb at most) is part of the target, so the EQ never undoes it; it does not count in the adjustable bands. Each band is placed where the error is largest (peak, low shelf or high shelf), then all bands are refined together by coordinate descent, with a penalty above the largest boost and a flatness constraint from the piston limit to 20 kHz. Values are rounded to what DSP tools accept (1 Hz, 0.1 dB, 0.01 Q); the preamp is the opposite of the highest EQ gain. Output: a table, the biquad coefficients, and an Equalizer APO / REW text file. Below the natural F3 the EQ acts only if a lower target F3 is asked; the excursion at full power is then checked against Xmax.

**Analog** (`designBsc`, `designZobel`). A coil in parallel with a resistor, in series with the driver (baffle step), and a Zobel across the driver (1.25 × Re, Le / R²). Only stock values are tried: E12 resistors 1–47 Ω, stock coils 0.1–10 mH (18 AWG, DC resistance from the part catalogue: 0.50 Ω × mH^0.59 air core, 0.22 Ω × mH^0.6 iron core, CUSTOM_CROSSOVER.md section 4), film capacitors. Every coil/resistor pair is simulated with the driver's complex impedance; the flattest wins, with a small cost per dB lost and per mH of coil. A network that improves the spread by less than 0.25 dB is not proposed. The resistor rating is half the worst-case dissipation at full amplifier power.

**Electronics.** Outside the box, or inside: the board volume (0.4 L DSP amplifier, 0.15 L network by default, editable) is added to the gross volume so the net volume is kept. Guidance covers the sealed back plate, connections kept outside (power, input, DSP programming port) and network placement.

**Port output.** The port (or radiator) is summed in the simulated response, so the filters correct cone + port together. Its pipe resonance is outside the lumped model: damping, not EQ.

**Measured or modelled.** With the driver's FRD imported (Drivers step), the filters are fitted on the measurement (joined to the box simulation in the bass, baffle included) over the whole band, up to 16 kHz or the end of the FRD, with its ZMA for a passive network: the flattest result the filter can give. With the model alone they stop at the piston limit and say why: above it the model underestimates the treble of most drivers, and correcting that guess would make the real speaker bright. A user-chosen target curve is planned.

**Curves.** With filters, the Response chart shows the filtered curve, the curve without filters and the **expected** curve (dotted), on a closer scale (33 dB instead of 45). A **Filters** tab shows the filter itself (EQ or network gain) over a wide translucent band, the correction needed (expected minus unfiltered): where they overlap, the filter does its job. Multi-way: the Response chart adds the expected sum and each driver alone (without crossover); the Filters tab shows, per way, the electrical filter, the acoustic result and the target slope, 0 dB at the reference level.

### 10.9 Multi-way (lot 3, first part)

**Ways.** The main driver keeps its role (it sets the loading and the box); a tweeter and optionally a midrange are added in the Drivers step, from the bank (three curated tweeters: Dayton ND25FA-4, DC28F-8, SB Acoustics SB26STAC-C000-4) or the user's imports. They are stacked on the front, top first, right above the woofer (ways close together lobe less). The box keeps its net volume: front drivers add their displacement, a midrange its closed chamber (Qtc 0.707, 0.5–4 L).

**Responses.** The analysis grid runs from 10 Hz to 20 kHz, 24 points per octave. Per way: the box simulation (woofer), a closed chamber (midrange), or the datasheet model of a closed-back tweeter (sensitivity at 2.83 V and a 2nd-order high-pass at Fs, Q = Qts; impedance from Re, Le, Qms, Qes), because few tweeters publish Mms or Bl. An imported FRD replaces the model above a splice frequency (woofer 300 Hz, midrange 200 Hz, tweeter 1.3 × the first FRD point and at least 300 Hz), blended over ±1/3 octave; the model is shifted to the measured level. Baffle diffraction is computed at each driver's own position. Phase is rebuilt as minimum phase (real cepstrum, 65 536 points at 96 kHz), since manufacturer FRD phases carry unknown time offsets; the acoustic centre depth of each driver (cone: 0.35 × its depth, dome: 3 mm, editable) restores the timing. ZMA files replace the simulated impedance. An FRD is taken as measured on a large baffle (the manufacturer's usual curve) and gets the diffraction of its position; one measured in this box (`frdBaffle: 'in-box'`, e.g. a builder's own measurement) already holds it, so the baffle correction is taken out of it before the splice. With Zaph|Audio's in-box curves of the ZRT and his crossover, the sum matches his measurement within ±0.8 dB (200 Hz–15 kHz) and ±0.15 dB (30–200 Hz); with the models alone, ±1.8 dB.

**Expected curve and levels.** As for one driver, the placement sets the share of the baffle step left in (near a wall: half, free-standing: none); the expected sum is the reference level, plus that share of the smoothed baffle step at the woofer's position, plus the box roll-off (Butterworth at the box F3, order 2 sealed, 4 vented or radiator). Active: the reference is the woofer just below the first crossover point, and the DSP EQ (below) lifts the woofer to it. Passive: a network can only take level away, so the reference is the woofer's level just above the box roll-off, and everything else is brought down to it.

**Active crossover.** Analog prototypes: Butterworth 1–4, Linkwitz-Riley 2 and 4, Bessel 2–4 (−3 dB at the corner). Default points: woofer → tweeter at max(2.2 × Fs of the tweeter, 1.5 kHz), at most 2.5 × the woofer piston limit; woofer → midrange at 0.4 × the woofer piston limit, between 250 and 500 Hz; LR4. Levels are matched to the woofer below the first point (0.5 dB steps); when the user has not chosen, each way's polarity is the one that sums flatter over two octaves around its crossover. The sum is complex, at a listening point on the tweeter axis (2 m by default), with each driver's path difference. A dip of more than 6 dB near a crossover point is reported. Output: curves of each way and the sum, a text file of DSP settings, the PDF.

**DSP EQ per output.** Each DSP output gets up to N parametric bands (`eqBands`, 0–10, default 5; at most +6 dB of boost, `eqBoost`), fitted to what its way should give: the expected curve through its crossover filters, at its automatic level (a level the user sets stays on top). Fit range: 1.5 × F3 (woofer) or the high-pass / 1.5, up to the low-pass × 1.5, and never above what the curve can be trusted (the piston limit without an FRD), where the EQ stays flat; the stop bands down to the high-pass / 4 and up to the low-pass × 4 count 0.3 so no band boosts what a filter cuts. Ways overlap around their points, so a way matching its own target can still worsen the sum: every combination of the fitted EQs (on or off per output) and of the polarities left to the tool is summed, and the one closest to the expected curve (150 Hz–15 kHz) is kept. On the PC83-4 + DC28F-8 build (models, no FRD): ±1.78 dB without EQ, ±1.40 dB with 5 bands (woofer only; the tweeter model has nothing to correct). The Filters step shows each output as a DSP chain (crossover, EQ bands with frequency, gain and Q, gain, delay, polarity, biquad coefficients at 48 kHz) and a **wiring** card: source → DSP (outputs 1…N left, N+1…2N right) → one amplifier channel per output → one driver per channel, with each channel's load and the driver's power rating. Drivers of different impedances are fine in active (each channel sees only its driver): every channel must be rated for its driver's impedance, and the levels come from the DSP gains.

**Still to come in lot 3**: VituixCAD / WinISD importers, retailer links in the web app (the first connector, Soundimports, works through the MCP server: section 11.4).

### 10.10 Driver pairing

Any driver can be chosen first, a tweeter included (picked from the search list, it starts a 2-way); the Ways card then ranks the bank's partners for the free roles, both ways round, and shows the score of each chosen pair with what decided it. Main-driver suggestions respect the format's size and leave out full-range drivers under 4″.

`pairScore(low, high, role)` rates two neighbouring ways from datasheet values, out of 100:

| Check | Rule | Points |
|---|---|---|
| Crossover window | lower driver up to c / cone diameter (it starts to beam), upper driver from 2 × Fs (tweeter) or 2 × its closed-chamber resonance, at least 200 Hz (midrange) | 40 for an octave or more; no window caps the score at 40 (poor), under 0.3 octave at 64 |
| Sensitivity at 2.83 V | upper driver 0 to +6 dB above the lower one (a passive network can only lose level) | 30, less beyond +6 dB, nothing at −4.5 dB |
| Spacing | centre-to-centre distance below the wavelength at the crossover | 15 |
| Power | upper driver rated at least a quarter of the lower one | 15 |

Grades: excellent ≥ 80, good ≥ 65, fair ≥ 45, poor below. The suggested crossover is the geometric middle of the window (midrange: near its bottom, at least 250 Hz); it is also the default crossover frequency. A midrange is scored against both its neighbours and keeps the weaker pair. Sensitivity comes from the datasheet (1 W figures converted to 2.83 V) or from the T/S efficiency. Different impedances are noted, not penalised.

### 10.11 Passive crossovers

Each way gets a ladder network between the amplifier and its driver (`designPassiveWay`, `packages/engine/src/passive-crossover.ts`): high-pass section (series C, shunt L…), low-pass section (series L, shunt C…), an L-pad when the driver is louder than the target, a baffle step cell (coil ∥ resistor in series) on the woofer, and a Zobel across the woofer. The ladder is solved from the load back to the amplifier with the driver's **complex** impedance: the ZMA (its phase, or minimum phase rebuilt from its magnitude: an impedance is minimum phase), else the model.

The values are fitted to the **acoustic** target of the way: its level times the chosen slope (Butterworth, Linkwitz-Riley or Bessel, 1st to 4th order; 12 dB/oct by default in passive), so the driver's own roll-off is part of the result. Fit: Butterworth ladder prototypes for the driver's impedance at the crossover as three starting points, coordinate descent on log values (the two octaves around each crossover count three times; the way's load must not fall below 80 % of the driver's own minimum), then every value is snapped to a stock part (E12 resistors from 0.47 Ω, stock coils 0.1–10 mH, film capacitors 0.1–100 µF) and its stock neighbours are tried. A cell that improves the fit by less than 0.1 dB is removed. Last, every part may move to a neighbouring stock value if the **sum** of the ways gets flatter between 3 × Fs of the woofer and 15 kHz. The level reference is the woofer's level just above the box roll-off (section 10.9), and the targets include the share of the baffle step the placement leaves in; the level offset per way shifts a target. No L-pad on a woofer. The final pass aims at the expected curve, chooses the polarity first, and refuses any change that would take a branch's load below 90 % of its driver's lowest impedance.

Outputs: one schematic and parts list per way (L1, C1, R1… numbered across the speaker; coils with their typical resistance), the polarity to wire, the impedance the amplifier sees (sum of the branches, with a warning under 3.2 Ω), a text parts list and the PDF. With RS150-8 + SB26STAC-C000-4 (models, no FRD) the 12 dB/oct sum stays within ±2 dB from 150 Hz to 15 kHz.

The fitted ladder is then converted to a netlist (`ladderToNetlist`) and every passive way, ready-made boards included, is simulated by nodal analysis (`solveNetlist`, `packages/engine/src/netlist.ts`): the same response and impedance as the ladder solver, within 0.01 dB. Hand-edited networks (netlist, part catalogue, target profiles, snapshots) are specified in [CUSTOM_CROSSOVER.md](CUSTOM_CROSSOVER.md).

### 10.11.1 Fewer, cheaper parts

**Goal.** *Precision* (default) fits as closely as stock parts allow; *Cost* trades a little accuracy for fewer, cheaper parts. Both rank designs by fit + weight × price, with typical retail prices (10 W cement resistor about 1 €, film capacitor 0.8 € + 0.15 €/µF, 18 AWG coil 3 € + 3.5 €/mH on air or 1.2 €/mH on iron): 0.01 dB per € in precision, only to choose between equally good designs (a 10 mH coil doing a resistor's work never wins), 0.08 dB per € in cost.

**Cost goal.** E6 values only (the ones every shop has), coils of 1 mH and more on an iron core, and the electrical order may be one lower than the target on each side (the driver's own roll-off doing the rest).

**Pruning, both goals.** After the fit, every part is tried out (a series part shorted, a shunt part left out); it goes when the fit worsens by 0.15 dB at most (precision), or when the trade-off improves without losing more than 1 dB (cost). The final pass over the whole speaker uses the same values and weights.

**Drawing.** One schematic for the whole speaker: the amplifier's + and − on the left, each way a branch in parallel, parts with their usual symbols (resistor zigzag, coil loops, capacitor plates; a coil ∥ resistor cell as two branches), each driver with its polarity. One parts list numbered across the speaker, with price per part and the total. On the PC83-4 + DC28F-8 build (LR2 at 3 kHz): precision 10 parts, about 29 €, 0.54 dB RMS from the expected curve; cost 9 parts, about 18 €, 0.58 dB.

### 10.14 Impedance of the finished speaker

**Target.** Chosen in the Context step: the main driver's rating (default), or 4, 6 or 8 Ω. IEC 60268-5 lets a rated impedance dip to 80 % of its value, not lower: a 4 Ω speaker stays at 3.2 Ω or more, which an amplifier rated for 4 Ω drives.

**Passive crossovers** keep that floor: each branch is fitted with it (and never below 90 % of its own driver's minimum), and the final pass over the whole speaker penalises any dip of the parallel branches below it. A passive network cannot raise a woofer's impedance without burning power in a series resistor: when the target is above the woofer's rating, the crossover keeps the woofer's and says so. On the PC83-4 + DC28F-8 build, the lowest point went from 3.3 Ω to 3.9 Ω (precision) and 4.2 Ω (cost) for the same accuracy; RS150-8 + SB26STAC-C000-4, from 2.4–2.9 Ω to 6.4 Ω (8 Ω rated).

**Report.** The Filters step and the PDF give the rating the finished speaker can carry (the largest of 2, 4, 6, 8, 16 Ω its lowest point allows, 0.05 Ω of tolerance) and where its lowest point is, between 20 Hz and 20 kHz: through the passive crossover, through a single-driver network, or the driver in its box. With an active crossover each driver is on its own amplifier channel, at its own rating.

### 10.15 Part tolerances and ready-made boards

**Tolerance.** For every part of a calculated passive crossover, each stock tolerance is tried from the loosest (±10 %, ±5 %, ±2 %, ±1 %): the part is moved to both ends and the sum recomputed; the loosest that keeps the sum within 0.5 dB of the nominal design (150 Hz – 15 kHz) is the one to buy. Shown in both parts lists (the shopping list takes the tightest of a group), the text export and the PDF. On the PC83-4 + DC28F-8 build, the tweeter's series capacitor needs ±5 %, the rest ±10 %.

**Ready-made boards.** Dayton Audio XO2W (2, 2.5, 3, 3.5, 4.5 kHz; Linkwitz-Riley 12 dB/oct; tweeter section 8 Ω, woofer 4 or 8 Ω), Visaton HW 2/70 NG (3 kHz, 12 dB/oct, 4 or 8 Ω), Monacor DN-20 (2 kHz, 12 dB/oct, 8 Ω), Visaton HW 3/120 NG (3 ways, 800 Hz / 5 kHz, 12 dB/oct, 4 or 8 Ω), from the makers' and retailers' pages. Their part values are not published: each is modelled as what it is, a textbook second-order network for a resistive load at its rating (Q 0.5 for Linkwitz-Riley, 0.707 where the alignment is not published and Butterworth is assumed), the section's rating closest to the driver's, and simulated with the real drivers' impedance. A board is chosen in the Filters step instead of the calculated network (its points replace the user's), and **Compare with ready-made boards** ranks the calculated network and every board with as many ways by their deviation from the expected curve.

**Level of a board.** Boards have no level adjustment, so a way louder than the woofer (most tweeters) would stay several dB too loud. Every way above the woofer gets an **L-pad after the board** (series resistor to the driver, shunt resistor across it) when its mean level in its band (1.5 × its high-pass point up to its low-pass point / 1.5, or 16 kHz) exceeds the expected curve by 1 dB or more: the ideal pair for the section rating is computed, then the 5 × 5 neighbouring stock resistors (and series-only) are simulated with the board and the driver, and the pair closest to the target level wins, unless the load the board sees drops below 80 % of its rating. The parts list then shows only these resistors (the board is bought whole). On the PC83-4 + DC28F-8 build: calculated ±0.5 dB (worst 1.8 dB); best board XO2W-2K with its pad (3.3 Ω series, 22 Ω shunt) ±1.25 dB (worst 2.7 dB), against ±2.3 dB without the pad. Boards still have no baffle step cell.

### 10.16 MCP server

`apps/mcp` exposes the calculations as [Model Context Protocol](https://modelcontextprotocol.io) tools over stdio, so an assistant can search the bank, pair drivers, design, analyse and adjust a speaker, import measurements, compare crossovers and save a project. It runs the TypeScript sources directly with Node's type stripping (no build) and shares every package with the web app, so its numbers are the app's. Projects are exchanged as `.boxwright.json` objects; summaries give the loading, box, port route, response at a few frequencies, filters or crossover (parts with tolerances and prices), the deviation from the expected curve and the speaker's impedance. The repository's `.mcp.json` registers it for Claude Code; `apps/mcp/README.md` lists the tools and the setup for other clients.

### 10.17 Amplifier power

`amplifierPower` (`packages/project/src/amplifier.ts`) turns the target level into a power per amplifier channel. The target is an **average** music level at the listener (Context targets, editable in the Filters step too): a pair adds 3 dB, a room 3 dB of reverberant field at the listening distance (none outdoors), so one speaker must give, at 1 m in free field, target − 3 − 3 + 20·log10(distance). The input voltage follows from the speaker's sensitivity as built (2.83 V / 1 m: the expected curve's reference with a crossover, the filtered level in the flat part of the band for one driver). **Active**: each output needs the voltage of its loudest point in its band (crossover, EQ boosts and gain), into its driver's rated impedance: one channel per driver; the tweeter figure is a worst case. **Passive** (crossover or one-driver filter) and no filter: one channel per speaker at the input voltage, into the speaker's rating; the network's losses are in the lower sensitivity. **DSP filters** on one driver: the largest boost of the EQ raises the voltage. Music peaks are taken 10 dB above the average (6 dB for party, compressed music). The rating to look for is the first common amplifier rating (5 W … 1 kW) above the peak power, capped at twice the driver's RMS rating (said so when it is). Notes: the average level the driver's rating allows when below the target (a bigger amplifier would not help), the power an EQ boost costs, a load that dips under 70 % of its rating. **Compare** runs the same speaker with each kind of filtering (active / passive crossover; no filter / DSP / passive filter) and lists channels and total power. On the PC83-4 + DC28F-8 build at 92 dB, 2 m, indoors: passive 13 W average, 135 W peaks, 60 W into 4 Ω per speaker (capped: twice the woofer's 30 W); active woofer 60 W into 4 Ω (its baffle step EQ costs 1.7 ×) and tweeter 25 W into 8 Ω. The MCP summary carries the same figures.

### 10.18 Amplification layouts

**Channel plan.** Every computed speaker carries its `layout` and its `channels`: one entry per amplifier channel of one speaker, with the ways it drives, whether a passive network sits between, the impedance the channel sees, and the DSP output feeding it (filters, EQ, gain, delay, polarity, transfer). The amplifier power (section 10.17), the DSP output tables, the wiring diagram and the text export all read it. Outputs and channels are numbered 1…N for the left speaker, N+1…2N for the right.

**Layouts Boxwright computes.**

- **Fully active** (`mode: 'active'`): one DSP output and one amplifier channel per driver (section 10.9).
- **Passive** (`mode: 'passive'`): the drivers in parallel on one channel, each behind its network: this *is* how several drivers share one channel.
- **DSP in front of the passive crossover** (`dspEq`: number of EQ bands): one DSP output per speaker. The level reference becomes the active one (the DSP may lift the bass), the woofer gets no baffle step cell by default (the DSP corrects the step without losing sensitivity), the networks are fitted as usual, then EQ bands (at most `eqBoost`, default +6 dB) are fitted on the **sum** against the expected curve, from 1.5 × F3 up to 15 kHz or the tweeter's piston limit without an FRD, and applied to every way. Part tolerances are judged with the EQ in place. On the PC83-4 + DC28F-8 build: ±0.53 dB → ±0.33 dB, sensitivity 83.7 → 84.9 dB.
- **Bi-amp** (`biamp`, three ways only): the woofer on its own DSP output (low-pass and EQ in the DSP, no network), the midrange and tweeter on a second channel through a passive crossover; the midrange's high-pass is a DSP filter on that second output, so its network only does the low-pass (fitted on the midrange response through the DSP high-pass). 2 channels per speaker, 4 DSP outputs for a pair: a 2 × 4 DSP. On an RS180-8 + PC83-8 + DC28F-8 test: ±0.84 dB against ±1.04 dB passive.

**Other layouts, judged per project** (`wiringOptions`, Wiring options card, MCP `wiring_options`), with DSP outputs, channels, hardware that fits, pros and cons:

- *Woofer and tweeter straight in series or parallel on one channel, no filter*: **not possible**. The tweeter gets the whole band (resonance near its Fs: bass destroys it); in series the drivers share the voltage by their impedances at every frequency (4 Ω + 8 Ω: 67 % on the tweeter), in parallel the load drops (4 ∥ 8 = 2.7 Ω).
- *Series crossover* (drivers in series, a capacitor across the woofer, a coil across the tweeter): conditional, not computed. First order only, needs equal impedances, drivers interact, and it uses the same single channel as the parallel passive crossover: no channel saved.
- *Full-range unfiltered with a tweeter on a capacitor* (main driver of kind full-range, two ways): conditional; the cost-optimised passive crossover is the closest computed design.
- *Two identical drivers on one channel* (dual woofer, MTM): parallel halves the load and gives +6 dB at the same voltage (3 dB from the doubled power), series doubles the load and keeps one driver's level. Not modelled yet (one driver per way).
- *Mono bass* (left and right woofers on one channel): only for a woofer crossed below ~120 Hz (2.1); otherwise not possible, the woofer carries the stereo image.
- *One DSP amplifier board per speaker*: same channels, self-contained speakers (Electronics inside the box).
- *Bridged amplifier channels*: about 4 × the power into 2 × the minimum impedance; reduces amplifier channels, not DSP outputs; most need 8 Ω or more.

### 10.12 Separating the drivers

**What needs a chamber.** A driver with an **open back** (a cone basket, a ribbon) facing the woofer's box is pushed by the woofer's pressure: modulation, distortion, and a response the model does not predict. A **closed back** carries its own chamber. The driver record has `back: 'closed' | 'open'`; unknown, tweeters are assumed closed (most domes; a note says so) and cones open. Two woofers playing the same bass share the box.

- **Tweeter**: nothing to build if closed back; open back, a warning (own small sealed chamber, never the woofer's box nor the midrange chamber).
- **Midrange**: open back, it gets a closed chamber; closed back, nothing (simulated on an infinite baffle, as measured).
- **Passive crossover**: may stay in the woofer's box, firmly fixed.

**Midrange chamber** (`planChamber`, `packages/geometry/src/chamber.ts`). Volume asked: the user's, else Qtc 0.707 from the midrange's T/S, 0.5–4 L. Two styles:

- *Partition* (default): a full-width shelf right under the midrange frame (the layout leaves one panel thickness + 15 mm between midrange and woofer), and a back wall when the chamber stops short of the box back. Depth = volume ÷ (inner width × height), never less than the deepest driver in it + 2 cm (the tweeter above shares the chamber); the driver bodies inside are subtracted from the air volume. The two panels join the cut list and the 3D view; the shelf is the ceiling of the woofer's compartment for the port route.
- *Pipe*: the smallest common PVC drain pipe (75–200 mm, 3 mm walls) whose bore clears the midrange cutout by 4 mm, glued behind the cutout and closed by a cap; refused if longer than the box is deep or touching the woofer.

The box is sized with the chamber's real displacement (air + walls), planned again until it settles, so the woofer keeps its net volume. The midrange is simulated in the chamber's real air volume. Its first standing wave (c / 2 × its longest inner dimension) is compared with the midrange band: inside it, fill the chamber loosely with wool; outside, line its walls.

**Assembly.** The PDF gets an "Assembly and sealing" list: glued and sealed joints, sealed cable holes and terminal cup, damping (fill for sealed boxes, walls only for vented and radiator boxes), the chamber (shelf and back wall glued and sealed, or the pipe and its cap), the electronics plate gasket, and the open-back tweeter warning.

### 10.13 Placement on the faces and port routes

**One model for every view.** The front and side drawing of the Enclosure step and the 3D view read the same layout: every driver where it really is (tweeter, midrange, woofer, with the user's offset), the midrange chamber, the port along its route (seen through, on both views), radiators and feet. The side view looks at the right side, front on the left.

**Faces** (`packages/geometry/src/faces.ts`). Face coordinates are those of the panel holes: front and back u = x, v from the top; sides u = z, v from the top; bottom u = x, v = z. `facePoint`, `faceNormal` and `faceAxes` turn them into box coordinates.

**Obstacles.** Inside the box, ports and radiators must keep clear of the drivers (cylinders as wide as their cutout, as deep as the driver), the midrange chamber (the box above its shelf and in front of its back wall) or its pipe.

**Placement** (`placeOnFace`), the same rule for ports and radiators: inside the face's inner area with a 12 mm margin, clear of the drivers on the front, with the back of the item opening into free air (never into the midrange chamber), items lined up along the longer side of the face (or across it when they do not fit), as close as possible to an aim: radiators centred, ports low on the front, back and sides, centred underneath.

**Port route** (`planPortRoute`). From its face inwards, the simplest route that fits: straight, one 90° bend (L), then two (U back towards its face, or Z sideways and on), trying several first-leg lengths; every route keeps clear of walls and obstacles and leaves one mouth diameter of free air (20 mm at least) in front of the inner mouth. Store tubes bend with 90° elbows (the parts list gives the tube lengths to cut), printed ports with their own bends; both are drawn from the same mesh in 3D. Printed parts are turned flange-down for the STL, whatever their face.

**Port face.** Automatic: each face in the radiator's order (back, bottom, sides, then front) and several starting points on it are tried; the route with the fewest bends wins, the earlier face among equals. It can be forced in the Loading step. A port underneath gets feet (a quarter of its outer diameter + 1 cm); a port at the back comes with the distance to keep from the wall.

### 10.3 3D view (lot 2)

- Mesh rebuilt from the model at each geometry change; `ViewState` reapplied by stable panel id (`front`, `back`, `left`…), so transparency survives recomputation.
- Right click / long press on a panel (raycasting): make transparent / opaque, hide, isolate, "Show all".
- Exploded, section and dimension views. Temporary highlight of changed elements. Visual alerts (collision in red, vent sticking out, radiator clearance).
- Drivers drawn simply (ring + cone + cylindrical magnet, real dimensions). Feet drawn when a radiator is on the bottom.

### 10.4 Projects

IndexedDB, project list, duplicate, compare (two projects overlaid on the charts), export / import `.boxwright.json`. Optional sharing by URL (compressed project in the `#` fragment, no server).

---

## 11. Driver bank

### 11.1 Three layers

| Layer | Content | Stored | Licence |
|---|---|---|---|
| **Published** | Curated drivers, one reviewed file each, with datasheet link and mechanical data | `data/drivers/` in the repo | CC-BY-4.0 (ours) |
| **Remote open data** | Large third-party open dataset, fetched by the browser, cached in IndexedDB | Not in the repo | The source's own licence |
| **Local** | User imports (files, manual entry) | User's IndexedDB only | Not published |

All three are merged in the picker. A local or remote driver can be "promoted" to the published set through a pull request that adds the missing provenance.

### 11.2 Importers (lot 1)

| Format | Status |
|---|---|
| Boxwright native JSON | Lot 1 (reference format) |
| CSV with units in column names | Lot 1 |
| FRD / ZMA text curves | Lot 1 |
| Boxdex JSON | Lot 1 if the remote layer is approved (section 11.3) |
| VituixCAD `VituixCAD_drivers.txt`, WinISD `.wdr`, Hornresp driver files | Lot 1 or 2, written against real exported files (formats are not publicly documented) |

Fixtures in `data/examples/`, including error cases (missing values, inconsistent Q).

### 11.3 Remote open source: Boxdex — **Decided: option A**

[Boxdex](https://github.com/blamas/boxdex) is an open project with about 5,900 driver files (one JSON per driver, T/S parameters, nominal size, power, sensitivity), declared **CC0-1.0** for the driver data, active as of December 2026.

Caveats, from its own documentation:

- most entries come from third-party parameter aggregators; provenance is "uneven and mostly unrecorded", and several hundred entries have no source link;
- no mechanical data (cutout diameter, depth), no FRD / ZMA.

CC0 means Boxdex waives its own rights, but it cannot waive the rights of the aggregators it copied from. In the EU, the maker of a database has a specific right (sui generis database right) against the extraction of a substantial part of it, even when each value is a plain fact.

Options:

- **A. Remote layer (recommended).** The browser lists the Boxdex files through the GitHub API (one call for the file tree, pinned to a commit) and fetches a driver's JSON from `raw.githubusercontent.com` when it is picked. Nothing is republished by Boxwright. Same user experience, no legal exposure, cached in IndexedDB. Risk: depends on that repository staying online (mitigated by the cache and by promoting drivers to the published set).
- **B. Copy into the published bank.** Simpler, works offline, but Boxwright republishes data of uncertain origin under its own name.
- **C. Don't use it.** The bank starts small; users rely on imports.

Mechanical data missing from Boxdex is filled as `estimated` from the nominal size (geometry only, with a warning) until the user confirms it.

### 11.4 Network connectors (lot 3)

Node script per source in `connectors/<source>/`: robots.txt check, rate limit, cache, normalised output (partial `Driver` + provenance), disagreement report. Run manually (`workflow_dispatch`) or on a schedule; it **opens a pull request**, never commits directly. Source priority: manufacturer > third-party database > retailer. Retailer connectors collect product links; prices only if cheap to maintain.

**First connector: Soundimports, on demand through the MCP server** (`apps/mcp/src/retailer.ts`, tools `retailer_product` and `retailer_measurements`). It finds the product page from the shop sitemap, follows robots.txt (allowed paths, crawl delay) and caches pages for an hour. It reads the schema.org `Product` (price incl. VAT, availability), the stock and restock lines, and the specification list, which is compared field by field with the bank, never written into it. It also downloads the measurement archive and keeps its FRD (per angle) and ZMA files. A scheduled snapshot for the web app (prices and stock of bank items, by pull request) is still to come.

---

## 12. Delivery plan

| Lot | Content | Done when |
|---|---|---|
| **0 — Skeleton** | Monorepo, MIT `LICENSE`, `DATA_LICENSE.md`, CI (lint / test / build), Pages deployment, empty React app, `units` package | Public URL shows the app |
| **1 — MVP** | Driver schema + validators + importers (native JSON, CSV, FRD/ZMA parser, Boxdex), driver picker over the three layers, single solver (sealed, vented, passive radiator), loading recommendation, rectangular box (dimensions and 2D drawing), radiator placement rear / bottom / sides with feet clearance, charts (SPL, Z, excursion, port speed / radiator excursion, max SPL, group delay), projects in IndexedDB with file export / import, light / dark theme, step completion badges, 4 internal validation cases | Pick a driver → compared sealed / vented / radiator curves on the published site |
| **2** | Curated driver and passive-radiator set; **size preview before choosing the driver** (format in the context step, volume and size estimate for each driver, size classes: section 10.5); **build proposals** from the usage, driver + radiators or port (section 10.6); baffle placement + baffle step / diffraction, dynamic 3D + context menu, panels and joints, guillotine cutting (saws, store), PDF / SVG / CSV exports | Size known before picking a driver; a format gives working builds; consistent 3D, net volume and cutting plan |
| **3** | Multi-way, FRD / ZMA in the sum, active then passive crossovers, VituixCAD / WinISD importers if not done, first network connector, retailer links | Sum of ways with FRD / ZMA |
| **4** | Room, multiple speakers, level map, outdoor | Comparison of placements |
| **5** | Slanted faces, portable format, battery, water resistance, CNC + DXF | A complete portable project down to the cutting plan |

---

### 12.1 Lot 2 as delivered

Done as planned, with these notes:

- **Curated bank**: 19 drivers and 11 passive radiators transcribed from manufacturer pages (`scripts/curated-drivers.mjs`). Not included for lack of readable official data: SEAS CA18RNX, Tang Band W3-881SJ, Faital Pro 6FE100. SB Acoustics mounting dimensions are only in drawings: estimated until confirmed. No radiator publishes a maximum added mass: proposals allow up to twice the radiator mass.
- **Size estimate**: the volume range goes from the smallest acceptable box (sealed, Qtc 1.0) to the largest recommended alignment; the fit also checks the driver size class (a 15″ cone never "fits" a portable box).
- **Proposals and cutting** run on the main thread: about 20–60 ms per format, a Web Worker is not needed yet.
- **Baffle model**: edge secondary sources; it steps lower than 115 / width on tall baffles because it uses the whole outline.
- **3D view**: dimensions are shown as an overlay line rather than labels in the scene (drei `Html` labels conflicted with React 19).
- **Cutting**: without entered stock, every retail format of the material is tried and the one using the least sheet area is kept. Panels of the same size are grouped in the cut list (front and back differ only by their holes, listed in the PDF).
- **Steps 7 and 8** turn complete once cutting settings are chosen on a complete enclosure.

## 13. Risks

| Risk | Mitigation |
|---|---|
| Small or legally fragile driver bank | Three-layer bank; first-class imports; explicit data licence; promotion through PRs. Boxdex covers mostly large PA, car and subwoofer drivers: common hi-fi drivers (e.g. Dayton RS, SB Acoustics SB17) are missing, so the curated set matters |
| Poorly calibrated simulation → loss of trust | Validation cases in CI; reliability badge on every curve |
| Scope creep | Lots with a "done when" criterion; engine decoupled from the UI |
| Performance (room, cutting) | Web Workers, debounce, adaptive frequency resolution |
| Remote source disappears or changes format | Pinned commit, IndexedDB cache, adapter tests on fixtures |
| Project format changes | `schemaVersion` + tested migrations |

---

## 14. Open decisions

None at the moment. Boxdex is used as a remote layer (option A, section 11.3).
