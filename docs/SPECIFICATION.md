# Boxwright: specification

Custom loudspeaker enclosure designer, open source, running entirely in the browser.

## 0. How to read this document

- **[Request]**: stated by the project owner.
- **[Proposal]**: technical suggestion, adjustable.
- **[Decision]**: settled by the project owner (summary in section 11). It overrides any conflicting proposal.

The technical design that implements this specification is in [DESIGN.md](DESIGN.md).

## 1. Goal [Request]

An open-source tool that, from one or more chosen drivers and a usage context:

1. recommends the type of loading (sealed, vented, passive radiator);
2. sizes the enclosure and places the drivers;
3. gives an approximate preview of the sound, on its own and then in a room;
4. produces an optimised cutting plan from the available sheets.

## 2. Inputs

### 2.1 Usage context [Request]

- Environment: indoor / outdoor.
- Room size: small / large, or exact dimensions.
- Listening style: quiet music / loud party.

**[Proposal]** Translate these choices into numeric, editable targets: target SPL, target low-frequency extension, available amplifier power, maximum external volume, priority (bass extension, efficiency, compactness).

### 2.1.1 Speaker size before choosing the driver [Request]

The size of the speaker must be known before the driver is picked: today the box size is only discovered after the choice, and can turn out much larger than wanted.

- In the context step, choose a format (portable, bookshelf, floor-standing, party, subwoofer) with its target volume and example outside dimensions.
- When picking a driver, see for each one an estimate of the box volume and outside size it needs.
- Be able to browse drivers by size class (small drivers for small boxes, etc.).

- Alternative entry point: say first what the speaker is for and how big it should be, then get **build proposals**: a driver that suits, with the matching passive radiators or port.

**[Decision]** Added to lot 2 (DESIGN.md, sections 10.5 and 10.6). Both entry points are kept: "Suggest builds" (from the usage) and "I know my driver" (search).

### 2.2 Driver bank

**[Request]**

- Built-in driver bank: the user has a driver model in mind, picks it in the bank, and everything else is automatic.
- Automated data collection from manufacturers or retailers.
- Being able to order the driver afterwards.

**[Decision]** Lot 1 has no prices. The goal is to pick a known model from the bank for the project. Retailer links come in a later lot; prices are optional and low priority.

**[Proposal] Data to store**

- Thiele-Small: Fs, Qts, Qes, Qms, Vas, Re, Le, Sd, Xmax, Bl, Mms, Cms.
- Electrical: nominal impedance, power handling, sensitivity.
- Mechanical: outer diameter, cutout diameter, depth, fixings, displaced volume.
- FRD (response) and ZMA (impedance) curves when published.
- Commerce (later lots): retailer, product link, availability, date. Price optional.

**[Proposal] Acquisition**

There is no official public API covering drivers. Do not depend on a single source.

- One independent connector per source (manufacturer, retailer, third-party database, file, PDF datasheet).
- Before writing a network connector: read the terms of use and robots.txt, check the data licence, ask for permission if needed.
- Collection outside the browser (GitHub Actions or a user-run script), rate-limited. No mass scraping.
- The published bank redistributes data: include only data that may be reused. The rest stays as a local import on the user's side. Contributions through pull requests, with a mandatory source.
- Provenance and date kept for every value.
- Checks: units, consistency (1/Qts = 1/Qes + 1/Qms), outliers, disagreements between sources.
- Fallback: file or datasheet import, manual correction. Missing data is flagged, never invented.
- Ordering: link to the retailer's page. No automated purchase.

**[Decision]** First connector: file import. Example files are provided in `data/examples/`.

**[Decision] Target sources (later lots):** manufacturers, French retailers (e.g. Audiophonics, Toutlehautparleur), European retailers (e.g. SoundImports) and Parts Express (USA).

**[Proposal]** Technical data from the manufacturer first. Convert imperial units.

## 3. Loading

**[Request]** Find the best option between:

- vent (bass reflex, the "simple hole");
- passive radiator (like the side membranes of portable JBL speakers).

**[Proposal]**

