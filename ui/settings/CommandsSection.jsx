import { useState } from 'react';
import { Button, IconButton } from '../components/Button.jsx';
import { EmptyState } from '../components/Display.jsx';
import { Field, TextArea, TextInput } from '../components/Controls.jsx';
import { useApp } from '../AppContext.js';
import { BUILTIN_COMMANDS } from '../../core/commands.mjs';

const blank = { name: '', description: '', prompt: '' };

/** Your own slash commands: saved prompts with an optional {input} slot. */
export function CommandsSection() {
  const { state, action, safely } = useApp();
  const commands = state.settings.commands || [];
  const [form, setForm] = useState(null);
  const save = e => { e.preventDefault(); safely(action('saveCommand', { command: form, previousName: form.previousName }, `/${form.name.replace(/^\//, '')} saved`).then(() => setForm(null))); };
  return <>
    <p className="lead">Save prompts you use often as your own slash commands. Write <code>{'{input}'}</code> where the text you type after the command should go. Built-in commands: {BUILTIN_COMMANDS.map(c => `/${c.name}`).join(', ')}.</p>
    {form ? <form className="deylan-command-form" onSubmit={save} aria-label="Command">
      <Field label="Name" description="Lowercase letters, numbers and dashes. You type it after /.">{id => <TextInput id={id} autoFocus placeholder="balance" value={form.name} onChange={e => setForm({ ...form, name: e.target.value })}/>}</Field>
      <Field label="Description">{id => <TextInput id={id} placeholder="Check the game economy for exploits" value={form.description} onChange={e => setForm({ ...form, description: e.target.value })}/>}</Field>
      <Field label="Prompt" description="What Deylan receives. {input} is replaced by what you type after the command.">{id => <TextArea id={id} rows={6} placeholder={'Review the economy in {input} for ways players could get infinite currency. List each exploit with a fix.'} value={form.prompt} onChange={e => setForm({ ...form, prompt: e.target.value })}/>}</Field>
      <div className="button-row"><Button type="submit" disabled={!form.name.trim() || !form.prompt.trim()}>Save command</Button><Button variant="ghost" onClick={() => setForm(null)}>Cancel</Button></div>
    </form> : <div className="button-row"><Button icon="plus" onClick={() => setForm(blank)}>New command</Button></div>}
    {!commands.length && !form ? <EmptyState icon="terminal" title="No commands of your own yet">Create one for a prompt you send often, like a review checklist or a style guide.</EmptyState>
      : <ul className="deylan-command-list" aria-label="Your commands">{commands.map(c => <li key={c.name}>
        <div><code>/{c.name}</code><span>{c.description}</span></div>
        <IconButton icon="edit" size="sm" label={`Edit /${c.name}`} onClick={() => setForm({ ...c, previousName: c.name })}/>
        <IconButton icon="trash" size="sm" danger label={`Delete /${c.name}`} onClick={() => safely(action('removeCommand', { name: c.name }, `/${c.name} deleted`))}/>
      </li>)}</ul>}
  </>;
}
