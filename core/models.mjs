import profiles from './model-profiles.json' with { type: 'json' };

export const EFFORT_LABELS = { default: 'Default', none: 'Instant', minimal: 'Minimal', low: 'Low', medium: 'Medium', high: 'High', xhigh: 'Extra High', max: 'Max', ultra: 'Ultra', thinking: 'Thinking' };
const LEVELS = Object.keys(EFFORT_LABELS).filter(x => x !== 'default');
const rating = value => Number.isFinite(value) ? Math.max(0, Math.min(10, value)) : null;
const supported = values => [...new Set((values || []).map(x => typeof x === 'string' ? x : x.reasoningEffort || x.effort).filter(x => LEVELS.includes(x)))];
export function normalizeModel(provider, raw, transport = 'api') {
  const id = raw.id || raw.model || raw.value;
  const profileId = raw.resolvedModel || id;
  const profile = profiles[`${provider}:${profileId}`] || profiles[`${provider}:${profileId?.replace(/-\d{8}$/, '')}`] || {};
  const c = raw.capabilities || {};
  const advertised = raw.supportedReasoningEfforts ?? raw.supportedEffortLevels ?? (raw.supportsEffort === false ? [] : c.supportedEfforts);
  const apiEffort = c.reasoning_effort;
  const effortFlags = apiEffort ? LEVELS.filter(level => apiEffort[level]?.supported === true) : null;
  const efforts = supported(advertised ?? effortFlags ?? profile[transport + 'Efforts'] ?? []);
  const adaptive = c.thinking?.types?.adaptive?.supported;
  const legacy = c.thinking?.types?.enabled?.supported;
  const budget = !efforts.length && (legacy || profile[transport + 'Thinking'] === 'enabled');
  return { id, label: raw.label || raw.displayName || raw.display_name || raw.value || id, description: raw.description || profile.description || '', capabilities: {
    supportedEfforts: budget ? ['none', 'thinking'] : efforts,
    defaultEffort: raw.defaultReasoningEffort || c.defaultEffort || profile.defaultEffort || 'default',
    reasoningControl: budget ? 'budget' : efforts.length ? 'effort' : null,
    thinking: adaptive || raw.supportsAdaptiveThinking ? 'adaptive' : legacy ? 'enabled' : profile[transport + 'Thinking'] || null,
    contextWindow: raw.max_input_tokens || raw.contextWindow || c.contextWindow || profile[transport + 'ContextWindow'] || profile.contextWindow || null,
    vision: raw.inputModalities ? raw.inputModalities.includes('image') : c.vision?.supported ?? c.vision ?? profile.vision ?? null,
    tools: c.toolUse?.supported ?? c.tools ?? profile.tools ?? null,
    coding: rating(c.coding ?? profile.coding), reasoning: rating(c.reasoning ?? profile.reasoning), design: rating(c.design ?? profile.design),
    speed: rating(c.speed ?? profile.speed), relativeCost: rating(c.relativeCost ?? profile.relativeCost),
    source: advertised !== undefined || apiEffort || adaptive || legacy ? 'provider metadata' : profile.description ? 'documented profile' : 'unknown',
    rankingSource: 'Estimated workload ratings; not benchmarks or pricing', transport,
  } };
}
export function modelInfo(settings, selection) {
  if (!selection || selection === 'AUTO') return null;
  const [provider, ...rest] = selection.split(':'); const id = rest.join(':');
  const raw = settings.modelCatalog[provider]?.find(m => m.id === id);
  return raw?.capabilities ? raw : normalizeModel(provider, raw || { id }, settings.accountMethods?.[provider] === 'subscription' ? 'subscription' : 'api');
}
export function validateEffort(settings, selection, effort = 'default') {
  if (effort === 'default') return effort;
  if (selection === 'AUTO' || !modelInfo(settings, selection)?.capabilities.supportedEfforts.includes(effort)) throw new Error('This reasoning setting is not supported by the selected model. Refresh its model list or use Default.');
  return effort;
}
export function availableModels(settings, accounts) {
  return Object.entries(accounts).filter(([, connected]) => connected).flatMap(([provider]) => {
    const entries = [...(settings.modelCatalog[provider] || [])]; const id = settings.models[provider];
    if (id && !entries.some(m => m.id === id)) entries.push({ id });
    return entries.map(m => ({ ...modelInfo(settings, `${provider}:${m.id}`), provider, model: m.id, selection: `${provider}:${m.id}` }));
  });
}
export function rankModels(models, requirements = {}) {
  const difficulty = Math.max(1, Math.min(5, Number(requirements.difficulty) || 3));
  return models.filter(m => (!requirements.vision || m.capabilities.vision !== false) && (!requirements.tools || m.capabilities.tools !== false) && (!requirements.contextTokens || !m.capabilities.contextWindow || m.capabilities.contextWindow >= requirements.contextTokens)).map(m => {
    const c = m.capabilities; const r = name => c[name] ?? 5;
    const weights = requirements.skills || { reasoning: 1 };
    const skill = ['coding', 'reasoning', 'design'].reduce((sum, name) => sum + r(name) * Math.max(0, Math.min(3, Number(weights[name]) || 0)), 0);
    return { ...m, score: skill * (difficulty >= 4 ? 2 : 1) + r('speed') * (6 - difficulty) * .35 - r('relativeCost') * (difficulty <= 2 ? .6 : .1) };
  }).sort((a, b) => b.score - a.score || a.selection.localeCompare(b.selection));
}
export function chooseEffort(model, difficulty = 3, preferred = 'default') {
  const levels = model.capabilities.supportedEfforts;
  if (preferred !== 'default' && levels.includes(preferred)) return preferred;
  const targets = difficulty >= 5 ? ['xhigh', 'high', 'max', 'medium', 'thinking', 'low'] : difficulty >= 4 ? ['high', 'xhigh', 'medium', 'thinking', 'low'] : difficulty >= 3 ? ['medium', 'high', 'thinking', 'low'] : ['low', 'minimal', 'none', 'medium'];
  return targets.find(x => levels.includes(x)) || 'default';
}