- Add the sealed box as a third option.
- Compare the three on the same graph and explain the recommendation.
- Starting indicator: EBP = Fs/Qes (< 50 leans sealed, > 100 leans vented, in between decided by simulation). This is a rule of thumb.
- Sealed: α = (Qtc/Qts)² − 1; Vb = Vas/α; Fc = Fs·Qtc/Qts (valid if Qtc > Qts).
- Round vent (SI units): Lv = c²·Sv / (4π²·Fb²·Vb) − 1.46·√(Sv/π). The end correction depends on the mounting.
- Vent: check air speed, whether the length fits, and pipe resonances.
- Passive radiator: Sd, Mms, Cms, Qms, Xmax, added mass for tuning. As a first approach, aim for a displacement (Sd·Xmax) about twice that of the active driver.

**[Request]** Filters for the driver: choose digital or analog, with what is needed to build them. Standard parts only, nothing exotic for one build. Digital: the ideal values to enter in the DSP, for a chosen number of adjustable bands. Option to put the electronics inside the box or not. Consider the port output.

**[Decision]** Done after lot 2 (DESIGN.md, section 10.8) for single-driver speakers: a "Filters" step with a fitted DSP EQ (N bands plus a high-pass, Equalizer APO text, biquad coefficients) or a passive baffle step network and Zobel from stock values; electronics inside the box add their volume. Multi-way crossovers stay in lot 3.

**[Request]** 3D-printed ports: when a straight port does not fit and needs an elbow, model the port in 3D (with its bends) and export an STL file ready to print. Optimise the design for the best frequency response given the driver and the box.

**[Decision]** Done after lot 2 (DESIGN.md, section 10.7): flared printed ports routed inside the box (straight, one or two bends), STL export split to fit a common printer, and an optimiser for the deepest flat vented response that can be built.

**[Decision]** Passive radiator placement is free, with a preference for hidden positions: rear panel or underneath the enclosure.

**[Proposal]** A bottom-mounted radiator needs feet: clearance of at least D/4 + Xmax (D = radiator diameter) so the air path is not choked. A rear-mounted one needs a similar minimum distance to the wall, shown as an installation note.

## 4. Enclosure, baffle and placement

**[Request]**

- Compute the enclosure dimensions and choose its shape.
- Take into account the surface around the driver, which affects the sound.
- Indicate where to place each driver.
- Fit up to three drivers (woofer, midrange, tweeter) in one enclosure and adjust it.

**[Proposal]**

- Net internal volume = gross − drivers − vent or radiator − bracing − compartments.
- Baffle step (transition of about 6 dB): f ≈ 115 / baffle width in m (Hz).
- Edge diffraction depending on width, driver position and edges (sharp, chamfered, rounded).
- Placement: offset to spread diffraction, small spacing between ways, tweeter at ear height.
- Internal standing waves: dimension ratios, damping, bracing.
- Separate sealed volume for the midrange if needed.
- Collision checks (drivers, vent, magnets, walls), 2D views then 3D.

### 4.1 Enclosure shapes

**[Decision]** The shape is chosen in the project configuration.

**[Proposal]** Options: rectangular box, slanted faces, portable format with side or hidden passive radiators. Each shape defines its volume, panels (including bevel cuts), diffraction and 3D view. Extensible architecture, starting with the rectangle.

### 4.2 Battery and water-resistance options

**[Decision]** Both are options that can be enabled per project.

**[Proposal]**

- Battery: voltage, capacity, amplifier power, runtime estimate by listening style (with assumptions shown), volume and mass of battery, BMS and electronics, access hatch.
- Water: target protection level (without claiming certification), suitable drivers and materials, wood treatment, seals, waterproof connectors, grilles. Flag the trade-off of an open vent versus a sealed or passive-radiator enclosure.

## 5. Multi-way [Request + Proposal]

- **[Request]** Combine woofer, midrange and tweeter (bass is not mandatory) and see the overall result.
- **[Proposal]** 1, 2 and 3-way configurations.
- **[Decision]** Active (DSP) and passive crossovers, chosen per project.
- **[Decision]** Lot 3, first part done (DESIGN.md, section 10.9): 2 and 3 ways, FRD / ZMA per driver joined to the box simulation, minimum phase, active crossover, complex sum at the listening point. Passive crossovers done too (section 10.11).
- **[Proposal]** Settings: crossover frequencies, slopes, attenuation, polarity, delay (active). Passive: component values, real impedance taken into account, shopping list.
- **[Proposal]** Complex summation of the ways (magnitude and phase), not a plain dB addition.

