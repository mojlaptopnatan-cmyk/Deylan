import { speak } from './lib/speech.js';
import { createRefresh } from './lib/refresh.js';
import { mergeChat } from './lib/merge-chat.js';
import { ErrorBoundary } from './components/ErrorBoundary.jsx';
import { DevChannelView } from './views/DevChannelView.jsx';
import { TasksView, HistoryView, ReviewsView } from './views/WorkViews.jsx';
import { QuickSwitcher } from './dialogs/QuickSwitcher.jsx';
import { ScriptView, StudioSyncDialog, syncEvents } from './game/GameTree.jsx';
import { PublishCheckDialog, publishProgress } from './dialogs/PublishCheckDialog.jsx';
import { KitsDialog } from './dialogs/KitsDialog.jsx';
import { AssetsView } from './views/AssetsView.jsx';
import { TeamDialogs } from './team/TeamDialogs.jsx';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { api, cleanError } from './lib/api.js';
import { AppContext } from './AppContext.js';
import { ToastProvider, useToast } from './components/Toasts.jsx';
import { ConfirmProvider } from './components/Modal.jsx';
import { MenuProvider } from './components/Menu.jsx';
import { Mark } from './components/Icon.jsx';
import { TitleBar } from './layout/TitleBar.jsx';
import { AppRail } from './layout/AppRail.jsx';
import { Sidebar } from './layout/Sidebar.jsx';
import { ChatView } from './chat/ChatView.jsx';
import { AgentsView } from './views/AgentsView.jsx';
import { ConnectionsView } from './views/ConnectionsView.jsx';
import { SettingsLayer } from './settings/SettingsLayer.jsx';
import { NewProjectDialog } from './dialogs/NewProjectDialog.jsx';
import { ApprovalDialog } from './dialogs/ApprovalDialog.jsx';
import { applyThemeStyles, clearThemeLayers, windowChromeColors, setMode, knownAssets } from './theme/engine.js';
import { dc, trackRootClasses } from './theme/discord.js';
import { live } from './lib/live.js';
import { setLinkHandler } from './lib/markdown.jsx';
setLinkHandler(url => api.call('openURL', { url }).catch(() => {}));

