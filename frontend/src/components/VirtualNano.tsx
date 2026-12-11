import { KeyboardEvent, useEffect, useRef, useState } from 'react';
import type { TerminalResult, VirtualEditor } from '../../../shared/src/types';
import { getNanoDraft, setNanoDraft } from './nanoDrafts';

export function VirtualNano({ editor, roundId, reply, available, busy, save, close }: {
  editor: VirtualEditor; reply?: TerminalResult; available: boolean; busy: boolean;
  roundId?: string;
  save: (id: string, text: string) => void; close: () => void;
}) {
  const [text, setText] = useState(editor.text);
  const { draftScope, draftRevision } = editor;
  const draftKey = roundId && draftScope && draftRevision ? roundId + '/' + draftScope : undefined;
  const [offer, setOffer] = useState(() => draftKey ? getNanoDraft(draftKey) : undefined);
  const lastRevision = useRef(draftRevision);
  const [offset, setOffset] = useState(0);
  const [mode, setMode] = useState<'search' | 'help' | 'exit' | null>(null);
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState('');
  const area = useRef<HTMLTextAreaElement>(null);
  const cutText = useRef('');
  const cursor = useRef<number | undefined>(undefined);
  const modified = text !== editor.text;
  const prefix = text.slice(0, offset);
  const line = prefix.split('\n').length;
  const column = prefix.length - prefix.lastIndexOf('\n');
  const writable = editor.writable && available && !busy;
  useEffect(() => {
    if (lastRevision.current === draftRevision) return;
    lastRevision.current = draftRevision;
    if (draftKey) setNanoDraft(draftKey);
    setOffer(undefined);
  }, [draftKey, draftRevision]);
  useEffect(() => { area.current?.focus(); }, []);
  useEffect(() => {
    if (cursor.current === undefined) return;
    area.current?.setSelectionRange(cursor.current, cursor.current);
    cursor.current = undefined;
  }, [text]);

  function write() {
    if (!writable) return;
    setStatus('');
    save(editor.id, text);
  }

  function requestExit() {
    if (busy) return;
    if (modified) setMode('exit');
    else close();
  }

  function discardDraft() {
    if (draftKey) setNanoDraft(draftKey);
    setOffer(undefined);
  }

  function updateText(next: string) {
    setText(next);
    setOffer(undefined);
    if (draftKey) setNanoDraft(draftKey, draftRevision, next === editor.text ? undefined : next);
  }

  function replace(start: number, end: number, insert: string) {
    const next = text.slice(0, start) + insert + text.slice(end);
    if (new Blob([next]).size > 4096) { setStatus('Virtual editor limit is 4096 bytes.'); return; }
    cursor.current = start + insert.length;
    setOffset(cursor.current);
    updateText(next);
    area.current?.focus();
  }

  function cut() {
    if (!writable || !area.current) return;
    const position = area.current.selectionStart;
    const start = position ? text.lastIndexOf('\n', position - 1) + 1 : 0;
    const newline = text.indexOf('\n', position);
    const end = newline < 0 ? text.length : newline + 1;
    cutText.current = text.slice(start, end);
    replace(start, end, '');
  }

  function paste() {
    if (writable && area.current && cutText.current) replace(area.current.selectionStart, area.current.selectionEnd, cutText.current);
  }

  function find() {
    if (!query || !area.current) return;
    const found = text.indexOf(query, area.current.selectionEnd);
    const index = found < 0 ? text.indexOf(query) : found;
    setMode(null);
    area.current.focus();
    if (index < 0) { setStatus('No matching text.'); return; }
    area.current.setSelectionRange(index, index + query.length);
    setOffset(index);
    setStatus('');
  }

  function shortcut(event: KeyboardEvent<HTMLElement>) {
    if (!event.ctrlKey || event.altKey || event.metaKey || event.nativeEvent.isComposing) return;
    const action = { o: write, x: requestExit, k: cut, u: paste, w: () => setMode('search'), g: () => setMode('help') }[event.key.toLowerCase()];
    if (!action) return;
    event.preventDefault();
    event.stopPropagation();
    action();
  }

  return <section className="virtual-nano" aria-label="Virtual nano editor" onKeyDown={shortcut}>
    <header><h3>{editor.path}</h3><span>{!editor.writable ? 'Read only' : modified ? 'Modified' : 'Saved'}</span></header>
    {offer && <div role="alert">
      <p>{offer.revision === draftRevision ? 'An unsaved draft is available.' : 'The saved file changed. This draft can no longer be restored.'}</p>
      {offer.revision === draftRevision && <button type="button" disabled={!writable} onClick={() => {
        if (offer.expiresAt <= Date.now()) { discardDraft(); return; }
        setText(offer.text);
        setOffer(undefined);
        area.current?.focus();
      }}>Restore unsaved draft</button>}
      <button type="button" onClick={discardDraft}>Discard draft</button>
    </div>}
    <textarea aria-label="Virtual file contents" ref={area} value={text} readOnly={!writable}
      spellCheck={false} autoCapitalize="none" onSelect={(event) => setOffset(event.currentTarget.selectionStart)}
      onChange={(event) => {
        if (new Blob([event.target.value]).size > 4096) { setStatus('Virtual editor limit is 4096 bytes.'); return; }
        updateText(event.target.value); setOffset(event.target.selectionStart); setStatus('');
      }} maxLength={4096} />
    <div className="nano-status"><span>Line {line}, column {column}</span>
      <span role="status">{!available ? 'Console unavailable. Edits are kept in this editor.' : status || reply?.output}</span></div>
    {mode === 'search' && <form onSubmit={(event) => { event.preventDefault(); find(); }}>
      <label>Find text <input autoFocus value={query} onChange={(event) => setQuery(event.target.value)} /></label>
      <button type="submit">Find next</button><button type="button" onClick={() => setMode(null)}>Cancel</button>
    </form>}
    {mode === 'help' && <p>Use the arrow keys, Home, End, Page Up and Page Down to move. Use the controls below or their shortcuts to edit and save.</p>}
    {mode === 'exit' && <div role="alert">
      <p>This file has unsaved changes.</p>
      <button type="button" onClick={() => { discardDraft(); close(); }}>Discard and exit</button>
      <button type="button" onClick={() => { setMode(null); area.current?.focus(); }}>Keep editing</button>
    </div>}
    <footer>
      <button type="button" onClick={write} disabled={!writable}>^O Save</button>
      <button type="button" onClick={requestExit} disabled={busy}>^X Exit</button>
      <button type="button" onClick={cut} disabled={!writable}>^K Cut line</button>
      <button type="button" onClick={paste} disabled={!writable}>^U Paste line</button>
      <button type="button" onClick={() => setMode(mode === 'search' ? null : 'search')}>^W Search</button>
      <button type="button" onClick={() => setMode(mode === 'help' ? null : 'help')}>^G Help</button>
    </footer>
  </section>;
}
