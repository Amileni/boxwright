# Boxwright: custom passive crossovers

Specification of the hand-editable passive crossover. Same conventions as [SPECIFICATION.md](SPECIFICATION.md):

- **[Request]**: stated by the project owner.
- **[Proposal]**: technical suggestion, adjustable.
- **[Decision]**: settled by the project owner. It overrides any conflicting proposal.

It extends DESIGN.md sections 10.11 (passive crossovers), 10.11.1 (fewer, cheaper parts) and 10.15 (tolerances and ready-made boards). The active (DSP) crossover is out of scope here (section 11).

## 1. Goal [Request]

Give the user full control of the passive crossover while the box, the drivers and the baffle stay simulated:

1. put their own values on an existing network (the calculated one, a ready-made board, a template);
2. build their own network from their own parts.

## 2. Starting points [Decision]

"Customise the crossover" in the Filters step offers three starting points:

| Start from | Result |
|---|---|
| **The current network** | The network Boxwright calculated, or the chosen ready-made board, converted to an editable circuit. The default. |
| **A template** | A textbook network per way (section 6), with the recommended part types. |
| **Blank** | Each way holds only its driver, wired straight to the amplifier. |

A customised board is no longer a board: it becomes "custom, based on board X", with a note that the board's part values are modelled, not published (DESIGN.md section 10.15).

## 3. Data model [Decision]

### 3.1 Netlist

The crossover is stored as a **netlist**, not as a ladder: parts joined at nodes. This is what allows any network, and later the graphical editor and the libraries (section 11).

- **One circuit per way** in this version. Every way's circuit has the fixed nodes `in` (amplifier +) and `gnd` (amplifier −), and its driver's two terminals `spk+` and `spk−`. A part shared between two ways (series crossovers) waits for the graphical editor.
- **Inner nodes** are created on demand (`n1`, `n2`…) and can be renamed ("after L1").
- **Part**: id, label (`L1`, `C1`, `R1`… numbered across the speaker), kind (L, C, R), type (section 4), value, optional loss override (coil DCR, capacitor ESR), the two nodes it joins, `locked`, `edited` (changed by hand: value, type or loss). Each block lists its parts.
- **Block**: a named sub-circuit (id, name, template it came from, its terminal nodes, folded or not). Templates are inserted as blocks; calculated networks arrive already cut into blocks (high-pass, low-pass, L-pad, Zobel, baffle step, notch). A block can be unfolded to edit its parts, or **ungrouped** into free parts.
- A block is exactly what a library will store later (a named sub-circuit with its terminals): the format does not change when libraries arrive.

As implemented (phase 1):

- **Engine** (`packages/engine/src/netlist.ts`): `WayNetlist` = parts (`NetlistPart`: id, kind, value, nodes, coil core, loss override), blocks (`NetlistBlock`: id, name, role, the ids of its parts) and wires (zero-ohm connections, such as `spk−` to `gnd`). `ladderToNetlist` converts today's ladders, `checkNetlist` lists the wiring problems, `solveNetlist` solves a way.
- **Project** (`packages/project/src/types.ts`): `WayCircuit` adds the user's node names; `CircuitPart` adds label, catalogue type, `locked` and `edited`; `CircuitBlock` adds the template, the terminals and `folded`. `CustomCrossover` holds `basedOn`, the ways (main first), the target profile, `askOnChange` and the snapshots.

`CrossoverChoice` gets an optional `custom?: CustomCrossover`. Without it, the crossover is automatic as today.

### 3.2 Driver polarity [Decision]

The per-way "inverted" box stays. With a custom circuit it swaps the driver's terminals in the netlist (`spk+` and `spk−`), and the drawn schematic shows the crossed wires. Delay and acoustic-centre depth stay where they are: they belong to the driver, not to the network.

### 3.3 Compatibility [Proposal]

- Projects without `custom` are unchanged: the automatic crossover is computed as today, then converted to a netlist at runtime for the simulation and the drawing. An existing project opens with exactly the same response.
- `custom` is an optional field: older files stay valid without a version bump. The zod schema validates the netlist: no part joining a node to itself, at most 5 snapshots, target settings within their ranges.

