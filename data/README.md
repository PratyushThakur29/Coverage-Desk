# Coverage Desk seed data

All names, emails, phone numbers, identifiers and prices here are made up. Company names are used only for realism.

"Today" for this assignment is **2026-10-30**. Prices run from 2024-10-01 to 2026-10-29.

The data has the kind of problems real exports have. Finding and handling them is part of the task.

## Files

| File | Rows (approx.) | One row is |
|---|---|---|
| `users.csv` | 15 | A person who can log in: analysts, RMs, one fund manager, one guest |
| `clients.csv` | 420 | A client, assigned to one RM by `rm_email` |
| `holdings.csv` | 2,100 | How many shares of a stock a client held on `as_of` |
| `calls.csv` | 170 | A recommendation published by an analyst |
| `corporate_actions.csv` | 8 | A split, bonus issue or ticker change |
| `prices.csv` | 12,800 | Closing price of a stock on a trading day |

## Columns and conventions

- **isin** identifies a security and never changes. **symbol** is the ticker and can change.
- **holdings.quantity / avg_cost**: in share terms as of `as_of` (after any splits up to that date). `avg_cost` is in rupees per share.
- **calls.rating**: BUY, HOLD or SELL.
- **calls.target_price / price_at_call**: rupees per share, in share terms on the day the call was published.
- **calls.published_at**: a timestamp. Times without a zone were entered in India (IST).
- **calls.horizon_months**: how long the analyst expects the target to take.
- **calls.replaces_call_id**: the earlier call this one replaces. Blank for the first call on a stock.
- **prices.close**: actual traded price on that day, **not adjusted** for later splits or bonuses.
- **corporate_actions.type / ratio**:
  - `split`, ratio `old_face_value:new_face_value`. `10:2` means each share becomes 5.
  - `bonus`, ratio `new:held`. `1:1` means one free share for each share held, so holdings double.
  - `symbol_change`, ratio `OLD:NEW` ticker, effective from `ex_date`.
  - On `ex_date` the price falls by the same factor the share count rises.
