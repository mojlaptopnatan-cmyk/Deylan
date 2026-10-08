import { withoutVersions, versionSummary } from './history.mjs';
import { usageTokens } from './streaming.mjs';
import { newId } from './store.mjs';
import { availableModels, chooseEffort, isCreditError, rankModels } from './models.mjs';
import { memberPrompt, memberTools } from './members.mjs';
import { robloxClient } from './playtest.mjs';

const plain = (value, limit = 8000) => String(value || '').slice(0, limit);
export function publicChat(chat) {
  const copy = { ...chat };
  if (chat.messages?.some(m => m.versions || m.undo || m.files)) copy.messages = chat.messages.map(m => {
    let out = m.versions ? { ...withoutVersions([m])[0], versions: versionSummary(m) } : m;
    // The window sees what changed, not where recovery copies live.
    // File chips only; contents stay in the main process.
    if (m.files) out = { ...out, files: m.files.map(({ text, ...f }) => f) };
    if (m.undo) out = { ...out, undo: { kind: m.undo.kind, path: m.undo.path, fromPath: m.undo.fromPath, undoneAt: m.undo.undoneAt || null } };
    return out;
  });
  if (chat.orchestration) copy.orchestration = { ...chat.orchestration, agents: chat.orchestration.agents.map(({ messages, execution, ...node }) => node) };
  // Earlier runs travel slimmed: the channel shows their conversation, not every full result.
  if (chat.runs?.length) copy.runs = chat.runs.map(r => ({ ...r, activity: (r.activity || []).slice(-30), agents: (r.agents || []).map(({ messages, execution, ...node }) => ({ ...node, result: plain(node.result, 1500) })), feed: (r.feed || []).map(f => f.text?.length > 2000 ? { ...f, text: f.text.slice(0, 2000) + '…' } : f) }));
  return copy;
}
/** A finished run kept for the chat's run history (no transcripts). */
export function archiveRun(o) {
  return { ...o, activity: (o.activity || []).slice(-60), feed: (o.feed || []).slice(-200).map(f => f.text?.length > 1500 ? { ...f, text: f.text.slice(0, 1500) + '…' } : f), agents: (o.agents || []).map(({ messages, execution, ...node }) => node) };
}
export class ActionQueue {
  constructor() { this.tail = Promise.resolve(); }
  async run(operation, signal) {
    let release; const next = new Promise(r => release = r); const previous = this.tail; this.tail = previous.then(() => next);
    let abort;
    try {
      signal.throwIfAborted();
      await new Promise((resolve, reject) => {
        abort = () => reject(signal.reason || new Error('Task cancelled.'));
        signal.addEventListener('abort', abort, { once: true });
        previous.then(resolve, reject);
      });
      signal.removeEventListener('abort', abort); signal.throwIfAborted();
      return await operation();
    } finally { if (abort) signal.removeEventListener('abort', abort); release(); }
  }
}

// Dev Mode: one lead on the strongest model owns the request end to end, with the whole
// conversation, every tool its permissions allow and room for long scripts. It works itself
// and hands independent parts to teammates who run at the same time and report back.
// No JSON plans or review rounds: the lead checks the work with tools and answers.
const LEAD_PROMPT = ({ name, team, parallel, facts }) => `MYAI_DEV_LEAD
You are ${name}, leading Dev Mode. You own this request end to end, like a senior developer: inspect the real current state with tools, make the changes, verify them (read back what you wrote, run tests or a playtest when those tools exist), fix what is wrong, and finish.
Teamwork: the delegate tool hands tasks to teammates who work at the same time as each other (up to ${parallel} at once) and report back with what they did. Delegate when it saves time or the work is big: independent parts of a feature (for example server systems and the UI), or a check that can run while you build. Do quick or tightly connected work yourself. Teammates only see your brief and the user's request, not this conversation: give each a complete brief (what exists, exact files or instances, names to use, what done means). After they report, check their work with tools before you rely on it.${team ? `\nYour team: ${team}.` : ''}
Never ask the user to confirm anything and never wait: nobody answers during the run. When something is ambiguous, make the most reasonable choice and say which. A tool that returns no output or an unclear result is not a failure: check the actual state and carry on. Only when something truly cannot be done (a connection or permission the user must provide) say exactly what they must do, after finishing everything else; start your reply with "BLOCKED:" only when nothing could be done at all.
${facts}
Short notes in between are posted to the team chat. Your final reply goes to the user: what was done (concrete files, instances, how to try it), what you verified and how, and anything still open.`;
const TEAMMATE_PROMPT = ({ role, lead, brief, request, facts, readOnly }) => `MYAI_DEV_TEAMMATE
Role: ${role}. ${lead} gave you this task in Dev Mode. Do it completely with your tools: inspect the current state first, then make the changes${readOnly ? ' (this task is read-only: inspect and report, change nothing)' : ''}, and verify them. Never ask for confirmation and never wait; when something is ambiguous, make the reasonable choice and say which. You have every tool your permissions allow, so use them instead of asking for more. A tool that returns no output is not a failure: check the actual state. ${facts}
Finish with a short report for ${lead}: exactly what you changed (paths or instances), how you verified it, and anything you could not do and why.
The user's request: ${request}
Your task: ${brief}`;

