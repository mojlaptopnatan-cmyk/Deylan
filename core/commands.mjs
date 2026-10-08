// Slash commands. Prompt commands expand into a full prompt ({input} is what
// follows the command); action commands are carried out by the app directly.
// People can add their own prompt commands (saved prompts) in Settings.

export const BUILTIN_COMMANDS = [
  { name: 'fix', kind: 'prompt', group: 'Coding', input: 'the error or problem', description: 'Find the cause of an error and fix it.', example: '/fix attempt to index nil with Coins',
    prompt: 'Find the root cause of this problem and fix it. Read the relevant code first, explain the cause in one or two sentences, make the smallest correct change, and say how to check it:\n\n{input}' },
  { name: 'explain', kind: 'prompt', group: 'Coding', input: 'code, a file (@file) or a topic', description: 'Explain something simply, with an example.', example: '/explain @Shop.lua',
    prompt: 'Explain this clearly and simply, starting with the big picture, then the important details, with a short example:\n\n{input}' },
  { name: 'review', kind: 'prompt', group: 'Coding', input: 'files (@file) or what to review', description: 'Review code for bugs, exploits and performance problems.', example: '/review @ServerScriptService/Shop.lua',
    prompt: 'Review this for bugs, security problems (for Roblox: trusting the client, missing server checks, RemoteEvent abuse) and performance issues. List findings by severity with the exact fix for each. Do not change files unless I ask:\n\n{input}' },
  { name: 'playtest', kind: 'prompt', group: 'Roblox', input: 'what to check (optional)', description: 'Playtest in Roblox Studio, fix errors, and playtest again.', example: '/playtest the shop opens and buying works',
    prompt: 'Playtest the game in Roblox Studio. If the output shows errors, find and fix their cause, then playtest again until it runs cleanly or no rounds remain. Report what you tested and what changed. Focus: {input}' },
  { name: 'test', kind: 'prompt', group: 'Roblox', input: 'the behaviour to test', description: 'Write Roblox tests for a behaviour, run them, and fix failures.', example: '/test buying an item takes the right amount of Gems',
    prompt: 'Write focused Luau tests in .deylan/tests/ for this behaviour, run them in Roblox Studio, and fix the code (or a wrong test) until they pass. Report each test and its result:\n\n{input}' },
  { name: 'render', kind: 'prompt', group: 'Blender', input: 'what the scene should look like', description: 'Render the Blender scene, compare it with what you want, fix and re-render.', example: '/render a low-poly red car on a grey road',
    prompt: 'Render the Blender scene and compare it with this goal. Fix anything that differs (shapes, materials, lighting, camera framing) and render again until it matches or no rounds remain. Then describe the final render:\n\n{input}' },
  { name: 'image', kind: 'prompt', group: 'Create', input: 'what to draw', description: 'Generate an image for your game: icon, decal, texture or concept art.', example: '/image a glowing blue sword icon, transparent background',
    prompt: 'Generate an image with generate_image for this request. Choose a fitting size and style, save it in the project if there is one, and tell me where it is and how to use it (for example as a Roblox decal or a Blender texture):\n\n{input}' },
  { name: 'summarize', kind: 'prompt', group: 'Chat', input: 'what to focus on (optional)', description: 'Summarize this chat: decisions, changes and open questions.', example: '/summarize',
    prompt: 'Summarize this conversation so far: what was decided, what was changed (files and objects), what was tested, and what is still open. Keep it short. Focus: {input}' },
  { name: 'new', kind: 'action', group: 'Chat', description: 'Start a new chat here.', example: '/new' },
  { name: 'model', kind: 'action', group: 'Chat', input: 'a model name, or auto', description: 'Switch this chat\'s model.', example: '/model auto' },
  { name: 'dev', kind: 'action', group: 'Chat', description: 'Turn Dev Mode on or off (a Director plans and assigns specialists).', example: '/dev' },
  { name: 'remember', kind: 'action', group: 'Memory', input: 'a lasting fact', description: 'Save a fact to memory for future chats.', example: '/remember the currency is Gems, never Coins' },
  { name: 'undo', kind: 'action', group: 'Chat', description: 'Undo the file changes of the last reply.', example: '/undo' },
  { name: 'improve', kind: 'action', group: 'Chat', input: 'a prompt (or leave empty to improve what you typed)', description: 'Rewrite a prompt to be clearer and more detailed, without changing what you ask.', example: '/improve make shop gui work on phone' },
  { name: 'standup', kind: 'action', group: 'Team', description: 'Stand-up report: what each member finished, is doing and does next.', example: '/standup' },
  { name: 'task', kind: 'action', group: 'Team', input: 'a card title, optionally @Member', description: 'Add a card to the task board.', example: '/task @Kai make the shop work on phones' },
  { name: 'export', kind: 'action', group: 'Chat', description: 'Export this chat as a Markdown file.', example: '/export' },
  { name: 'search', kind: 'action', group: 'Chat', input: 'words to find', description: 'Search all chats.', example: '/search inventory' },
  { name: 'kit', kind: 'action', group: 'Create', description: 'Start from a working game: obby, tycoon, simulator, round-based PvP or tower defense.', example: '/kit' },
  { name: 'check', kind: 'action', group: 'Roblox', description: 'Publish check: security, saving, phone UI, performance, tests and a playtest before you publish.', example: '/check' },
  { name: 'schedule', kind: 'action', group: 'Chat', description: 'Run a prompt by itself every day, on chosen days, every few hours or once.', example: '/schedule' },
  { name: 'help', kind: 'action', group: 'Chat', description: 'Show all commands and what they do.', example: '/help' },
];

export const COMMAND_NAME = /^[a-z][a-z0-9-]{0,31}$/;

/** Checks a custom command from Settings. */
export function cleanCommand(command) {
  if (!command || typeof command !== 'object') throw new Error('Invalid command.');
  const name = String(command.name || '').trim().replace(/^\//, '').toLowerCase();
  if (!COMMAND_NAME.test(name)) throw new Error('Command names use lowercase letters, numbers and dashes, like my-command.');
  if (BUILTIN_COMMANDS.some(c => c.name === name)) throw new Error(`/${name} is a built-in command.`);
  const description = String(command.description || '').trim().slice(0, 200);
  const prompt = String(command.prompt || '').trim();
  if (!prompt || prompt.length > 8000) throw new Error('Write the prompt (up to 8,000 characters).');
  return { updatedAt: Date.now(), name, kind: 'prompt', group: 'Your commands', description: description || 'Your saved prompt.', prompt, input: prompt.includes('{input}') ? 'text for {input}' : null, custom: true };
}

/** All commands: built-in first, then the user's. */
export const allCommands = custom => [...BUILTIN_COMMANDS, ...(custom || []).map(c => ({ ...c, kind: 'prompt', group: 'Your commands', custom: true }))];

/** "/name rest" → { command, input } or null. */
export function parseCommand(text, commands) {
  const m = /^\/([a-z][a-z0-9-]*)(?:\s+([\s\S]*))?$/.exec(String(text).trim());
  if (!m) return null;
  const command = commands.find(c => c.name === m[1]);
  return command ? { command, input: (m[2] || '').trim() } : null;
}

/** The prompt a prompt command sends. Without {input}, any input is added after the prompt. */
export function expandCommand(command, input) {
  if (command.prompt.includes('{input}')) return command.prompt.replaceAll('{input}', input || '(nothing specific)').replace(/\s*Focus: \(nothing specific\)$/, '');
  return input ? `${command.prompt}\n\n${input}` : command.prompt;
}
