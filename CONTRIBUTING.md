# Contributing to Boxwright

Thanks for your interest. Everything in this repository (code, comments, docs, UI text) is written in English.

## Set up

```sh
npm install
npm run dev
```

Before opening a pull request, run:

```sh
npm run check
```

It runs Prettier, ESLint, the TypeScript build and the Vitest suite, like the CI does.

## Code conventions

- TypeScript, strict mode.
- Calculation code lives in `packages/*` and must not depend on the DOM or React, so it can be tested in Node.
- SI units everywhere inside the code. Convert only at import and display, with `@boxwright/units`.
- Pure functions for calculations. A test for every formula, with its source in a comment.
- Internal packages are consumed as TypeScript source (no build step); import with explicit `.ts` extensions.

## Adding driver data

Published driver data is under [CC-BY-4.0](DATA_LICENSE.md). By contributing data you confirm you have the right to share it.

- One file per driver in `data/drivers/<brand>/<model>.json`, following the native format (see `data/examples/synthetic-w165.driver.json`).
- Every value cites a source: a manufacturer datasheet link is best.
- Never fill in a missing value by guesswork. Leave it out; the app flags it.
- Do not copy data in bulk from websites or databases whose terms do not allow it.

## Reporting a problem with data

If a value is wrong, or if you hold rights over data published here and object to it, open an issue.
