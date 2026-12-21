# Ops Morning

A morning page for an ops lead: which service needs a look, and why.

Live: https://ops-morning.vercel.app

## Run

Node 24, no install needed.

```
npm start                  # http://127.0.0.1:3000
npm ci && npm run verify   # type check and tests
```

## What it shows

- One sentence first: "Look at search: p95 latency today is 1,389 ms vs 264 ms normally."
- Error rate, requests per day and cost per day, against normal.
- Services: worsening first with reasons, steady ones on one line.
- A service filter (`?service=search`) with that service's last 14 days.
- Data problems, with the source rows one click away.

I skipped the date filter and search. The morning question is "which service, and why".

## When a service is flagged

Normal is the 7 days before this week. A service is flagged when this week or today has:

- error rate up 50% and at least 0.2 points, or
- p95 up 50% and at least 50 ms.

Checking today catches a new problem (search on Oct 21). Checking the week catches one that has lasted. Whole weeks also cancel out the weekend dip in traffic.

## Data problems

| Problem | What I did |
|---|---|
| payments-api, Oct 12, listed twice | Counted once |
| `Payments-API` row on Oct 19 (row 152) | Excluded |
| web-gateway missing Oct 19 | Left as a gap |
| Negative cost, search, Oct 9 | Left out of cost |
| Missing p95, two rows | Treated as missing, not zero |
| Rows out of date order | Sorted by date |

Row 152 looks like web-gateway's missing row with the wrong name. Its numbers match web-gateway, not payments-api. I excluded it rather than guess.

When adding services together, each one is averaged over the days it reported. Otherwise the missing day counts as zero and shows a fake 6% rise in traffic.

## How it's built

Data file → `lib/clean.ts` → `lib/metrics.ts` → `api/overview.ts` → `public/app.js`

The maths runs once at startup; each request returns a ready answer. No framework or database: 241 read-only rows don't need one. I'd add SQLite once data arrives daily.

## Testing

- Tests use small made-up rows with answers worked out by hand.
- One test runs the real file: nothing flagged on Oct 20, search flagged on Oct 21.
- I removed one rule on purpose to make sure its test fails.
- CI runs the checks on every push.

## What I'd change

- Fixed targets per service, so a problem lasting over two weeks doesn't become "normal".
- Ask the data owner about row 152 and the negative cost.
- A small daily chart for the selected service.

## How I used Codex

Codex wrote the code. I made the decisions and reviewed each step. I changed its direction three times:
- It compared today with the days just before, which hid part of search's problem.
- It counted a missing day as zero.
- It hardcoded one bad row.

I also used a separate AI session to help me plan and to cross-check the data scan.