## 6. Response simulation

**[Request]** Approximate representation of the sound obtained with the chosen drivers and dimensions.

**[Decision]** Curves only. No simulated listening.

**[Proposal]** Curves: frequency response (SPL), F3/F10, impedance, excursion, vent air speed, group delay, maximum SPL.

**Limit to state clearly:** Thiele-Small parameters only predict the low end of the spectrum correctly. Above that, FRD curves are needed, ideally measured on the real enclosure. Each curve shows its reliability level.

## 7. Room and multiple speakers

**[Request]**

- Estimate the response in a room of given size.
- Simulate several speakers, e.g. a 5.0 / 5.1 setup.

**[Proposal]**

- Inputs: dimensions, speaker and listener positions, absorption or reverberation time (T60).
- Rectangular room: f = (c/2)·√((nx/Lx)² + (ny/Ly)² + (nz/Lz)²).
- Schroeder frequency: fs ≈ 2000·√(T60/V). Below, modal model; above, statistical approximation.
- Near-wall reflections, level map, comparison of placements.
- Outdoor: no room gain, distance and ground taken into account.

## 8. Sheets and cutting

**[Request]**

- Size the enclosure according to the available sheets.
- Enter a sheet's dimensions and get the most optimised cut.
- Choose the number of drivers / speakers to build and adapt the cut.

**[Proposal]**

- Inputs: length, width, thickness, quantity, material, kerf, margins, grain direction.
- Joint type (butt, mitre, rabbet), which changes panel dimensions.
- 2D guillotine optimisation, compatible with a saw.
- Outputs: parts list, dimensioned plan, driver and vent holes, waste ratio, number of sheets, maximum number of speakers that can be built.
- Export to PDF, SVG, DXF and CSV.
- If it does not fit: suggest other proportions at constant volume, then flag the acoustic effect.

**[Decision]** Default materials: MDF, birch plywood, plus cheap common panels (poplar plywood, particle board, melamine board, glued laminated pine, three-layer spruce, OSB). Catalogue in `data/materials.json`, editable.

### 8.1 Cutting tools and quantities

**[Decision]**

- Methods: hand or circular saw, table saw, CNC, in-store cutting.
- Both adjustable: number of drivers per enclosure and number of identical speakers.

**[Proposal]**

| Method | Constraints | Output |
|---|---|---|
| Hand / circular saw | Through cuts, trimming margins | Dimensioned plan, cut order |
| Table saw | Guillotine, group identical settings | Plan and cut order |
| CNC | Free nesting, bit diameter | DXF / SVG with holes |
| Store | Guillotine, adjustable kerf and minimum sizes | Cut list PDF / CSV |

## 9. Web interface and 3D view

### 9.1 Flow

**[Request]** Everything happens in a web page: selection first, then tuning of parameters and dimensions.

**[Proposal]** Context → drivers → loading → enclosure and placement → crossover → enclosure simulation → room simulation → cutting → export. Any change recomputes the downstream steps. Projects can be saved, duplicated and compared.

**[Request]** Light and dark themes. The number of a step is shown inverted (filled) once that step is completely filled in.

### 9.2 Dynamic 3D view

**[Request]**

- 3D view updated immediately when a parameter changes.
- See directly what each parameter affects.
- Make a panel transparent to see behind it, with right click → "Make transparent".

**[Proposal]**

- **[Decision]** Complete speaker with its drivers. No detailed model of each driver.
- Three.js; parametric model generated from dimensions (drivers shown in simplified form).
- Elements: panels with thickness, drivers, vent or passive radiator, bracing, compartments, feet when needed.
- Views: rotate, zoom, transparency, section, exploded, dimensions.
- Context menu per panel: make transparent / opaque, hide, isolate. "Show all" and a touch equivalent (long press).
- Transparency is a display setting: kept when the model is recomputed, no effect on calculations or cutting.
- Curve panel next to the 3D, with the previous curve shown faded after a change.
- Highlight changed elements. Some parameters (e.g. Qts) only change the geometry through the recomputed volume: explain that link.
- Visual alerts: collision, vent too long, impossible volume, radiator clearance too small.
- 3D, calculations and cutting share a single data model.

