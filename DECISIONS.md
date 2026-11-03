# Decisions

"Today" is fixed at **2026-10-30** (`APP_TODAY`). Every rule below appears in the import log with the exact row.

## Data problems and what I did

| File | Problem | What I did |
|---|---|---|
| prices | 3 one-day ×10 spikes (SBIN, KOTAKBANK, ASIANPAINT) and one close of 0 (MARUTI) | Dropped. A spike that reverts the next day, with no corporate action, is a bad tick, and it would falsely mark targets as hit. |
| prices | A few missing trading days | Kept the gap and carried the last close forward. |
| corporate_actions | Wipro 1:1 bonus listed twice | Dropped the duplicate. Prices only halve once, and applying it twice would quarter the adjusted price. |
| calls | CL1108 duplicated | Dropped the second copy. |
| calls | CL1166 replaces CL1070, which CL1071 had already replaced 3 minutes earlier (different analyst, same numbers) | Dropped. This is the two-analyst race, and the first one wins, same as the app. |
| calls | CL1126 replaces CL0999, which doesn't exist | Re-linked it to CL1125, the previous call on that stock. |
| calls | CL1162 says it replaces CL1026, but CL1026 was published six days later | Dropped, because a call can't replace one that doesn't exist yet. **This is the decision I'm least sure about** (see below). |
| calls | Mixed-case ratings; timestamps in `Z`, `+05:30` and no zone | Upper-cased. No zone means IST, as the README says. All date logic uses the Indian calendar day (so `2026-10-22T22:30Z` is 23 Oct). |
| calls | CL1097 has no target | Kept. Distance and hit status show "n/a". |
| clients | C0058 duplicated; RM emails with spaces and capitals; 5 date formats; names in caps or with extra spaces | Dropped the duplicate, trimmed and lower-cased emails, parsed dates (`dd/mm/yyyy` read as Indian, day first), tidied names. |
| clients | 14 people entered twice under new IDs (C04xx), e.g. "N. Khan" = Nikhil Khan | Merged when the phone number matches (after normalising +91/0 prefixes) **and** the surname and first initial match. Kept the older ID. In 3 cases the RMs disagreed; I kept the original record's RM and logged it. Same phone with a different name is kept as separate people. |
| holdings | Quantities like `1,200`; 0 and negative quantities; blank avg_cost | Parsed the commas. Dropped 0 and negatives (no short positions in a wealth book). Kept blank cost as unknown. |
| holdings | Blank ISINs, symbols with stray spaces and case, `ZOMATO` vs `ETERNAL` | Filled ISINs from the symbol, using the ticker change. Everything is keyed on ISIN. |
| holdings | Unknown clients C0900–C0905; unknown stock PAYTMX | Dropped. |
| holdings | 30 rows from an older snapshot (2026-06-30) | Kept the latest snapshot per client and stock. |
| holdings | Merged clients both holding the same stock | Summed the quantities and used a weighted-average cost. |

## Performance rules

- Returns use `price_at_call` divided by the split/bonus factor up to the price date. A split `10:2` is a factor of 5, a bonus `1:1` is a factor of 2.
- **Target reached** means any close inside the horizon (adjusted back into the call's share terms) at or beyond the target. BUY looks up, SELL looks down, and HOLD looks towards wherever the target is. A call published after 15:30 IST starts counting from the next day's close.
- A replaced or withdrawn call is judged up to the day it closed ("closed early" if it hadn't hit by then).
- Holdings quantities are converted into today's share terms before computing exposure.

## Left out

- Pagination and virtualisation (the dashboard groups by client and renders at most 300 rows; 2,000 holdings is one SQL query plus in-memory maths).
- Editing clients or holdings, password reset, rate limiting, audit trail for logins.
- Calls published inside the app get today's real date, which is after the fixed `APP_TODAY`, so they show no return yet.
- Unread alerts are kept forever; nothing expires them.

## What breaks first with real users

1. **The in-memory price cache.** It's loaded once at start-up, so daily prices need a restart (or a reload hook). It's also per process, which breaks if we run more than one server.
2. **WebSockets on more than one server.** The hub is in-process. A second instance would need Postgres `LISTEN/NOTIFY` or Redis pub/sub.
3. **Client de-duplication by phone.** Families share numbers, so it will merge the wrong people. Real systems need a proper client master with PAN/KYC ids.

## Least sure about

**CL1162.** It's an INFY HOLD published 23 Oct that claims to replace CL1026, which was published on 29 Oct. I dropped it. It could also be a typo in either timestamp, or it may have been meant to replace CL1025. Dropping it means the live INFY call is CL1026 (BUY). If the 29 Oct timestamp is the wrong one, the live call should be this HOLD instead, and that would change what RMs see.