## 4. Part catalogue [Decision]

Each part has a type, with its own stock values and losses. The catalogue is built in (`packages/engine`) for this version; the user's own stock parts come with the libraries (section 11).

| Family | Types | Stock values | Simulated losses | Default in templates |
|---|---|---|---|---|
| **Coil** | air core 18 AWG, air core 15 AWG, iron (I-core), laminated core | 0.1–10 mH (E12 and the usual round steps: 0.2, 0.25, 0.3… mH); iron and laminated from 0.47 mH | DCR from type and value, editable | air 18 AWG; iron above 1.5 mH in series with the woofer |
| **Capacitor** | polypropylene (MKP), polyester (MKT), bipolar electrolytic | MKP 1–47 µF, MKT 0.1–10 µF, electrolytic 10–330 µF (E12) | fixed ESR per type, editable | MKP up to 33 µF, electrolytic above |
| **Resistor** | cement 5 W, cement 10 W, metal film | 0.47–100 Ω (E24) | none; dissipated power checked | cement 10 W |

Defaults, as implemented (`packages/engine/src/parts.ts`):

- **DCR** = k · (L / 1 mH)^a, fitted on Jantzen retail tables (HifiCollective, Parts Express):

  | Type | k, Ω | a | Basis |
  |---|---|---|---|
  | Air core 18 AWG | 0.50 | 0.59 | 0.10 mH 0.13 Ω, 0.95 mH 0.48 Ω, 12 mH 2.05 Ω, 16 mH 2.7 Ω: within 5 % |
  | Air core 15 AWG | 0.28 | 0.59 | 18 AWG scaled by the wire diameter^−1.7 |
  | Iron core 18 AWG | 0.22 | 0.6 | 21 AWG (14 values, k 0.40) and 24 AWG (16 values, k 0.72), scaled the same way |
  | Laminated core | 0.15 | 0.6 | estimate (fewer turns than an iron rod) |

  The exponent −1.7 comes from the same tables: 26 → 18 AWG air core and 24 → 21 AWG iron core both scale as the diameter^−1.7 (the coil grows with its wire).
