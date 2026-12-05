# Boxwright

Open-source loudspeaker enclosure designer that runs entirely in your browser.

Pick a driver, describe how you will use the speaker, and Boxwright:

1. recommends sealed, vented or passive-radiator loading and explains why;
2. sizes the enclosure and places the drivers;
3. plots the expected response, on its own and in a room;
4. produces an optimised cutting plan from the sheets you have.

> **Status: lot 2.** Choose a format, get build proposals or pick a driver with its box size shown upfront, compare sealed / vented / passive-radiator designs, see the speaker in 3D, get a cutting plan and export it (PDF, CSV, SVG). Multi-way and crossovers come in lot 3. See the [delivery plan](docs/DESIGN.md#12-delivery-plan).

## Documentation

- [Specification](docs/SPECIFICATION.md): what Boxwright does and the decisions behind it.
- [Design](docs/DESIGN.md): architecture, data model, algorithms.
- [Contributing](CONTRIBUTING.md): set up, conventions, adding driver data.

## Development

Requires Node.js 22 or later; 24 recommended (see `.nvmrc`).

```sh
npm install
npm run dev        # local site on http://localhost:5173
npm run check      # format, lint, typecheck, tests
npm run build      # static site in apps/web/dist
```

## Repository layout

| Path               | Content                                                    |
| ------------------ | ---------------------------------------------------------- |
| `apps/web`         | React web app                                              |
| `packages/units`   | Physical quantities, unit conversion, formatting (SI)      |
| `packages/drivers` | Driver data model, checks, importers, Boxdex remote source |
| `packages/engine`  | Acoustic simulation, alignments, recommendation            |
| `packages/geometry`| Enclosure sizing and placement checks                      |
| `packages/cutting` | Guillotine cutting optimisation, cut order, max speakers    |
| `packages/project` | Project model, formats, size estimates, build proposals, cutting plan |
| `scripts/`         | Curated driver data (source values) and example curves      |
| `validation/`      | How the engine is validated                                |
| `data/`            | Published driver data, materials catalogue, import samples |
| `docs/`            | Specification and design                                   |
| `.github/workflows`| CI and GitHub Pages deployment                             |


## Licences

- Code: [MIT](LICENSE).
- Published driver data: [CC-BY-4.0](DATA_LICENSE.md). Third-party data keeps its own licence.