function Workspace() {
  const { toast } = useToast();
  const [state, setState] = useState(null); const [loadError, setLoadError] = useState('');
  const [nav, setNav] = useState({ area: 'home', projectId: null, chatId: null, connection: 'roblox', runChatId: null });
  const [settings, setSettings] = useState(null); const [newProject, setNewProject] = useState(false);
  const [approvals, setApprovals] = useState([]);
  const [draft, setDraft] = useState(''); const [images, setImages] = useState([]);
  const composer = useRef(); const stateRef = useRef(); stateRef.current = state; const notifiedUpdate = useRef(null); const spokenRef = useRef(null);
  const snapshots = useMemo(() => createRefresh(() => api.call('state'), value => setState(previous => {
    const old = new Map(previous?.chats.map(c => [c.id, c]) || []);
    return { ...value, chats: value.chats.map(c => mergeChat(old.get(c.id), c)) };
  })), []);
  const refresh = snapshots.refresh;
  const updateState = patch => { snapshots.record(patch); setState(patch); };
  const action = useCallback(async (method, params = {}, message) => {
    try { const result = await api.call(method, params); if (!['copyText', 'openURL', 'setWindowChrome'].includes(method)) await refresh(); if (message && result?.saved !== false) toast(message, { tone: 'success' }); return result; }
    catch (error) {
      const text = cleanError(error);
      // Paid features explain themselves and lead to Deylan Pro.
      if (/needs Deylan Pro/.test(text)) toast(text, { tone: 'info', action: { label: 'Get Pro', run: () => setSettings('Deylan Pro') } });
      else toast(text, { tone: 'danger' });
      throw error;
    }
  }, [refresh, toast]);
  const safely = promise => promise?.catch?.(() => {});

  // Theme application: fetch compiled layers, apply, verify, confirm or revert.
  const applying = useRef(Promise.resolve());
  const applyThemes = useCallback(() => {
    applying.current = applying.current.then(async () => {
      const styles = await api.call('themeStyles', { known: knownAssets() });
      const empty = !styles.theme && !styles.adapter && !styles.custom;
      const result = empty ? (clearThemeLayers(), setMode(styles.mode), { ok: true }) : await applyThemeStyles(styles);
      if (result.ok) await api.call('confirmTheme').catch(() => {});
      else {
        const name = result.culprit === 'custom' ? 'Custom CSS' : `The theme “${styles.name || 'Imported theme'}”`;
        toast(`${name} was turned off because it made Deylan unusable. ${result.reason}`, { tone: 'danger', sticky: true, action: { label: 'Open Themes', run: () => setSettings('Themes') } });
        await api.call('reportThemeFailure', { themeId: result.culprit === 'theme' ? styles.themeId : null, custom: result.culprit === 'custom', message: result.reason }).catch(() => {});
      }
      const colors = windowChromeColors(); if (colors) api.call('setWindowChrome', colors).catch(() => {});
    }).catch(error => toast(`Themes could not be applied: ${cleanError(error)}`, { tone: 'danger' }));
    return applying.current;
  }, [toast]);

  useEffect(() => {
    refresh().catch(error => setLoadError(cleanError(error)));
    return api.onEvent(event => {
      if (event.type === 'chat-updated') updateState(s => s && ({ ...s, chats: s.chats.some(c => c.id === event.chat.id) ? s.chats.map(c => c.id === event.chat.id ? mergeChat(c, event.chat) : c) : [event.chat, ...s.chats] }));
      if (event.type === 'run-start') { updateState(s => s && ({ ...s, running: [...new Set([...s.running, event.chatId])] })); live.set(event.chatId, { activity: `${event.reason} · ${event.model}` }); }
      if (event.type === 'stream') live.set(event.chatId, { text: event.text, usage: event.usage, actor: event.actor });
      if (event.type === 'chat-updated') { const current = live.get(event.chat.id); if (current?.text) live.set(event.chat.id, { text: '' }); }
      if (event.type === 'update-status') { updateState(s => s && ({ ...s, update: event.update })); if (event.update.status === 'available' && notifiedUpdate.current !== event.update.version) { notifiedUpdate.current = event.update.version; toast(`Deylan ${event.update.version} is available.`, { tone: 'info', sticky: true, action: { label: 'Update', run: () => setSettings('Advanced') } }); } }
      if (event.type === 'usage-warning') toast(`Today's usage passed your daily budget of ${event.limit.toLocaleString()} tokens.`, { tone: 'warning', action: { label: 'View usage', run: () => setSettings('Usage') } });
      if (event.type === 'open-chat') { const c = stateRef.current?.chats.find(x => x.id === event.chatId); if (c) setNav(n => ({ ...n, area: c.projectId ? 'project' : 'home', ...(c.projectId ? { projectId: c.projectId } : {}), chatId: c.id })); }
      if (event.type === 'run-end') { live.clear(event.chatId); }
      if (event.type === 'run-end') setTimeout(() => {
        // Read the finished reply aloud, in the member's own voice when a member answered.
        const current = stateRef.current; if (!current?.settings.speakReplies) return;
        const c = current.chats.find(x => x.id === event.chatId); const reply = c?.messages.findLast(m => m.role === 'assistant');
        if (!reply || reply.id === spokenRef.current || Date.now() - (reply.at || 0) > 60000) return;
        spokenRef.current = reply.id;
        const member = reply.member && current.projects.find(p => p.id === c.projectId)?.members?.find(m => m.id === reply.member.id);
        speak(reply.text, { voice: member?.voice || current.settings.speechVoice || null, rate: current.settings.speechRate || 1 });
      }, 150);
      if (event.type === 'run-end') { updateState(s => s && ({ ...s, running: s.running.filter(id => id !== event.chatId) })); live.clear(event.chatId); }
      if (event.type === 'member-activity') updateState(s => s && ({ ...s, activeMembers: [...(s.activeMembers || []).filter(m => !(m.projectId === event.projectId && m.memberId === event.memberId)), ...(event.text ? [event] : [])] }));
      if (event.type === 'activity') live.set(event.chatId, { activity: event.text });
      if (event.type === 'permission') setApprovals(a => [...a.filter(x => x.id !== event.id), event]);
      if (event.type === 'permission-closed') setApprovals(a => a.filter(x => x.id !== event.id));
      if (event.type === 'approval-mode') updateState(s => s && ({ ...s, autoApprove: event.enabled }));
      if (event.type === 'mcp-status') updateState(s => s && ({ ...s, mcpStatus: { ...s.mcpStatus, [event.id]: event } }));
      if (['connections-updated', 'account-status', 'accounts-updated', 'settings-updated', 'schedules-updated', 'members-updated', 'sync-updated', 'reviews-updated', 'board-updated'].includes(event.type)) { refresh().catch(() => {}); window.dispatchEvent(new CustomEvent('deylan-work', { detail: event })); }
      if (event.type === 'themes-updated') { refresh().catch(() => {}); applyThemes(); }
      if (event.type === 'studio-sync') syncEvents.dispatchEvent(new Event('changed'));
      if (event.type === 'publish-progress') publishProgress.dispatchEvent(new CustomEvent('step', { detail: event.text }));
      if (event.type === 'error') toast(event.text, { tone: 'danger' });
    });
  }, []);

  const ready = Boolean(state);
  useEffect(() => {
    if (!ready) return;
    const latest = [...state.chats].sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))[0];
    if (latest) setNav(n => n.chatId ? n : { ...n, area: latest.projectId ? 'project' : 'home', projectId: latest.projectId ?? n.projectId, chatId: latest.id });
    else action('createChat', { projectId: null }).then(created => setNav(n => n.chatId ? n : { ...n, chatId: created.id })).catch(() => {});
    applyThemes();
    const safe = state.themes?.safeMode;
    if (safe) toast(`${safe.name} did not finish loading last time, so Deylan started with themes turned off.`, { tone: 'warning', sticky: true, action: { label: 'Turn back on', run: () => safely(safe.custom ? action('setCustomCSS', { enabled: true }) : action('setTheme', { id: safe.themeId })) } });
    if (state.themes?.recoveryNote) toast(state.themes.recoveryNote, { tone: 'warning' });
  }, [ready]);

  const chat = state?.chats.find(c => c.id === nav.chatId);
  const projectId = ['script', 'tasks', 'history', 'reviews'].includes(nav.area) ? nav.projectId : chat ? chat.projectId : nav.area === 'project' ? nav.projectId : null;
  const project = state?.projects.find(p => p.id === projectId) || null;
  const running = Boolean(state?.running.includes(nav.chatId));

  const resetComposer = () => { setDraft(''); setImages([]); };
  const navigate = useCallback(patch => setNav(current => ({ ...current, ...patch })), []);
  async function createChat(options = {}) {
    const target = options.projectId !== undefined ? options.projectId : (nav.area === 'project' ? nav.projectId : null);
    const categoryId = options.categoryId ?? null;
    // Reuse an untouched chat in the same place instead of piling up empty ones.
    const empty = state.chats.find(c => (c.projectId || null) === target && (c.categoryId || null) === categoryId && !c.messages?.length && !c.orchestration && !state.running.includes(c.id));
    const created = empty || await action('createChat', { projectId: target, categoryId });
    if (options.team) await action('updateChat', { id: created.id, model: 'AUTO', effort: 'default', team: true });
    setNav(n => ({ ...n, area: target ? 'project' : 'home', projectId: target ?? n.projectId, chatId: created.id }));
    resetComposer(); setTimeout(() => composer.current?.focus(), 0);
    return created;
  }
  function openProject(id) {
    const recent = state.chats.find(c => c.projectId === id);
    setNav(n => ({ ...n, area: 'project', projectId: id, chatId: recent?.id || null })); resetComposer();
  }
  function openChat(chatItem) {
    // Home keeps showing every chat; elsewhere the chat's own project takes over the sidebar.
    setNav(n => ({ ...n, area: n.area === 'home' || !chatItem.projectId ? 'home' : 'project', projectId: chatItem.projectId ?? n.projectId, chatId: chatItem.id })); resetComposer();
  }
  async function configureChat(patch) {
    let current = chat;
    if (!current) { current = await action('createChat', { projectId }); setNav(n => ({ ...n, chatId: current.id })); }
    return action('updateChat', { id: current.id, ...patch });
  }

  useEffect(() => {
    const handler = event => {
      if (event.ctrlKey && !event.shiftKey && event.key.toLowerCase() === 'n') { event.preventDefault(); safely(createChat()); }
      if (event.ctrlKey && event.key === ',') { event.preventDefault(); setSettings('Accounts'); }
      // Emergency switch for a theme that makes the window hard to use.
      if (event.ctrlKey && event.shiftKey && event.key === 'Backspace') {
        event.preventDefault(); clearThemeLayers();
        Promise.all([api.call('setTheme', { id: 'deylan-default' }), api.call('setCustomCSS', { enabled: false })]).then(() => toast('Themes and Custom CSS are off. Deylan Default is active.', { tone: 'success' })).catch(() => {});
      }
    };
    window.addEventListener('keydown', handler); return () => window.removeEventListener('keydown', handler);
  }, [nav, state]);

  const context = useMemo(() => state && ({
    state, refresh, action, safely, nav, navigate, chat, project, running, draft, setDraft, images, setImages, composer,
    createChat, openProject, openChat, configureChat, openSettings: setSettings, closeSettings: () => setSettings(null), settingsOpen: Boolean(settings), openNewProject: () => setNewProject(true), toast,
  }), [state, nav, chat, project, running, draft, images, settings]);

  if (!state) return <div className={dc('app') + ' deylan-app deylan-loading'}><Mark/><p>{loadError || 'Opening your workspace…'}</p></div>;
  const overlay = Boolean(settings || newProject || approvals.length);
  // Discord's frame: app → bg + layers → base layer (title bar, server list,
  // sidebar, page) and a separate layer for settings.
  return <AppContext.Provider value={context}>
    <div className={dc('app') + ' deylan-app'} data-deylan-region="app">
      <div className={dc('bg') + ' deylan-bg'} aria-hidden="true"/>
      <div className={dc('layers') + ' deylan-layers'}>
        <div className={dc('layer', 'baseLayer') + ' deylan-shell' + (settings ? ' covered' : '')} aria-hidden={settings ? true : undefined} inert={overlay || undefined}>
          <div className={dc('container') + ' deylan-frame'}>
            <div className={dc('base') + ' deylan-base'}>
              <TitleBar/>
              <div className={dc('content') + ' deylan-body'}>
                <AppRail/>
                <ErrorBoundary label="Sidebar" compact resetKey={`${nav.area}:${nav.projectId}`}><Sidebar/></ErrorBoundary>
                <main className={dc('page') + ' deylan-main'} data-deylan-region="main">
                  <ErrorBoundary label={`Main view (${nav.area})`} resetKey={`${nav.area}:${nav.chatId}:${nav.projectId}`}>{nav.area === 'agents' ? <AgentsView/> : nav.area === 'assets' ? <AssetsView/> : nav.area === 'script' ? <ScriptView/> : nav.area === 'connections' ? <ConnectionsView/> : nav.area === 'tasks' ? <TasksView/> : nav.area === 'history' ? <HistoryView/> : nav.area === 'reviews' ? <ReviewsView/> : nav.area === 'devteam' ? <DevChannelView/> : <ChatView/>}</ErrorBoundary>
                </main>
              </div>
            </div>
          </div>
        </div>
        {settings && <SettingsLayer key={project?.id || 'none'} initial={settings} close={() => setSettings(null)}/>}
      </div>
    </div>
    {newProject && <NewProjectDialog close={() => setNewProject(false)} created={p => { setNav(n => ({ ...n, area: 'project', projectId: p.id, chatId: null })); setNewProject(false); }}/>}
    {approvals[0] && <ApprovalDialog approval={approvals[0]}/>}
    <TeamDialogs/>
    <KitsDialog/>
    <PublishCheckDialog/>
    <StudioSyncDialog/>
    <QuickSwitcher/>
  </AppContext.Provider>;
}

// #app-mount › appAsidePanelWrapper › notAppAsidePanel › app (the workspace) +
// layerContainer (portalled menus, tooltips and modals), as in Discord.
function Root() {
  return <div className={dc('asidePanelWrapper') + ' deylan-aside-wrapper'}>
    <div className={dc('notAsidePanel') + ' deylan-not-aside'}>
      <div className={dc('appFrame') + ' deylan-app-frame'}>
        <ToastProvider><ConfirmProvider><MenuProvider><Workspace/></MenuProvider></ConfirmProvider></ToastProvider>
      </div>
      <div className={dc('layerContainer') + ' deylan-layer-container'}/>
    </div>
  </div>;
}

trackRootClasses();
createRoot(document.getElementById('app-mount')).render(<Root/>);