export class Orchestrator {
  constructor(agent) { this.agent = agent; }
  async run(chat, project, context, signal) {
    const a = this.agent, settings = a.store.data.settings;
    const registry = availableModels(settings, a.providers.accounts ? a.providers.accounts() : a.vault.status());
    if (!registry.length) throw new Error('Connect an account and choose an available model before using Dev Mode.');
    const imageTask = context.messages.some(m => m.images?.length);
    const contextTokens = Math.ceil(context.system.length / 3 + context.messages.reduce((sum, m) => sum + (m.text?.length || 0), 0) / 3);
    // The strongest connected model leads; teammates use it too unless a member has its own model.
    const candidates = rankModels(registry, { difficulty: 5, skills: { coding: 3, reasoning: 3 }, vision: imageTask, tools: true, contextTokens });
    if (!candidates.length) throw new Error('No connected model supports the required inputs and context.');
    let leadModel = { ...candidates[0], effort: chooseEffort(candidates[0], 4) };
    const limits = {
      calls: settings.autoMaxCalls && settings.autoMaxCalls !== 48 ? settings.autoMaxCalls : 100,
      parallel: Math.min(4, settings.autoParallel || 3), teammates: (settings.autoMaxAgents || 8) * 2,
      leadSteps: Math.max(settings.maxSteps || 16, 40), teamSteps: Math.max(settings.maxSteps || 16, 30),
      maxTokens: Math.max(settings.maxOutputTokens || 4096, 16000),
    };
    if (chat.orchestration) chat.runs = [...(chat.runs || []), archiveRun(chat.orchestration)].slice(-10);
    const request = context.messages.findLast(m => m.role === 'user'); const ask = plain(request?.text, 4000);
    const o = chat.orchestration = { id: newId(), status: 'Planning', phases: [], notes: [], openIssues: [], userMessageId: chat.messages.findLast(m => m.role === 'user')?.id, goal: plain(ask, 300), architecture: '', criteria: [], calls: 0, maxCalls: limits.calls, agents: [], startedAt: Date.now(), complete: false, version: 2 };
    const members = project?.members || []; const library = a.tools.skills ? a.tools.skills() : [];
    const lead = members.find(m => m.presetId === 'lead' || /\blead\b/i.test(m.role)) || null;
    const leadName = lead?.name || 'Lead';
    const boss = { id: 'director', role: lead ? `${lead.name} · ${lead.role}` : 'Lead', ...(lead ? { memberId: lead.id, member: { name: lead.name, color: lead.color, icon: lead.icon } } : {}), task: 'Own the request: work, delegate, check and answer', provider: leadModel.provider, model: leadModel.model, effort: leadModel.effort, status: 'Planning', revisions: 0, dependencies: [], startedAt: Date.now() };
    o.agents.push(boss);
    const queue = a.actionQueue;
    // The window gets at most a few updates a second; bursts of activity are coalesced.
    let updateTimer = null; let lastUpdate = 0;
    const flushUpdate = () => { clearTimeout(updateTimer); updateTimer = null; lastUpdate = Date.now(); a.store.save(); a.changed(chat); };
    const update = () => { if (updateTimer) return; const wait = Math.max(0, 250 - (Date.now() - lastUpdate)); if (!wait) flushUpdate(); else updateTimer = setTimeout(flushUpdate, wait); };
    o.activity = [];
    // The team's group chat. Notes you sent while this run was starting come first.
    o.userNotes = [...(chat.pendingNotes || [])]; delete chat.pendingNotes;
    o.feed = o.userNotes.map(n => ({ id: newId(), at: n.at, author: 'you', name: 'You', kind: 'user', text: n.text }));
    const handle = node => node?.member?.name || node?.role || 'Lead';
    const say = (node, kind, text, extra = {}) => {
      const entry = { id: newId(), at: Date.now(), author: node?.id || 'system', name: node ? handle(node) : 'Deylan', ...(node?.member ? { member: node.member } : {}), role: node?.role || null, kind, text: plain(a.vault.redact(String(text || '')), 6000), ...extra };
      o.feed.push(entry); if (o.feed.length > 400) o.feed = o.feed.slice(-400); update(); return entry;
    };
    const mention = node => `@${handle(node)}`;
    const phase = name => { const last = o.phases.at(-1); if (last?.name === name) return; if (last && !last.endedAt) last.endedAt = Date.now(); o.phases.push({ name, startedAt: Date.now() }); };
    const setStage = (status, name) => { o.status = status; phase(name); update(); };
    // Tool use shows as compact action lines; a finished or failed tool updates its line.
    const feedAction = (node, text) => {
      const running = /^Running (\S+)(?: · (.+))?$/.exec(text);
      if (running) { if (running[1] !== 'delegate') say(node, 'action', running[2] ? `${running[1].replaceAll('_', ' ')} · ${running[2]}` : running[1].replaceAll('_', ' '), { tool: running[1], status: 'running' }); return; }
      const ended = /^(\S+) (finished|failed)(?: · (.+))?$/.exec(text);
      if (ended) { const line = [...o.feed].reverse().find(f => f.author === node.id && f.kind === 'action' && f.tool === ended[1] && f.status === 'running'); if (line) { line.status = ended[2] === 'failed' ? 'failed' : 'done'; if (ended[3]) line.error = plain(ended[3], 400); update(); } }
      if (/^Waiting for approval/.test(text)) say(node, 'action', text, { status: 'approval' });
    };
    const progress = (node, text, kind = 'stage') => {
      const at = Date.now(); const message = plain(a.vault.redact(text), 500);
      node.activity = message; node.lastActivityAt = at; o.lastActivityAt = at;
      o.activity.push({ at, nodeId: node.id, actor: node.role, text: message, kind, model: node.model, phase: o.status }); o.activity = o.activity.slice(-100);
      a.emit({ type: 'activity', chatId: chat.id, text: `${node.role} · ${message}` }); update();
    };
    const responseProgress = node => {
      let last = 0, receiving = false;
      return {
        onStart: () => { receiving = false; node.responseChars = 0; node.tokens = null; },
        onText: value => { node.responseChars = String(value || '').length; if (!receiving) { receiving = true; progress(node, 'Writing', 'response'); } if (Date.now() - last >= 500) { last = Date.now(); node.lastActivityAt = o.lastActivityAt = last; update(); } },
        onUsage: usage => { node.tokens = usageTokens(usage); node.lastActivityAt = o.lastActivityAt = Date.now(); update(); },
        onProgress: text => { if (node.activity !== text) progress(node, text, 'provider'); },
      };
    };
    // Teammates stop at the call budget; the lead keeps a few calls to finish and answer.
    const RESERVE = 6; let warned = false;
    const budgetFor = reserve => ({ take: () => { signal.throwIfAborted(); if (o.calls >= limits.calls + reserve) throw Object.assign(new Error(`Dev Mode used its ${limits.calls}-call budget.`), { budget: true }); o.calls++; update(); } });
    const studio = robloxClient(a.tools?.mcp, project?.id); const syncOn = Boolean(project && a.studioSync?.engineFor?.(project.id));
    const hasRoblox = context.available.some(t => t.name.startsWith('roblox_') || (t.name.startsWith('mcp_') && /roblox/i.test(t.description || ''))) || Boolean(studio);
    const facts = studio ? `Roblox Studio is connected (${studio.config?.name || 'Roblox Studio'}). "The open Studio", "current place" or "my game" means this connected Studio: use it directly, never ask which one.` : syncOn ? 'Roblox Studio is linked through Deylan Sync: the game is the project folder; edit its files.' : 'Roblox Studio is not connected in this run.';
    const finish = (text, { partial = false, status } = {}) => {
      if (lead) a.memberActivity?.(project, lead, chat.id, null);
      const assistant = { id: newId(), role: 'assistant', text: a.vault.redact(text), calls: [], provider: boss.provider, model: boss.model, effort: boss.effort, at: Date.now(), ...(partial ? { partial: true } : {}) };
      if (lead) assistant.member = { id: lead.id, name: lead.name, role: lead.role, color: lead.color, icon: lead.icon };
      chat.messages.push(assistant); phase('Done');
      o.complete = !partial; o.status = status || (partial ? 'Partly complete' : 'Complete'); boss.status = partial ? 'Needs attention' : 'Complete'; boss.finishedAt = o.finishedAt = Date.now(); o.phases.at(-1).endedAt = o.finishedAt;
      progress(boss, partial ? 'Run finished with work still open' : 'Run complete', partial ? 'error' : 'complete');
      say(boss, 'final', partial ? 'Wrapped up what we could; the answer says what is still open. Send "continue" to keep going.' : 'Done. The answer is in the chat.');
      flushUpdate(); return assistant;
    };
    try {
      phase('Plan');
      // Asked to work in Studio while nothing reaches Studio: say so now, before any model call.
      if (!hasRoblox && !syncOn && /\b(roblox\s*)?studio\b|\bin (the|my) (place|game)\b|\bopen place\b/i.test(ask)) {
        o.blocked = 'Roblox Studio is not connected, so nobody on the team can see or change your place. Open Studio with the Roblox MCP plugin and connect it in MCP & integrations (or connect Deylan Sync for this project).';
        o.openIssues.push({ taskId: null, role: 'Needs you', text: o.blocked });
        say(boss, 'blocked', `I can't start without you: ${o.blocked}\nReply here when it's connected and we'll pick it up.`);
        return finish(`**The team needs you before it can start.**\n\n${o.blocked}\n\nWhen that's done, send your message again (or reply in the Dev Mode channel) and the team continues.`, { partial: true, status: 'Needs your input' });
      }
      if (lead) a.memberActivity?.(project, lead, chat.id, 'Leading Dev Mode');
      progress(boss, `Reading the request · ${leadModel.model}`);
      let teammates = 0;
      const memberFor = to => { const key = String(to || '').trim().replace(/^@/, '').toLowerCase(); return members.find(m => m.name.toLowerCase() === key) || members.find(m => m.role.toLowerCase() === key) || members.find(m => m !== lead && (key.includes(m.name.toLowerCase()) || key.includes(m.role.toLowerCase()))) || null; };
      // A teammate joins the run first (so the plan can mention them), then works.
      const join = ({ to, task, readOnly }) => {
        const member = memberFor(to);
        const own = member && member.model !== 'AUTO' && registry.find(m => m.selection === member.model);
        const execution = own ? { ...own, effort: member.effort && member.effort !== 'default' ? member.effort : chooseEffort(own, 3) } : { ...leadModel, effort: chooseEffort(leadModel, 3) };
        const node = { id: `t${++teammates}`, role: member ? `${member.name} · ${member.role}` : plain(to, 60) || 'Teammate', ...(member ? { memberId: member.id, member: { name: member.name, color: member.color, icon: member.icon } } : {}), task: plain(task, 4000), access: readOnly ? 'read' : 'work', provider: execution.provider, model: execution.model, effort: execution.effort, status: 'Working', revisions: 0, dependencies: [], result: '', startedAt: Date.now() };
        o.agents.push(node); update();
        return { node, member, execution, task, readOnly };
      };
      const runTeammate = async ({ node, member, execution, task, readOnly }) => {
        if (member) a.memberActivity?.(project, member, chat.id, node.task);
        say(node, 'status', `On it. ${plain(task, 300)}`);
        const available = memberTools(readOnly ? a.readOnlyTools(context.available) : context.available, member, a.tools);
        const session = { id: chat.id, messages: [], summary: '', summarizedCount: 0 };
        const system = `${context.system}${member ? `\n\n${memberPrompt(member, library)}` : ''}\n\n${TEAMMATE_PROMPT({ role: node.role, lead: leadName, brief: task, request: ask, facts, readOnly })}`;
        try {
          const result = await a.execute(session, project, execution, { ...context, system, messages: [{ id: newId(), role: 'user', text: `Task from ${leadName}: ${task}`, at: Date.now() }], available }, signal,
            { budget: budgetFor(0), queue, maxTokens: limits.maxTokens, maxSteps: limits.teamSteps, continueOnTruncated: true, reviewChatId: chat.id, actor: node.role, memberId: node.memberId || null, changed: update,
              onActivity: (text, kind) => { progress(node, text, kind); feedAction(node, text); }, onResponse: responseProgress(node), onChange: change => { chat.messages.push(change); update(); } });
          node.result = result.text; node.status = 'Complete'; progress(node, 'Reported back', 'complete');
          node.lastPost = say(node, 'result', `${mention(boss)} ${plain(result.text, 5000)}`, { mentions: ['director'] }).id;
        } catch (e) {
          a.repairPending(session.messages); if (signal.aborted) throw e;
          node.result = node.error = plain(a.vault.redact(e.message), 2000); node.status = 'Failed'; progress(node, node.result, 'error');
          say(node, 'error', `${mention(boss)} I couldn't finish: ${node.result}`, { mentions: ['director'] });
        } finally { node.finishedAt = Date.now(); if (member) a.memberActivity?.(project, member, chat.id, null); update(); }
        const tools = session.messages.filter(m => m.role === 'tool');
        return { to: node.role, status: node.status === 'Complete' ? 'done' : 'failed', report: plain(node.result, 12000), actions: tools.map(m => m.name).slice(-30), failedActions: tools.filter(m => m.result?.error).slice(-10).map(m => ({ tool: m.name, error: plain(m.result.error, 400) })) };
      };
      const names = members.filter(m => m !== lead).map(m => `${m.name} (${m.role})`);
      const delegate = {
        name: 'delegate',
        description: `Give tasks to teammates. They work at the same time as each other (up to ${limits.parallel} per call) and this returns each one's report. Briefs must be self-contained: teammates do not see this conversation.`,
        schema: { type: 'object', properties: { tasks: { type: 'array', minItems: 1, maxItems: limits.parallel, items: { type: 'object', properties: { to: { type: 'string', description: names.length ? `Who: one of ${names.join(', ')}, or a role name.` : 'A short role name, for example "UI Designer".' }, task: { type: 'string', description: 'The complete brief.' }, readOnly: { type: 'boolean', description: 'True for checks and reviews that must not change anything.' } }, required: ['to', 'task'], additionalProperties: false } } }, required: ['tasks'], additionalProperties: false },
      };
      const runDelegate = async args => {
        const tasks = (Array.isArray(args?.tasks) ? args.tasks : []).filter(t => t && typeof t.task === 'string' && t.task.trim()).slice(0, limits.parallel);
        if (!tasks.length) return { error: 'Give at least one task with a brief.' };
        if (o.calls >= limits.calls) return { error: 'No calls are left for teammates. Finish the work yourself and answer.' };
        if (teammates + tasks.length > limits.teammates) return { error: `This run already used ${teammates} teammates. Finish the work yourself.` };
        setStage('Working', 'Build'); boss.status = 'Waiting';
        const joined = tasks.map(t => join({ to: t.to, task: t.task.trim(), readOnly: t.readOnly === true }));
        say(boss, 'plan', joined.map(j => `${mention(j.node)} ${plain(j.task, 600)}`).join('\n\n'), { mentions: joined.map(j => j.node.id) });
        const results = await Promise.all(joined.map(runTeammate));
        boss.status = 'Working'; setStage('Reviewing', 'Review');
        return { results };
      };
      // Notes from the team chat reach the lead on its next step.
      let notesSeen = 0;
      const inject = () => {
        const out = [];
        const fresh = o.userNotes.slice(notesSeen); notesSeen = o.userNotes.length;
        if (fresh.length) out.push({ id: newId(), role: 'user', text: `Message from the user in the team chat (follow it unless it conflicts with safety rules): ${fresh.map(n => n.text).join(' | ')}`, at: Date.now() });
        if (!warned && o.calls >= limits.calls) { warned = true; out.push({ id: newId(), role: 'user', text: 'The run has used its call budget. Stop working now and write your final answer: what is done, what is verified and what is still open.', at: Date.now() }); }
        return out;
      };
      const session = { id: chat.id, messages: [], summary: '', summarizedCount: 0 };
      const system = `${context.system}${lead ? `\n\n${memberPrompt(lead, library)}` : ''}\n\n${LEAD_PROMPT({ name: leadName, team: names.join(', '), parallel: limits.parallel, facts })}`;
      let lastText = '';
      const runLead = () => a.execute(session, project, leadModel, { ...context, system, available: [...context.available, delegate] }, signal, {
        budget: budgetFor(RESERVE), queue, maxTokens: limits.maxTokens, maxSteps: limits.leadSteps, continueOnTruncated: true, reviewChatId: chat.id, actor: boss.role, memberId: boss.memberId || null, changed: update, inject,
        localTools: { delegate: runDelegate },
        onAssistant: message => { if (message.calls?.length) { if (message.text?.trim()) { lastText = message.text; say(boss, 'status', message.text); } if (o.status === 'Planning') setStage('Working', 'Build'); boss.status = 'Working'; } },
        onActivity: (text, kind) => { progress(boss, text, kind); feedAction(boss, text); }, onResponse: responseProgress(boss), onChange: change => { chat.messages.push(change); update(); } });
      let answer;
      for (const tried = new Set(); ;) {
        try { answer = await runLead(); break; }
        catch (e) {
          if (signal.aborted) throw e;
          // Out of calls or steps: answer with what was done instead of failing the run.
          if (e.budget || /Stopped after \d+ model steps/.test(e.message)) {
            const done = o.agents.filter(n => n.id !== 'director');
            return finish(`${lastText ? `${lastText}\n\n` : ''}**The run stopped before ${leadName} finished** (${e.budget ? 'call budget used' : 'step limit reached'}).${done.length ? `\n\n${done.map(n => `- **${n.role}** (${n.status === 'Complete' ? 'done' : 'not finished'}): ${plain(n.result, 300)}`).join('\n')}` : ''}\n\nSend "continue" to pick up where the team stopped.`, { partial: true });
          }
          if (!isCreditError(e.message)) throw e;
          // The lead's model needs credits the account does not have: lock it and lead with the next one.
          (settings.creditLocked ||= {})[leadModel.selection] = { at: Date.now() }; tried.add(leadModel.selection); a.emit({ type: 'settings-updated' });
          const next = candidates.find(m => !tried.has(m.selection) && !settings.creditLocked?.[m.selection]);
          if (!next) throw e;
          leadModel = { ...next, effort: chooseEffort(next, 4) }; Object.assign(boss, { provider: leadModel.provider, model: leadModel.model, effort: leadModel.effort });
          progress(boss, `${e.message.slice(0, 120)} · switching to ${leadModel.model}`, 'retry');
        }
      }
      const text = answer.text?.trim() || lastText || 'Done.';
      const blocked = /^\s*BLOCKED:\s*([\s\S]+)/i.exec(text);
      if (blocked) { o.blocked = plain(blocked[1], 2000); o.openIssues.push({ taskId: null, role: 'Needs you', text: o.blocked, needsUser: true }); say(boss, 'blocked', `I need you for this: ${o.blocked}`); return finish(`**The team needs you.**\n\n${blocked[1].trim()}`, { partial: true, status: 'Needs your input' }); }
      return finish(text);
    } catch (e) {
      if (lead) a.memberActivity?.(project, lead, chat.id, null);
      o.status = signal.aborted ? 'Stopped' : 'Incomplete'; o.complete = false; o.finishedAt = Date.now(); boss.status = 'Failed';
      o.error = plain(a.vault.redact(e.message), 1000);
      o.feed?.push({ id: newId(), at: Date.now(), author: 'director', name: handle(boss), ...(boss.member ? { member: boss.member } : {}), role: boss.role, kind: 'error', text: signal.aborted ? 'Run stopped. Tell us what to change and we will continue from here.' : `We had to stop: ${o.error}` });
      for (const node of o.agents) if (!['Complete', 'Failed'].includes(node.status)) node.status = signal.aborted ? 'Stopped' : 'Failed';
      progress(boss, signal.aborted ? 'Run stopped' : o.error, 'error'); flushUpdate(); throw e;
    }
  }
}
