// Client-ready summary of a call and its history.
// Uses OpenRouter if OPENROUTER_API_KEY is set, else Ollama if OLLAMA_URL is set, else a
// plain template. The prompt is built only from data the caller is allowed to see: the call
// chain (visible to every RM) and, optionally, one client's position that the route has
// already checked belongs to this RM. No other client data goes in.
import type { CallDTO, PositionDTO } from "../shared/types";

const pct = (x: number | null) => (x === null ? "n/a" : `${(x * 100).toFixed(1)}%`);
const inr = (x: number | null) => (x === null ? "n/a" : `₹${x.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`);

export function buildFacts(chain: CallDTO[], position: PositionDTO | null): string {
  const lines = chain.map((c) => {
    const p = c.performance;
    return [
      `- ${c.id} (${c.status}) published ${c.publishedAt.slice(0, 10)} by ${c.analystName}: ${c.rating} ${c.symbolAtCall}, target ${inr(c.targetPrice)}, horizon ${c.horizonMonths} months, price at call ${inr(c.priceAtCall)}.`,
      `  Return since publication ${pct(p.returnPct)}; distance to target ${pct(p.distanceToTargetPct)}; target status: ${p.targetStatus}${p.targetHitOn ? ` on ${p.targetHitOn}` : ""}.`,
      c.withdrawnReason ? `  Withdrawn: ${c.withdrawnReason}` : "",
      c.rationale ? `  Analyst rationale: ${c.rationale}` : "",
    ]
      .filter(Boolean)
      .join("\n");
  });
  const pos = position ? `\nClient position: ${position.quantity} shares of ${position.symbol}, worth ${inr(position.exposure)}.` : "";
  return `Stock: ${chain.at(-1)?.symbol ?? ""}\nCall history, oldest first:\n${lines.join("\n")}${pos}\n(Prices adjusted for splits/bonuses.)`;
}

export function templateSummary(chain: CallDTO[], position: PositionDTO | null): string {
  const cur = chain.at(-1);
  if (!cur) return "No call found.";
  const p = cur.performance;
  const parts: string[] = [];
  if (cur.status === "withdrawn") parts.push(`We have withdrawn our ${cur.rating} view on ${cur.symbol}${cur.withdrawnReason ? ` (${cur.withdrawnReason})` : ""}.`);
  else parts.push(`Our current view on ${cur.symbol} is ${cur.rating}${cur.targetPrice ? ` with a target of ${inr(p.targetPriceAdjusted)}` : ""} over ${cur.horizonMonths} months.`);
  if (p.returnPct !== null) parts.push(`Since we published it on ${cur.publishedAt.slice(0, 10)}, the stock has moved ${pct(p.returnPct)}.`);
  if (p.targetStatus === "hit") parts.push(`It reached our target on ${p.targetHitOn}.`);
  else if (p.distanceToTargetPct !== null && cur.status === "active") parts.push(`It is ${pct(Math.abs(p.distanceToTargetPct))} away from the target.`);
  if (chain.length > 1) {
    const prev = chain[chain.length - 2]!;
    parts.push(`This replaced our earlier ${prev.rating} call from ${prev.publishedAt.slice(0, 10)}; we have published ${chain.length} calls on this stock in total.`);
  }
  if (position) parts.push(`You hold ${position.quantity} shares, currently worth about ${inr(position.exposure)}.`);
  parts.push("This is not a guarantee of future returns.");
  return parts.join(" ");
}

const SYSTEM = `You write short notes (under 120 words) that a relationship manager can forward to a client.
Plain English, no jargon, no markdown. Use only the facts given. Never invent numbers.
Say what our current view is, how it has done, and how it changed over time. End with a one-line reminder that this is not a guarantee.`;

export async function summarise(chain: CallDTO[], position: PositionDTO | null): Promise<{ text: string; source: string }> {
  const facts = buildFacts(chain, position);
  try {
    if (process.env.OPENROUTER_API_KEY) {
      const model = process.env.OPENROUTER_MODEL || "meta-llama/llama-3.3-70b-instruct:free";
      const res = await fetch("https://openrouter.ai/api/v1/chat/completions", {
        method: "POST",
        headers: { Authorization: `Bearer ${process.env.OPENROUTER_API_KEY}`, "Content-Type": "application/json" },
        body: JSON.stringify({ model, messages: [{ role: "system", content: SYSTEM }, { role: "user", content: facts }] }),
        signal: AbortSignal.timeout(20_000),
      });
      if (!res.ok) throw new Error(`OpenRouter ${res.status}`);
      const json = (await res.json()) as { choices?: { message?: { content?: string } }[] };
      const text = json.choices?.[0]?.message?.content?.trim();
      if (text) return { text, source: `openrouter:${model}` };
    } else if (process.env.OLLAMA_URL) {
      const model = process.env.OLLAMA_MODEL || "llama3.2";
      const res = await fetch(`${process.env.OLLAMA_URL.replace(/\/$/, "")}/api/chat`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ model, stream: false, messages: [{ role: "system", content: SYSTEM }, { role: "user", content: facts }] }),
        signal: AbortSignal.timeout(60_000),
      });
      if (!res.ok) throw new Error(`Ollama ${res.status}`);
      const json = (await res.json()) as { message?: { content?: string } };
      const text = json.message?.content?.trim();
      if (text) return { text, source: `ollama:${model}` };
    }
  } catch (e) {
    console.warn("AI summary failed, using template:", (e as Error).message);
  }
  return { text: templateSummary(chain, position), source: "template" };
}
