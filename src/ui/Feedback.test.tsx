import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AsyncState, Notice } from './index';

const noFetch = vi.fn(() => { throw new Error('Tests must not access the network.'); });
beforeEach(() => vi.stubGlobal('fetch', noFetch));
afterEach(() => {
  cleanup();
  expect(noFetch).not.toHaveBeenCalled();
  vi.unstubAllGlobals();
});

describe('Notice', () => {
  it.each([
    { tone: 'info', label: 'Info', role: 'status' },
    { tone: 'warning', label: 'Warning', role: 'alert' },
    { tone: 'frozen', label: 'Frozen', role: 'note' },
  ] as const)('gives $tone a textual label and $role semantics', ({ tone, label, role }) => {
    render(<Notice tone={tone}>Records are claims.</Notice>);
    expect(screen.getByRole(role).textContent).toContain(label);
    expect(screen.getByText('Records are claims.')).toBeTruthy();
  });

  it('retains the tone label when a custom title is supplied', () => {
    render(<Notice tone="warning" title="Claims, not audits">Anyone can deploy a registry.</Notice>);
    expect(screen.getByText('Warning: Claims, not audits')).toBeTruthy();
  });

  it('keeps the v1 frozen banner permanent without dismissal', () => {
    const banner = 'Frozen (v1 held): REL-01, same-commit voting, SS-02, SS-06';
    const { rerender } = render(<Notice tone="frozen">{banner}</Notice>);
    expect(screen.getByText(banner)).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
    rerender(<Notice tone="frozen">{banner}</Notice>);
    expect(screen.getByText(banner)).toBeTruthy();
  });
});

describe('AsyncState', () => {
  it('announces loading and marks the containing state busy', () => {
    const { container, rerender } = render(<AsyncState status="loading" />);
    expect(screen.getByRole('status').textContent).toBe('Loading…');
    expect(container.firstElementChild?.getAttribute('aria-busy')).toBe('true');
    rerender(<AsyncState status="loading" message="Reading commit history…" />);
    expect(screen.getByRole('status').textContent).toBe('Reading commit history…');
  });

  it('announces default and customized empty states without a loading flag', () => {
    const { container, rerender } = render(<AsyncState status="empty" />);
    expect(screen.getByRole('status').textContent).toBe('No results found.');
    expect(container.querySelector('[aria-busy="true"]')).toBeNull();
    rerender(<AsyncState status="empty" message="No attestations for this commit." />);
    expect(screen.getByRole('status').textContent).toBe('No attestations for this commit.');
  });

  it.each([new Error('RPC unavailable'), 'RPC unavailable'])('shows errors and a functioning retry for %s', (error) => {
    const onRetry = vi.fn();
    render(<AsyncState status="error" error={error} onRetry={onRetry} />);
    expect(screen.getByRole('alert').textContent).toContain('Unable to load data');
    expect(screen.getByText('RPC unavailable')).toBeTruthy();
    const button = screen.getByRole('button', { name: 'Retry' });
    expect(button.getAttribute('type')).toBe('button');
    fireEvent.click(button);
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it('supports a custom retry label and escapes hostile error strings', () => {
    const { container } = render(<AsyncState status="error" error="<img src=x onerror=alert(1)>" onRetry={() => {}} retryLabel="Try again" />);
    expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
    expect(screen.getByText('<img src=x onerror=alert(1)>')).toBeTruthy();
    expect(container.querySelector('img')).toBeNull();
  });

  it('retains partial data, announces counts and explanation, and retries missing data', () => {
    const onRetry = vi.fn();
    render(<AsyncState status="partial" loaded={3} total={8} message="Some manifests could not be retrieved." onRetry={onRetry}>
      <a href="#/">Available repository</a>
    </AsyncState>);
    expect(screen.getByRole('status').textContent).toContain('Partial results');
    expect(screen.getByText('Loaded 3 of 8 records.')).toBeTruthy();
    expect(screen.getByText('Some manifests could not be retrieved.')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Available repository' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Retry missing records' }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it('shows zero partial results and permits a caller with no retry capability', () => {
    render(<AsyncState status="partial" loaded={0} total={8}>{null}</AsyncState>);
    expect(screen.getByText('Loaded 0 of 8 records.')).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('clears loading, error, and partial announcements when ready', () => {
    const { container, rerender } = render(<AsyncState status="loading" />);
    rerender(<AsyncState status="error" error="Timed out" onRetry={() => {}} />);
    rerender(<AsyncState status="partial" loaded={1} total={2}>First result</AsyncState>);
    rerender(<AsyncState status="ready"><p>All records</p></AsyncState>);
    expect(screen.getByText('All records')).toBeTruthy();
    expect(screen.queryByRole('status')).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(container.querySelector('[aria-busy="true"]')).toBeNull();
    expect(screen.queryByRole('button')).toBeNull();
  });
});