## 10. Architecture, open source and delivery

**[Request]**

- Open-source project hosted on GitHub.
- Site hosted directly by GitHub, without a personal server.
- Used entirely from a browser.

**[Decision]** Project name: **Boxwright**. The site, the code and all documentation are written in English.

**[Decision]** UI built with React.

**[Proposal] 100 % static application on GitHub Pages**

- GitHub Pages only serves static files: no Docker container, no API, no server database.
- Calculations, cutting (in a Web Worker) and 3D run in the browser. TypeScript; engine separate from the UI, testable, SI units internally.
- Projects stored in the browser (IndexedDB), with file export / import.
- Driver bank: versioned JSON files in the repository, updated by connectors run through GitHub Actions.
- No secret or API key in the site.
- Optional Docker image serving the same site, for self-hosting or offline use. One codebase.

**GitHub constraints**

- The published site is public.
- Published size limited to 1 GB, indicative bandwidth of 100 GB per month.
- Pages is not meant to host an online shop: keep plain links to retailers.
- Scheduled workflows of a public repository are disabled after 60 days without activity.

**[Proposal] Repository**

- **[Decision]** Code under the MIT licence: `LICENSE` file at the root.
- **[Decision]** Published driver data under CC-BY-4.0, described in `DATA_LICENSE.md`. The MIT licence does not cover third-party data.
- README and contributing guide.
- Check that dependency licences are compatible.
- GitHub Actions: tests, build and automatic deployment to Pages.
- Engine validated against WinISD, VituixCAD or Hornresp on reference cases.

| Lot | Content | Done when |
|---|---|---|
| 0 | Repository, CI, Pages deployment, empty app published | Public URL shows the app |
| 1 (MVP) | Web UI, driver bank (file import, manual entry, search and pick), rectangular box, sealed, vented and passive radiator | Pick a driver and see the compared curves on the published site |
| 2 | Baffle, dynamic 3D, cutting (saws and store), exports | Consistent 3D, net volume and cutting plan |
| 3 | Network connectors and retailer links, multi-way, active and passive crossovers | Simulated sum of ways with FRD / ZMA |
| 4 | Room, multiple speakers, outdoor | Comparison of several placements |
| 5 | Slanted faces, portable format, battery, water resistance, CNC | A complete portable project down to the cutting plan |

## 11. Decisions

| Topic | Decision |
|---|---|
| Name and language | Boxwright; site, code and docs in English |
| Hosting | Open source, site on GitHub Pages (replaces the LAN Docker server) |
| UI framework | React |
| Code licence | MIT |
| Driver data licence | CC-BY-4.0 |
| Prices | Not in lot 1; optional and low priority later |
| First connector | File import (examples in `data/examples/`) |
| Passive radiator | In lot 1; free placement, preferably hidden (rear or bottom) |
| Crossovers | Active and passive |
| Enclosure shapes | Chosen in the configuration |
| Sound rendering | Curves only |
| Battery and water | Optional per project |
| Cutting | Hand / circular saw, table saw, CNC, store |
| Quantities | Drivers per enclosure and number of speakers |
| Driver sources | Manufacturers, French and European retailers, Parts Express |
| 3D view | Complete speaker |
| Materials | MDF, birch plywood and cheap common panels |
| Interface | Light / dark theme switch; step number inverted when the step is complete |
| Speaker size | Format chosen in the context step; box volume and size estimated for each driver in the picker (lot 2) |
| Build proposals | From the usage and format, propose complete builds (driver + passive radiators or port); searching a known driver stays possible (lot 2) |
| Filters | Digital EQ fitted to N bands, or passive network from standard parts; electronics in or out of the box |
| Printed ports | Flared 3D-printed ports, folded inside the box, STL export; vented optimiser for the deepest flat response |
| Open driver data | Boxdex (CC0) loaded by the browser as a remote source, not republished (DESIGN.md, section 11.3) |
