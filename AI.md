# AI use

**Tool:** Claude (Anthropic), working in my project folder. I used it to profile the CSVs, write most of the code and tests, and draft these docs. I reviewed, ran and tested everything, and decided the data rules myself.

## Where it got things wrong and how I caught it

1. **It threw away real holdings when merging duplicate clients.** Its first import treated "the same stock held under two merged client IDs on the same date" as a duplicate row and dropped one of them. I checked the dropped lines against the CSV: the quantities and costs were different (e.g. C0213 with 75 BAJFINANCE vs C0412 with 750), so these were real separate positions. We changed the rule to sum the quantities and average the cost.

2. **App-generated call IDs clashed with a dropped CSV row.** New calls were numbered max+1, and the first one came out as `CL1166`. That's the same ID as a row the import had *dropped*, so the import log and the app would have shown two different "CL1166"s. I spotted it in the end-to-end test output. App calls now start at `CL2001`.

3. **Wrong library API.** It used `numeric(..., { mode: "number" })` in the Drizzle schema, which doesn't exist in the Drizzle version we pinned. `npm run check` caught it, and we replaced it with a small custom column type.

4. **A middleware that never called `next()`.** The first version of the "load the logged-in user" middleware reused a helper that only handles errors, so every request would have hung. I caught it reading the code before running it.

4. **Unexpected OpenRouter Setup.** The AI provided OpenRouter API and Ollama URL options despite requesting only one; nevertheless, I retained OpenRouter setup but chose to run all tasks directly through local Ollama.
