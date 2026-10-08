import profiles from './model-profiles.json' with { type: 'json' };

export const EFFORT_LABELS = { default: 'Default', none: 'Instant', minimal: 'Minimal', low: 'Low', medium: 'Medium', high: 'High', xhigh: 'Extra High', max: 'Max', ultra: 'Ultra', thinking: 'Thinking' };
const LEVELS = Object.keys(EFFORT_LABELS).filter(x => x !== 'default');
const rating = value => Number.isFinite(value) ? Math.max(0, Math.min(10, value)) : null;
const supported = values => [...new Set((values || []).map(x => typeof x === 'string' ? x : x.reasoningEffort || x.effort).filter(x => LEVELS.includes(x)))];
const profileFor = (provider, id) => profiles[`${provider}:${id}`] || profiles[`${provider}:${id?.replace(/-\d{8}$/, '').replace(/\[[^\]]*\]$/, '')}`] || (provider === 'gemini' ? geminiProfile(id) : {});

/**
 * Gemini families: reasoning levels and estimated workload ratings, so Auto can
 * rank Gemini models next to the others. Gemini 3 uses thinking levels; Gemini
 * 2.5 uses a thinking token budget (Pro cannot turn thinking off).
 */
function geminiProfile(id = '') {
  const lite = /flash-lite/.test(id); const flash = /flash/.test(id); const v3 = /^gemini-3/.test(id);
  const apiEfforts = v3 ? (flash ? ['minimal', 'low', 'medium', 'high'] : ['low', 'high']) : /^gemini-2\.5-pro/.test(id) ? ['low', 'medium', 'high'] : /^gemini-2\.5-flash/.test(id) ? ['none', 'low', 'medium', 'high'] : [];
  const r = lite ? { coding: 5, reasoning: 5, design: 5, speed: 10, relativeCost: 1 } : flash ? { coding: v3 ? 8 : 7, reasoning: v3 ? 8 : 7, design: 6, speed: 8, relativeCost: 3 } : { coding: v3 ? 9 : 8, reasoning: 9, design: v3 ? 8 : 7, speed: 5, relativeCost: v3 ? 7 : 6 };
  return { ...r, apiEfforts, vision: true, tools: true, description: lite ? 'Fastest, lowest-cost Gemini.' : flash ? 'Fast Gemini for everyday tasks.' : 'Gemini for complex reasoning and code.' };
}
const GEMINI_BUDGETS = { none: 0, minimal: 512, low: 1024, medium: 8192, high: 24576 };
/** Gemini `thinkingConfig` for a reasoning effort, or null for the model's default. */
export function geminiThinking(model, effort = 'default') {
  if (!effort || effort === 'default') return null;
  if (/^gemini-3/.test(model)) return { thinkingLevel: effort === 'none' ? 'minimal' : effort === 'xhigh' || effort === 'max' ? 'high' : effort };
  if (effort === 'none' && /pro/.test(model)) return { thinkingBudget: 128 };
  return { thinkingBudget: GEMINI_BUDGETS[effort] ?? -1 };
}
const FAMILIES = ['opus', 'sonnet', 'haiku', 'fable'];
const cap = w => w[0].toUpperCase() + w.slice(1);
/**
 * Claude names with their version: "Claude Opus 4.6", not just "Opus".
 * The version comes from the full model id (claude-opus-4-6-20260101), else
 * from the catalog text ("Opus 4.6 · Most capable"); an alias with no version
 * anywhere says it follows the newest one.
 */
export function claudeLabel(raw, id) {
  const given = String(raw.label || raw.displayName || raw.display_name || '').trim();
  const text = [given, raw.description, raw.resolvedModel, id].filter(Boolean).join(' ');
  const fromId = /claude-(opus|sonnet|haiku|fable)-(\d+)(?:[-.](\d{1,2}))?(?![\d])/i.exec(`${raw.resolvedModel || ''} ${id || ''}`)
    || /claude-(\d+)(?:[-.](\d{1,2}))?-(opus|sonnet|haiku|fable)/i.exec(`${raw.resolvedModel || ''} ${id || ''}`);
  const fromText = /\b(opus|sonnet|haiku|fable)\s+(\d+(?:\.\d+)?)\b/i.exec(text);
  let family = null, version = null;
  if (fromId) { if (FAMILIES.includes(fromId[1].toLowerCase())) { family = fromId[1]; version = fromId[3] ? `${fromId[2]}.${fromId[3]}` : fromId[2]; } else { family = fromId[3]; version = fromId[2] ? `${fromId[1]}.${fromId[2]}` : fromId[1]; } }
  else if (fromText) { family = fromText[1]; version = fromText[2]; }
  else { const f = FAMILIES.find(x => new RegExp(`\\b${x}\\b`, 'i').test(`${given} ${id}`)); if (f) family = f; }
  if (!family) return given || id;
  const extras = [/\[1m\]|1m context/i.test(text) ? '1M context' : null, /\bdefault\b|recommended/i.test(`${raw.value || ''} ${given}`) && !version ? 'default' : null].filter(Boolean);
  return `Claude ${cap(family.toLowerCase())} ${version || '(newest)'}${extras.length ? ` · ${extras.join(' · ')}` : ''}`.replace(/\s+/g, ' ').trim();
}

