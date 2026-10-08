// Token usage ledger: totals per day and model, and per chat. Counts come from
// the providers' own usage reports (estimated only when a provider sends none).
// Deylan does not know account prices or plan limits, so it reports tokens and
// lets the user set their own daily budget.

const KEEP_DAYS = 400;
export const dayKey = at => { const d = new Date(at); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const add = (target, { input, output }) => { target.input = (target.input || 0) + input; target.output = (target.output || 0) + output; target.calls = (target.calls || 0) + 1; return target; };

/** Records one model call; returns { crossed } when it pushes today past the daily budget. */
export function recordUsage(data, { provider, model, chatId, projectId = null, memberId = null, input = 0, output = 0, at = Date.now() }) {
  if (!(input > 0 || output > 0)) return {};
  const usage = data.usage ||= { days: {}, chats: {} };
  const day = dayKey(at); const selection = `${provider}:${model}`;
  const before = dayTotal(usage, day);
  add((usage.days[day] ||= {})[selection] ||= {}, { input, output });
  if (chatId) add(usage.chats[chatId] ||= {}, { input, output });
  // Per project and per member, by model, so each can be priced and limited.
  if (projectId) add(((usage.projects ||= {})[day] ||= {})[projectId] ||= {}, { input, output }) && add(((usage.projectModels ||= {})[day] ||= {})[`${projectId}|${selection}`] ||= {}, { input, output });
  if (projectId && memberId) add(((usage.members ||= {})[day] ||= {})[`${projectId}|${memberId}`] ||= {}, { input, output }) && add(((usage.memberModels ||= {})[day] ||= {})[`${projectId}|${memberId}|${selection}`] ||= {}, { input, output });
  for (const table of [usage.days, usage.projects, usage.projectModels, usage.members, usage.memberModels]) {
    if (!table) continue; const days = Object.keys(table);
    if (days.length > KEEP_DAYS) for (const old of days.sort().slice(0, days.length - KEEP_DAYS)) delete table[old];
  }
  const limit = data.settings?.dailyTokenLimit || 0; const after = before + input + output;
  return limit && before < limit && after >= limit ? { crossed: { limit, used: after } } : {};
}

export function dayTotal(usage, day) {
  return Object.values(usage?.days?.[day] || {}).reduce((sum, m) => sum + m.input + m.output, 0);
}

/** Summary for a period of `days` days ending today: totals, by model, by day. */
export function summarizeUsage(usage, { days = 30, now = Date.now() } = {}) {
  const keys = []; for (let i = days - 1; i >= 0; i--) { const d = new Date(now); d.setDate(d.getDate() - i); keys.push(dayKey(d)); }
  const models = {}; const total = { input: 0, output: 0, calls: 0 };
  const perDay = keys.map(day => {
    const entry = { day, input: 0, output: 0 };
    for (const [selection, m] of Object.entries(usage?.days?.[day] || {})) {
      entry.input += m.input; entry.output += m.output;
      const target = models[selection] ||= { selection, input: 0, output: 0, calls: 0 };
      target.input += m.input; target.output += m.output; target.calls += m.calls; total.input += m.input; total.output += m.output; total.calls += m.calls;
    }
    return entry;
  });
  return { total, perDay, models: Object.values(models).sort((a, b) => (b.input + b.output) - (a.input + a.output)) };
}

const used = entry => entry ? entry.input + entry.output : 0;
/** Tokens a member (or, without memberId, a project) used today. */
export function usedToday(usage, { projectId, memberId = null, at = Date.now() }) {
  const day = dayKey(at);
  return memberId ? used(usage?.members?.[day]?.[`${projectId}|${memberId}`]) : used(usage?.projects?.[day]?.[projectId]);
}

/** Estimated cost of tokens with the user's prices (USD per million tokens); null when no price is set. */
export function costOf(prices, selection, input, output) {
  const price = prices?.[selection]; if (!price) return null;
  return (input / 1e6) * (Number(price.input) || 0) + (output / 1e6) * (Number(price.output) || 0);
}

/** Per project and per member totals for the last `days` days, with estimated cost where prices are set. */
export function usageBreakdown(usage, prices, { days = 30, now = Date.now() } = {}) {
  const keys = new Set(); for (let i = days - 1; i >= 0; i--) { const d = new Date(now); d.setDate(d.getDate() - i); keys.add(dayKey(d)); }
  const collect = (table, models, keyOf) => {
    const out = new Map();
    for (const day of keys) {
      for (const [key, e] of Object.entries(table?.[day] || {})) { const row = out.get(key) || { key, ...keyOf(key), input: 0, output: 0, calls: 0, cost: null }; row.input += e.input; row.output += e.output; row.calls += e.calls; out.set(key, row); }
      for (const [key, e] of Object.entries(models?.[day] || {})) {
        const parts = key.split('|'); const selection = parts.pop(); const row = out.get(parts.join('|')); const cost = costOf(prices, selection, e.input, e.output);
        if (row && cost !== null) row.cost = (row.cost || 0) + cost;
      }
    }
    return [...out.values()].sort((a, b) => (b.input + b.output) - (a.input + a.output));
  };
  return {
    projects: collect(usage?.projects, usage?.projectModels, key => ({ projectId: key })),
    members: collect(usage?.members, usage?.memberModels, key => { const [projectId, memberId] = key.split('|'); return { projectId, memberId }; }),
  };
}