- **ESR**: MKP 0.01 Ω, MKT 0.05 Ω, electrolytic 0.3 Ω (estimates).
- **Ratings**: MKP and MKT 100 V, electrolytic 63 V; cement resistors 5 or 10 W, metal film 0.6 W.
- **Default types**: a coil takes the core asked for (the crossover's coil setting, or iron from 1 mH in the cost goal), but stays on air below 0.47 mH, where iron cores are not sold. Capacitors: MKT under 1 µF, MKP up to 33 µF, electrolytic above. Resistors: 10 W cement, metal film above 100 Ω.
- **Prices**: those of DESIGN.md section 10.11.1, and per type for the others (15 AWG coil 5 € + 6 €/mH, laminated 5 € + 2 €/mH, MKT 0.4 € + 0.1 €/µF, electrolytic 1 € + 0.01 €/µF, 5 W cement 0.6 €, metal film 0.3 €).

Every value the calculated networks use (precision and cost stock) is a stock value of its default type, so a calculated crossover never shows a special value. The calculated networks are fitted with these losses (the ladder and the netlist share them).

**Values that make sense.**

- **Optimise** (section 8) only proposes stock values of the part's type, within its range: never a 150 µF MKP.
- **Manual entry** accepts any value (2.73 µF). The part is then marked "special value", with the nearest stock value suggested, and the best pair of stock values (3.3 µF ∥ 0.47 µF; series pair for coils and resistors) when it is closer.

## 5. Simulation [Decision]

- Each way's circuit is solved at every frequency by **modified nodal analysis** (complex admittance matrix, `gnd` as reference, 1 V on `in`). The driver is a two-terminal complex impedance (ZMA, or the model in its box, as today). The way's transfer is `V(spk+) − V(spk−)`; its input impedance is `1 / I(in)`.
- The speaker's impedance is the parallel of the ways' input impedances. This holds while no part is shared between ways.
- Coils carry their DCR, capacitors their ESR. Parts are otherwise ideal.
- **Every part's stress** is given at the project's target level (DESIGN.md section 10.17), with the same music peaks:
  - resistors: dissipated power against their rating;
  - capacitors: peak voltage against their rating;
  - coils: current.

  Music is pink noise from 20 Hz to 20 kHz at the channel's average voltage (equal energy per octave, a worst case for a tweeter); the peaks are a sine at the peak power (10 dB above the average, 6 dB for party music) at the worst frequency. A warning is shown on the part, and in the Notes menu, when a resistor dissipates more than its rating or a capacitor sees peaks above its voltage. Coils show their current (no rating).
- **Invalid circuits** suspend that way's simulation and mark the offending lines:
  - floating node;
  - driver not connected;
  - short between `in` and `gnd`;
  - singular matrix.
- Performance: 2 to 4 ways × about 15 parts × the computation grid must stay under about 20 ms, so that editing stays live.

## 6. Editor (list of branches) [Decision]

One panel per way (woofer, mid, tweeter), each its own circuit between the amplifier and its driver.

- **One line per part**: `[type ▾] [value] [DCR/ESR] from [node ▾] to [node ▾] 🔒`, with the part's stress at the end of the line.
- **Add**: a part, an inner node, or a template block.
- **Templates**, inserted as folded blocks:
  - high-pass and low-pass, 1st to 4th order (Butterworth, Linkwitz-Riley or Bessel), sized for the driver's impedance at the chosen frequency;
  - L-pad;
  - Zobel;
  - notch (series LCR across the driver, or parallel LCR in series);
  - baffle step cell (coil ∥ resistor).
- **Wiring errors** are shown on the line (section 5).
- **Schematic**: drawn automatically next to the list, read-only. Hovering a line highlights its part. Drawing:
  - series-parallel networks are laid out as today's ladder drawing;
  - any other circuit gets a node-column layout.
- **Undo / redo** for edits.
- The crossover switches to **custom** at the first edit. The simple view (crossover points, slopes, boards) stays the default, and "Customise the crossover" opens the editor.

As implemented (phase 3):

- **Where**: a **Customise** tab next to Build and Fine-tune, for passive crossovers with or without a DSP in front (not bi-amped). It first offers the three starting points of section 2; "Back to the calculated crossover" deletes the custom circuit.
- **Polarity**: starting a custom crossover keeps the polarities Boxwright had chosen as the user's own (the Fine-tune checkboxes), so the response is unchanged until the first edit.
- **Adding a part** puts it in series right before the driver's + (what reached the driver now reaches the new part), or across the driver; its nodes are then chosen from the menus. Wires (zero-ohm connections) are listed and editable the same way, and inner nodes can be added and renamed.
- **Templates** (`packages/project/src/custom-crossover.ts`): high-pass and low-pass 1st to 4th order (Linkwitz-Riley, Butterworth, Bessel) sized by the crossover fit on a resistive load equal to the driver's impedance at the frequency, then stock values; L-pad; Zobel from the driver's Re and Le; notch as a series LCR across the driver or a parallel LCR in series (Q about 2); baffle step cell. Series blocks go in before the driver like a part; Zobel and the series-LCR notch go across it. Removing a series block puts a wire in its place.
- **Wiring checks**: a part joining a node to itself is marked on its line; a floating node, a disconnected or shorted driver, or a shorted amplifier are listed above the way, whose simulation is suspended (an error in the Notes menu).
- **Schematic**: a circuit that is a ladder is drawn as today (`netlistToLadder` in the engine finds it); any other gets the node-column layout, parts to the ground hanging from their node and the others bridging their columns, stacked when they overlap. The hovered line's part is drawn in the accent colour.
- **Undo / redo**: buttons and Ctrl+Z / Ctrl+Y, 100 steps, kept while the tab is open.
- **Tolerances** (DESIGN.md section 10.15) are computed on the custom netlist the same way.
- **Acceptance**: `custom-crossover.test.ts` enters the ZRT crossover (with its notch) and the Classix II one part by part and checks each way against a hand-computed ladder.

## 7. Target profiles [Decision]

The profile only changes the curve the **sum** aims at. The per-way slopes (family, order, frequency) stay chosen as today. One profile is active at a time. It is used by Recalculate and Optimise, and drawn dotted on the response chart.

| Profile | Curve, relative to the level reference | Settings (default) |
|---|---|---|
| **Flat** | 0 dB | none |
| **Gentle tilt** | `slope × log2(f / pivot)` above the pivot, 0 below | slope 0 to −1.5 dB/oct (−0.5); pivot 1 kHz |
| **Presence dip** (BBC style) | Bell centred on 3 kHz, Q 1 | depth 0 to −3 dB (−1.5) |
| **Softened treble** | Second-order shelf | corner (8 kHz), cut 0 to −3 dB (−1.5) |

The level stays automatic (the least sensitive driver, as today), with a manual offset in dB.

## 8. Optimise, recalculate, and changes upstream [Decision]

- **Optimise** keeps the user's circuit (branches, types, locks). It fits the values of the unlocked parts to the target profile, with the existing fitting method (log-scale coordinate descent, then snapping to the stock values of each part's type and trying the neighbours). Loads stay above the impedance floor of DESIGN.md section 10.14.
- **Recalculate** throws the circuit away and starts again from the network Boxwright calculates. An automatic snapshot "Before recalculation" is taken first.
- **Lock**: a padlock per part. Locked parts are never moved by Optimise.