export function normalizeModel(provider, raw, transport = 'api') {
  const id = raw.id || raw.model || raw.value;
  const profile = profileFor(provider, raw.resolvedModel || id);
  const c = raw.capabilities || {};
  const advertised = raw.supportedReasoningEfforts ?? raw.supportedEffortLevels ?? (raw.supportsEffort === false ? [] : c.supportedEfforts);
  const apiEffort = c.reasoning_effort;
  const effortFlags = apiEffort ? LEVELS.filter(level => apiEffort[level]?.supported === true) : null;
  const efforts = supported(advertised ?? effortFlags ?? profile[transport + 'Efforts'] ?? []);
  const adaptive = c.thinking?.types?.adaptive?.supported;
  const legacy = c.thinking?.types?.enabled?.supported;
  const budget = !efforts.length && (legacy || profile[transport + 'Thinking'] === 'enabled');
  return { id, label: provider === 'anthropic' ? claudeLabel(raw, id) : raw.label || raw.displayName || raw.display_name || raw.value || id, description: raw.description || profile.description || '', capabilities: {
    supportedEfforts: budget ? ['none', 'thinking'] : efforts,
    defaultEffort: raw.defaultReasoningEffort || c.defaultEffort || profile.defaultEffort || 'default',
    reasoningControl: budget ? 'budget' : efforts.length ? 'effort' : null,
    thinking: adaptive || raw.supportsAdaptiveThinking ? 'adaptive' : legacy ? 'enabled' : profile[transport + 'Thinking'] || null,
    contextWindow: raw.max_input_tokens || raw.contextWindow || c.contextWindow || profile[transport + 'ContextWindow'] || profile.contextWindow || null,
    vision: raw.inputModalities ? raw.inputModalities.includes('image') : c.vision?.supported ?? c.vision ?? profile.vision ?? null,
    tools: c.toolUse?.supported ?? c.tools ?? profile.tools ?? null,
    coding: rating(c.coding ?? profile.coding), reasoning: rating(c.reasoning ?? profile.reasoning), design: rating(c.design ?? profile.design),
    speed: rating(c.speed ?? profile.speed), relativeCost: rating(c.relativeCost ?? profile.relativeCost),
    usageCredits: Boolean(raw.requiresUsageCredits ?? c.usageCredits ?? (/\b(extra usage|usage credits|billed (separately|as usage))\b/i.test(raw.description || '') || profile.usageCredits)),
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
/**
 * Why a model cannot be used right now, or null. Models that bill usage credits
 * stay locked until the user says their plan has credits; models the provider
 * refused for missing credits are locked until the user clears them.
 */
export function modelLock(settings, selection, info = modelInfo(settings, selection)) {
  if (!selection || selection === 'AUTO') return null;
  const provider = selection.split(':')[0];
  if (settings.usageCredits?.[provider]) return null;
  if (settings.creditLocked?.[selection]) return 'Needs usage credits. Your account refused this model for missing credits.';
  // Catalogs saved before a model was known to bill credits are covered by its profile.
  if (info?.capabilities?.usageCredits || profileFor(provider, selection.slice(provider.length + 1)).usageCredits) return 'Needs usage credits. Turn on usage credits in Settings → Models to use it.';
  return null;
}
/** Every connected model with its lock state, for menus. */
export function listModels(settings, accounts) {
  return Object.entries(accounts).filter(([, connected]) => connected).flatMap(([provider]) => {
    const entries = [...(settings.modelCatalog[provider] || [])]; const id = settings.models[provider];
    if (id && !entries.some(m => m.id === id)) entries.push({ id });
    return entries.map(m => { const selection = `${provider}:${m.id}`; const info = modelInfo(settings, selection); return { ...info, provider, model: m.id, selection, locked: modelLock(settings, selection, info) }; });
  });
}
/** Models Auto, Dev Mode and the Director may choose: connected and not locked. */
export function availableModels(settings, accounts) {
  return listModels(settings, accounts).filter(m => !m.locked && (m.provider !== 'ollama' || settings.ollama?.auto !== false));
}

const CREDIT_ERROR = /usage credits?|extra usage|out of credits|credit balance|insufficient[_ ]quota|purchase (more )?credits|requires? (additional |more )?credits|billing (is )?(not active|required)|add (a )?payment|quota exceeded/i;
/** True when a provider error means the account lacks credits for this model. */
export const isCreditError = message => CREDIT_ERROR.test(String(message || ''));

const COMPLEX = /\b(architect(ure)?|design (a|the) system|refactor|migrat(e|ion)|optimi[sz]e|performance|concurren|race condition|deadlock|security|vulnerab|exploit|prove|proof|algorithm|from scratch|complete game|whole (game|app|project)|multiplayer|datastore|database|schema|debug(ging)?|root cause|investigate|across (the )?(project|codebase|files)|multiple files|end[- ]to[- ]end|pipeline|framework|integrat(e|ion))\b/gi;
const CODE = /\b(code|script|luau?|python|javascript|typescript|function|module|class|bug|error|exception|stack trace|compile|test|api|remote(event|function)?|server|client|implement|build|fix)\b|```|=>|\(\)|;\s*$/gim;
const DESIGN = /\b(ui|ux|gui|hud|button|menu|screen|layout|design|style|css|colou?r|font|icon|animation|tween|visual|model(ing)?|mesh|texture|material|render|scene|blender|shader|logo)\b/gi;
const REASONING = /\b(why|explain|compare|plan|strategy|trade-?offs?|analy[sz]e|evaluate|decide|reason|math|calculate|estimate|research)\b/gi;
const TRIVIAL = /^(hi|hey|hello|yo|thanks?( you)?|thx|ok(ay)?|cool|nice|great|sure|yes|no|lol|bye)[\s!.?]*$/i;
const count = (text, pattern) => (String(text).match(pattern) || []).length;

/**
 * Estimates how demanding a prompt is, locally and without a model call, so Auto
 * can pick a model and effort. Returns { difficulty 1..5, skills, label, signals }.
 */
export function assessPrompt(text, { images = 0, turns = 0 } = {}) {
  const value = String(text || '').trim();
  const words = value ? value.split(/\s+/).length : 0;
  const lines = value.split('\n').length;
  const complex = count(value, COMPLEX), code = count(value, CODE), design = count(value, DESIGN), reasoning = count(value, REASONING);
  let score = 0; const signals = [];
  if (TRIVIAL.test(value)) return { difficulty: 1, skills: { reasoning: 1 }, label: 'Quick reply', signals: ['short message'] };
  if (words > 25) { score += 1; signals.push('detailed request'); }
  if (words > 120 || lines > 15) { score += 1; signals.push('long request'); }
  if (/```/.test(value) || lines > 40) { score += 1; signals.push('includes code'); }
  if (complex) { score += Math.min(2, complex); signals.push('complex task'); }
  if (code >= 2) { score += 1; signals.push('coding'); }
  if (reasoning >= 2) { score += 1; signals.push('analysis'); }
  if (images) { score += 1; signals.push('images'); }
  if (turns > 12) { score += 1; signals.push('long conversation'); }
  const difficulty = Math.max(1, Math.min(5, 1 + score));
  const skills = { coding: Math.min(3, code ? 1 + Math.min(2, Math.floor(code / 2)) : 0), design: Math.min(3, design ? 1 + Math.min(2, Math.floor(design / 2)) : 0), reasoning: Math.min(3, 1 + Math.min(2, complex + Math.floor(reasoning / 2))) };
  const label = ['Quick reply', 'Simple task', 'Standard task', 'Complex task', 'Hard task'][difficulty - 1];
  return { difficulty, skills, label, signals };
}
export function rankModels(models, requirements = {}) {
  const difficulty = Math.max(1, Math.min(5, Number(requirements.difficulty) || 3));
  return models.filter(m => (!requirements.vision || m.capabilities.vision !== false) && (!requirements.tools || m.capabilities.tools !== false) && (!requirements.contextTokens || !m.capabilities.contextWindow || m.capabilities.contextWindow >= requirements.contextTokens)).map(m => {
    const c = m.capabilities; const r = name => c[name] ?? 5;
    const weights = requirements.skills || { reasoning: 1 };
    const skill = ['coding', 'reasoning', 'design'].reduce((sum, name) => sum + r(name) * Math.max(0, Math.min(3, Number(weights[name]) || 0)), 0);
    // Local models are free and private: preferred for quick replies, rarely for hard work.
    const learned = requirements.bias ? requirements.bias(m.selection) * 1.5 : 0;
    const local = m.provider === 'ollama' ? (difficulty <= 2 ? 6 : -2 * (difficulty - 2)) : 0;
    return { ...m, score: skill * (difficulty >= 4 ? 2 : 1) + r('speed') * (6 - difficulty) * .35 - r('relativeCost') * (difficulty <= 2 ? .6 : .1) + local + learned };
  }).sort((a, b) => b.score - a.score || a.selection.localeCompare(b.selection));
}
export function chooseEffort(model, difficulty = 3, preferred = 'default') {
  const levels = model.capabilities.supportedEfforts;
  if (preferred !== 'default' && levels.includes(preferred)) return preferred;
  const targets = difficulty >= 5 ? ['xhigh', 'high', 'max', 'medium', 'thinking', 'low'] : difficulty >= 4 ? ['high', 'xhigh', 'medium', 'thinking', 'low'] : difficulty >= 3 ? ['medium', 'high', 'thinking', 'low'] : difficulty >= 2 ? ['low', 'minimal', 'none', 'medium'] : ['none', 'minimal', 'low', 'medium'];
  return targets.find(x => levels.includes(x)) || 'default';
}
