import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useState } from 'react';
import { Tabs } from './index';
import type { TabItem } from './index';

const items: readonly TabItem[] = [
  { id: 'card', label: 'Model card', content: <p>Card content</p> },
  { id: 'files', label: 'Files', content: <button type="button">Download options</button> },
  { id: 'reputation', label: 'Reputation', content: <p>Reputation content</p> },
];
const noFetch = vi.fn(() => { throw new Error('Tests must not access the network.'); });
beforeEach(() => vi.stubGlobal('fetch', noFetch));
afterEach(() => {
  cleanup();
  expect(noFetch).not.toHaveBeenCalled();
  vi.unstubAllGlobals();
});

describe('Tabs', () => {
  it('labels the tablist, selects one tab, and associates every mounted panel', () => {
    render(<Tabs label="Repository views" items={items} />);
    expect(screen.getByRole('tablist', { name: 'Repository views' }).getAttribute('aria-orientation')).toBe('horizontal');
    const tabs = screen.getAllByRole('tab');
    expect(tabs.map((tab) => tab.getAttribute('aria-selected'))).toEqual(['true', 'false', 'false']);
    expect(tabs.map((tab) => tab.tabIndex)).toEqual([0, -1, -1]);
    for (const [index, tab] of tabs.entries()) {
      expect(tab.getAttribute('type')).toBe('button');
      const panel = document.getElementById(tab.getAttribute('aria-controls')!)!;
      expect(panel.getAttribute('role')).toBe('tabpanel');
      expect(panel.getAttribute('aria-labelledby')).toBe(tab.id);
      expect(panel.hidden).toBe(index !== 0);
    }
    expect(screen.getByRole('tabpanel', { name: 'Model card' }).tabIndex).toBe(0);
    expect(screen.queryByRole('button', { name: 'Download options' })).toBeNull();
  });

  it('moves focus with arrows and wraps without automatically selecting', () => {
    const onChange = vi.fn();
    render(<Tabs label="Views" items={items} onChange={onChange} />);
    const [card, files, reputation] = screen.getAllByRole('tab');
    act(() => card.focus());
    fireEvent.keyDown(card, { key: 'ArrowLeft' });
    expect(document.activeElement).toBe(reputation);
    expect(card.getAttribute('aria-selected')).toBe('true');
    fireEvent.keyDown(reputation, { key: 'ArrowRight' });
    expect(document.activeElement).toBe(card);
    fireEvent.keyDown(card, { key: 'ArrowRight' });
    expect(document.activeElement).toBe(files);
    expect(files.tabIndex).toBe(0);
    expect(card.tabIndex).toBe(-1);
    expect(onChange).not.toHaveBeenCalled();
  });

  it.each(['Enter', ' '])('selects with %j, updates the panel, and reports one change', (key) => {
    const onChange = vi.fn();
    render(<Tabs label="Views" items={items} onChange={onChange} />);
    const files = screen.getByRole('tab', { name: 'Files' });
    fireEvent.keyDown(files, { key });
    expect(files.getAttribute('aria-selected')).toBe('true');
    expect(screen.getByRole('tabpanel', { name: 'Files' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Download options' })).toBeTruthy();
    expect(onChange).toHaveBeenCalledExactlyOnceWith('files');
  });

  it('supports Home/End and skips disabled tabs in both directions', () => {
    render(<Tabs label="Views" items={items.map((item) => ({ ...item, disabled: item.id === 'files' }))} />);
    const [card, files, reputation] = screen.getAllByRole('tab');
    expect((files as HTMLButtonElement).disabled).toBe(true);
    act(() => card.focus());
    fireEvent.keyDown(card, { key: 'ArrowRight' });
    expect(document.activeElement).toBe(reputation);
    fireEvent.keyDown(reputation, { key: 'ArrowLeft' });
    expect(document.activeElement).toBe(card);
    fireEvent.keyDown(card, { key: 'End' });
    expect(document.activeElement).toBe(reputation);
    fireEvent.keyDown(reputation, { key: 'Home' });
    expect(document.activeElement).toBe(card);
    fireEvent.click(files);
    expect(screen.getByRole('tabpanel', { name: 'Model card' })).toBeTruthy();
  });

  it.each(['Tab', 'ArrowUp', 'ArrowDown', 'Escape'])('leaves %s to the browser', (key) => {
    render(<Tabs label="Views" items={items} />);
    const card = screen.getByRole('tab', { name: 'Model card' });
    act(() => card.focus());
    expect(fireEvent.keyDown(card, { key })).toBe(true);
    expect(document.activeElement).toBe(card);
  });

  it('leaves modified navigation keys to the browser', () => {
    render(<Tabs label="Views" items={items} />);
    const card = screen.getByRole('tab', { name: 'Model card' });
    act(() => card.focus());
    expect(fireEvent.keyDown(card, { key: 'ArrowLeft', altKey: true })).toBe(true);
    expect(document.activeElement).toBe(card);
  });

  it('returns the active tab to the tab order after focus leaves the list', () => {
    render(<><Tabs label="Views" items={items} /><button type="button">Outside</button></>);
    const card = screen.getByRole('tab', { name: 'Model card' });
    const files = screen.getByRole('tab', { name: 'Files' });
    act(() => card.focus());
    fireEvent.keyDown(card, { key: 'ArrowRight' });
    act(() => screen.getByRole('button', { name: 'Outside' }).focus());
    expect(card.tabIndex).toBe(0);
    expect(files.tabIndex).toBe(-1);
  });

  it('honors defaultValue and clicks without re-emitting a selection of the same tab', () => {
    const onChange = vi.fn();
    render(<Tabs label="Views" items={items} defaultValue="files" onChange={onChange} />);
    expect(screen.getByRole('tabpanel', { name: 'Files' })).toBeTruthy();
    fireEvent.click(screen.getByRole('tab', { name: 'Files' }));
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('tab', { name: 'Reputation' }));
    expect(screen.getByRole('tabpanel', { name: 'Reputation' })).toBeTruthy();
    expect(onChange).toHaveBeenCalledExactlyOnceWith('reputation');
  });

  it('supports controlled selection without changing until the parent updates', () => {
    const onChange = vi.fn();
    const { rerender } = render(<Tabs label="Views" items={items} value="card" onChange={onChange} />);
    fireEvent.click(screen.getByRole('tab', { name: 'Files' }));
    expect(onChange).toHaveBeenCalledExactlyOnceWith('files');
    expect(screen.getByRole('tabpanel', { name: 'Model card' })).toBeTruthy();
    rerender(<Tabs label="Views" items={items} value="files" onChange={onChange} />);
    expect(screen.getByRole('tabpanel', { name: 'Files' })).toBeTruthy();
  });

  it('preserves panel state while hidden', () => {
    function Counter() {
      const [count, setCount] = useState(0);
      return <button type="button" onClick={() => setCount(count + 1)}>Count {count}</button>;
    }
    render(<Tabs label="Builds" items={[{ id: 'one', label: 'One', content: <Counter /> }, { id: 'two', label: 'Two', content: 'Other build' }]} />);
    fireEvent.click(screen.getByRole('button', { name: 'Count 0' }));
    fireEvent.click(screen.getByRole('tab', { name: 'Two' }));
    expect(screen.queryByRole('button', { name: 'Count 1' })).toBeNull();
    fireEvent.click(screen.getByRole('tab', { name: 'One' }));
    expect(screen.getByRole('button', { name: 'Count 1' })).toBeTruthy();
  });

  it('falls back to the first enabled tab when a selected tab disappears or is disabled', () => {
    const onChange = vi.fn();
    const { rerender } = render(<Tabs label="Views" items={items} defaultValue="files" onChange={onChange} />);
    rerender(<Tabs label="Views" items={items.filter((item) => item.id !== 'files')} onChange={onChange} />);
    expect(screen.getByRole('tabpanel', { name: 'Model card' })).toBeTruthy();
    rerender(<Tabs label="Views" items={items.map((item) => ({ ...item, disabled: item.id !== 'reputation' }))} value="files" onChange={onChange} />);
    expect(screen.getByRole('tabpanel', { name: 'Reputation' })).toBeTruthy();
    expect(onChange).not.toHaveBeenCalled();
  });

  it('handles empty and entirely disabled collections without an active tab', () => {
    const { rerender } = render(<Tabs label="Builds" items={[]} />);
    expect(screen.getByText('No tabs available.')).toBeTruthy();
    expect(screen.queryByRole('tablist')).toBeNull();
    rerender(<Tabs label="Builds" items={items.map((item) => ({ ...item, disabled: true }))} />);
    expect(screen.getAllByRole('tab').every((tab) => tab.tabIndex === -1)).toBe(true);
    expect(screen.queryByRole('tabpanel')).toBeNull();
  });

  it('assigns unique DOM IDs across multiple instances with identical item IDs', () => {
    render(<><Tabs label="First" items={items} /><Tabs label="Second" items={items} /></>);
    const tabs = screen.getAllByRole('tab');
    expect(new Set(tabs.map((tab) => tab.id)).size).toBe(tabs.length);
    const second = screen.getByRole('tablist', { name: 'Second' });
    fireEvent.click(within(second).getByRole('tab', { name: 'Files' }));
    expect(screen.getAllByRole('tabpanel').map((panel) => panel.textContent)).toEqual(['Card content', 'Download options']);
  });

  it.each([
    [{ id: '', label: 'Empty', content: null }],
    [{ id: 'a', label: 'A', content: null }, { id: 'a', label: 'Duplicate', content: null }],
  ])('refuses ambiguous tab IDs', (...invalidItems) => {
    expect(() => render(<Tabs label="Invalid" items={invalidItems} />)).toThrow('Tab IDs must be unique and nonempty.');
  });
});