**Changes upstream.** A custom crossover is never rewritten silently.

- **Discrete changes** open a dialog. They are:
  - the driver of a way;
  - a way added or removed;
  - a crossover point or slope;
  - the load type (sealed, vented, passive radiator);
  - the target profile.
- The dialog offers three choices:
  1. **Change nothing**: the circuit stays, and the simulation follows the new project.
  2. **Keep my edits, recalculate the rest**: Optimise, with every part marked `edited` treated as locked. Branches the user added stay.
  3. **Recalculate everything**: as Recalculate, with the automatic snapshot.

  A box "Don't ask again for this project" applies **Change nothing** from then on (`askOnChange: false`, which can be switched back on in the editor).
- **Continuous changes** never open the dialog:
  - box dimensions and baffle width;
  - driver positions;
  - volume, stuffing and port.

  Instead, a yellow note in the Notes menu appears when the sum leaves the target by more than ±2 dB between 200 Hz and 15 kHz: "The custom crossover no longer matches the target". It opens the same three choices.

As implemented (phase 4, `packages/project/src/custom-optimise.ts`):

- **Profiles** (`targetProfileDb`): the tilt is `slope × log2(f / pivot)` above the pivot; the presence dip a peaking filter at 3 kHz, Q 1; the softened treble a second-order high shelf (Q 0.707). The curve and the offset are added to the expected sum and to each way's target, so the calculated network (Recalculate) is fitted to them too.
- **Optimise** minimises the RMS deviation of the sum from its target between 200 Hz and 15 kHz, plus 0.3 × each way's deviation from its own slope in its passband (so the crossover points hold), plus a penalty when the speaker's impedance falls below 80 % of its rating. It runs on every other frequency of the grid with the way's DSP EQ (DSP + passive) held fixed: coordinate descent in log steps from ×1.3 down to ×1.01, each value kept within its type's stock range, then the nearest stock value, then up to three passes over the neighbouring stock values. Locked parts never move; a part it moves is no longer marked as edited. When nothing improves and every value was already in stock, the circuit stays. On the PC83-4 + DC28F-8 with every value pushed off by ±40–70 % and two parts locked: 1.55 → 0.50 dB RMS in about 0.2 s (0.8 s in the browser).
- **Changes upstream**: the circuit remembers what it was made for (`basis`: the drivers of each way, the crossover points, the load type, the target profile). When that differs, the dialog of section 8 opens, from any step. "Keep my edits" first fits the circuits to a way added (the calculated one) or removed (the midrange's goes), then optimises with every edited part kept. Turning "Ask what to do…" back on in the editor starts from the project as it is.
- **Drift**: the Notes warning when the sum is more than 2 dB off its target (largest deviation, 200 Hz – 15 kHz), and the same three choices on the editor.
- **Recalculate** takes the automatic snapshot; with five snapshots of the user's own, it asks whether to go ahead without one (choosing which to delete comes with the snapshot list, phase 5).

## 9. Snapshots [Decision]

- **📷 Snapshot** freezes the circuits of every way and the target profile under a name (timestamp by default). The project keeps **5** at most.
- The automatic "Before recalculation" snapshot counts in the 5. When the list is full, it replaces the oldest automatic snapshot. If none is automatic, the user is asked which one to delete.
- **Show**: each snapshot has a checkbox. A shown snapshot is drawn as a thin coloured line on the three charts, simulated with the **current** box and drivers.
- **Restore** first snapshots the current state when a slot is free; otherwise it asks for confirmation. Snapshots can also be renamed and deleted.
- **Comparison table**, per snapshot and for the current circuit:
  - deviation from the target (±dB RMS, 200 Hz – 15 kHz);
  - lowest impedance;
  - number of parts;
  - indicative cost.

## 10. Charts [Decision]

Recomputed live on every edit, box included. Shown as tabs above the editor:

1. **Response**: each way (driver × network), the sum, the target dotted, at 2.83 V and the listening distance.
2. **Impedance**: modulus of what the amplifier sees, phase optional, the lowest point marked, with a warning when it falls below the floor.
3. **Phase**: each way's phase, and the phase difference between neighbouring ways around each crossover, with the overlap band shaded.

Exports keep working: the text parts list and the PDF use the netlist. The PDF shows the drawn schematic, the parts with their types, DCR and ratings, and the tolerances of DESIGN.md section 10.15, which are computed the same way on the custom circuit.

## 11. Delivery [Decision]

Each phase lands on main with format, lint, types and tests green.

| Phase | Content | Done when |
|---|---|---|
| **1. Engine** | Netlist types and schema. Nodal solver per way. Today's ladder (calculated networks and boards) converted to a netlist. | The ZRT, the kits and every existing passive test give the same response and impedance through the netlist (within 0.01 dB). Nothing visible changes. |
| **2. Catalogue** | Part types, DCR and ESR, stock values per type, special values and pairs, stress per part. | The Filters summary and the PDF show types and stress. Values are calibrated against retailer tables. |
| **3. Editor** | List of branches, blocks, templates, wiring checks, drawn schematic, undo/redo, custom mode. | The ZRT crossover (with its notch) and the Classix II one can be entered by hand and simulated. |
| **4. Optimisation** | Target profiles, locks, Optimise, Recalculate, the three-choice dialog, the Notes warning. | Optimise on a partly locked custom circuit improves the fit, and keeps every value in stock. |
| **5. Snapshots** | 5 snapshots, overlay on the three charts, comparison table, restore. | Restore brings back the exact circuit. |

**Later**, kept in mind in the design:

- graphical editor (parts placed and wired by hand);
- libraries of named blocks, reusable across projects, and the user's own stock parts;
- parts shared between ways (series crossovers);
- the same freedom for the active (DSP) crossover: free chain of blocks per output, snapshots, Optimise;
- import and export (XSim, VituixCAD).

## 12. Risks

| Risk | Mitigation |
|---|---|
| The netlist conversion changes existing responses | Phase 1 is invisible and gated on the non-regression tests. |
| Live simulation too slow on large circuits | One small matrix per way and frequency. Measure in phase 1, and lower the grid density while editing if needed. |
| Schematic drawing of arbitrary circuits | Series-parallel layout first, node-column fallback. The graphical editor replaces it later. |
| Default DCR and ESR far from real parts | Calibrated against retailer tables in phase 2. Always editable. |
