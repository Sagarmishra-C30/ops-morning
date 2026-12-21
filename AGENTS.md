# Ops morning page

An operations lead opens this page first each morning. They have ten minutes and eight services. It should tell them which service to look at, and why.

## Stack

- Node 24 with its built-in `http` server and test runner
- TypeScript on the server. Node runs the `.ts` files directly, so there is no build step.
- Plain HTML, CSS and JavaScript in the browser
- No framework, database, chart library or web fonts
- The only packages are `typescript` and `@types/node`, for checking types. Ask me before adding another.

## Layout

- `data/service-usage.json`: the source file. Never edit it.
- `lib/clean.ts`: raw rows in, clean rows and a list of problems out
- `lib/metrics.ts`: clean rows in, numbers out. All limits are named constants at the top.
- `api/overview.ts`: the one API handler, with an optional `?service=`. Cleaning and maths run once when the module loads. A request only picks from the result.
- `server.ts`: for local use. Serves `public/` and calls the same handler.
- `public/`: `index.html`, `style.css`, `app.js`. Shows what the API returns. No calculations here.
- `tests/`: see Tests below
- `.github/workflows/ci.yml`: runs `npm run verify` on every push

## Tests

- Expected values are worked out by hand from small made-up rows, never by calling the code being tested.
- Each data rule has a test that fails when that rule is removed.
- One test runs the real handler on the real file. It checks what must always hold, not exact numbers: every service is present, rates stay between 0 and 1, there are no `NaN` values, and an unknown service gets a clear error.
- Test names state the rule, for example `a missing day stays missing, not zero`.
- Tests never touch the network.

## Data rules

- TypeScript does not check the JSON file. `clean.ts` checks every value when it loads.
- Never fix data silently. Every fix or exclusion is counted and shown on the page.
- Missing is not zero. Leave gaps as gaps.
- If a value is odd but possible, keep it and flag it.
- If you can't tell what a row means, show it to me and ask.
- "Today" is the last date in the file.

## Page rules

- Answer first: one sentence, then three numbers, then services worst first with the reason.
- Show only what helps them decide. A steady service gets one quiet line. Daily detail appears only for the selected service, and raw problem rows only behind a link.
- Every number sits beside something to compare it with, usually the 7 days before.
- One strong colour, only for problems, always with a word as well.
- Colours, text sizes and spacing are CSS variables at the top of `style.css`.
- Put data on the page with `textContent`, never `innerHTML`.
- It works with a keyboard and at phone width.

## Decisions (filled in after looking at the data; don't re-derive)

- The three numbers: _to decide_
- "Getting worse" means: _to decide_
- How each data problem is handled: _to decide_

## Things that break without an error until they run

Node runs our `.ts` files by deleting the types. Some TypeScript can't survive that.

- Import types with `import type`. A plain `import { Row }` of a type crashes Node.
- No `enum` or `namespace`. Node can't run them. Use a union of strings.
- Imports between our files include the `.ts` ending.
- `tsconfig.json` has `verbatimModuleSyntax`, `erasableSyntaxOnly` and `rewriteRelativeImportExtensions` all set to `true`. The first two make `npm run check` catch the crashes above. Without the third, the Vercel build passes but the API crashes.
- `tsconfig.json` also has `noUnusedLocals` and `noUnusedParameters`, so leftover code fails the check.
- The data is loaded with `import ... with { type: 'json' }`, not read from disk, so Vercel includes the file.
- `package.json` has `"type": "module"` and `"engines": { "node": "24.x" }`.

## Commands

- `npm start`: runs the site. No install needed.
- `npm test`: tests
- `npm run check`: type check
- `npm run verify`: both. CI runs this.

## How we work

- Work on the `dev` branch. `main` only changes when I merge.
- Plan first. Build only after I approve the plan.
- Work in phases: scan, plan, data, page, review. Finish a whole phase, then stop and tell me what to check.
- Choose the smaller version. Don't add features I didn't ask for.
- Comment only to explain why, never what.
- When a phase is done, show me what changed and suggest a commit message. Commit and push only after I say yes.
- Commit messages describe the change only: no tool or agent trailers.

## Done means

- `npm run verify` passes, and you ran it
- You opened the page and its numbers match the API
- You told me what you didn't check
