import { vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { VirtualNano } from './VirtualNano';

test('edits, searches, saves and confirms discard using the virtual nano controls', () => {
  const save = vi.fn();
  const close = vi.fn();
  render(<VirtualNano editor={{ id: 'edit', path: '/tmp/notes', text: 'first\nsecond', writable: true }}
    available busy={false} save={save} close={close} />);
  const area = screen.getByRole('textbox', { name: 'Virtual file contents' });
  area.setSelectionRange(0, 0);
  fireEvent.keyDown(area, { key: 'k', ctrlKey: true });
  expect(area).toHaveValue('second');
  fireEvent.keyDown(area, { key: 'u', ctrlKey: true });
  expect(area).toHaveValue('first\nsecond');
  fireEvent.click(screen.getByRole('button', { name: '^W Search' }));
  fireEvent.change(screen.getByRole('textbox', { name: 'Find text' }), { target: { value: 'second' } });
  fireEvent.click(screen.getByRole('button', { name: 'Find next' }));
  expect([area.selectionStart, area.selectionEnd]).toEqual([6, 12]);
  fireEvent.change(area, { target: { value: 'updated' } });
  fireEvent.keyDown(area, { key: 'o', ctrlKey: true });
  expect(save).toHaveBeenCalledWith('edit', 'updated');
  fireEvent.keyDown(area, { key: 'x', ctrlKey: true });
  expect(screen.getByRole('alert')).toHaveTextContent('unsaved changes');
  expect(close).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Discard and exit' }));
  expect(close).toHaveBeenCalledTimes(1);
});

test('requires explicit recovery and refuses to restore drafts over a changed saved revision', () => {
  const save = vi.fn();
  const close = vi.fn();
  const editor = { id: 'first', path: '/tmp/notes', text: 'saved', writable: true,
    draftScope: 'blue-console-file', draftRevision: 'revision-1' };
  const open = (roundId, current = editor) => render(<VirtualNano editor={current} roundId={roundId}
    available busy={false} save={save} close={close} />);
  const original = open('round-1');
  fireEvent.change(screen.getByLabelText('Virtual file contents'), { target: { value: 'unsaved' } });
  original.unmount();
  const unrelated = open('round-2');
  expect(screen.queryByRole('button', { name: 'Restore unsaved draft' })).toBeNull();
  unrelated.unmount();
  const reopened = open('round-1', { ...editor, id: 'reopened' });
  expect(screen.getByLabelText('Virtual file contents')).toHaveValue('saved');
  fireEvent.click(screen.getByRole('button', { name: 'Restore unsaved draft' }));
  expect(screen.getByLabelText('Virtual file contents')).toHaveValue('unsaved');
  expect(save).not.toHaveBeenCalled();
  reopened.unmount();
  open('round-1', { ...editor, draftRevision: 'revision-2', text: 'new saved version' });
  expect(screen.getByRole('alert')).toHaveTextContent('The saved file changed');
  expect(screen.queryByRole('button', { name: 'Restore unsaved draft' })).toBeNull();
  expect(screen.getByLabelText('Virtual file contents')).toHaveValue('new saved version');
  fireEvent.click(screen.getByRole('button', { name: 'Discard draft' }));
});

test('keeps pending edits readable when the console goes away and resumes editing on reconnect', () => {
  const save = vi.fn();
  const editor = { id: 'edit', path: '/tmp/notes', text: 'saved', writable: true };
  const nano = (available) => <VirtualNano editor={editor} available={available} busy={false}
    save={save} close={vi.fn()} />;
  const { rerender } = render(nano(true));
  const area = screen.getByRole('textbox', { name: 'Virtual file contents' });
  fireEvent.change(area, { target: { value: 'pending' } });

  rerender(nano(false));
  expect(area).toHaveAttribute('readonly');
  expect(area).toHaveValue('pending');
  expect(screen.getByRole('button', { name: '^O Save' })).toBeDisabled();
  fireEvent.keyDown(area, { key: 'o', ctrlKey: true });
  expect(save).not.toHaveBeenCalled();

  rerender(nano(true));
  expect(area).not.toHaveAttribute('readonly');
  fireEvent.keyDown(area, { key: 'o', ctrlKey: true });
  expect(save).toHaveBeenCalledWith('edit', 'pending');
});
