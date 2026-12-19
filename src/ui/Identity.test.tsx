import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Address, CopyButton, HashText, MODEL_RELATIONS, RegistryLabel, RelationBadge, SlugWithOwner } from './index';
import type { Bytes32 } from './index';
import '../../test/patience';

const address = '0x733e096be00cd6c20ef0ee06258f4bf48ff3324b';
const hash: Bytes32 = `0x${'0123456789abcdef'.repeat(4)}`;
const originalClipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
const writeText = vi.fn<(value: string) => Promise<void>>();
const noFetch = vi.fn(() => { throw new Error('Tests must not access the network.'); });

beforeEach(() => {
  vi.stubGlobal('fetch', noFetch);
  writeText.mockReset().mockResolvedValue(undefined);
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
});

afterEach(() => {
  cleanup();
  expect(noFetch).not.toHaveBeenCalled();
  vi.unstubAllGlobals();
  if (originalClipboard) Object.defineProperty(navigator, 'clipboard', originalClipboard);
  else Reflect.deleteProperty(navigator, 'clipboard');
});

describe('CopyButton', () => {
  it('copies the exact value and announces success with an accessible label', async () => {
    render(<CopyButton value={hash} label="commit hash" />);
    const button = screen.getByRole('button', { name: 'Copy commit hash' });
    expect(button.getAttribute('type')).toBe('button');
    expect(screen.getByRole('status').textContent).toBe('');
    fireEvent.click(button);
    await screen.findByText('Copied commit hash.');
    expect(writeText).toHaveBeenCalledExactlyOnceWith(hash);
    expect(button.textContent).toBe('Copied');
    expect(button.getAttribute('aria-describedby')).toBe(screen.getByRole('status').id);
  });

  it('uses the default label and prevents duplicate writes while pending', async () => {
    let finish!: () => void;
    writeText.mockImplementation(() => new Promise<void>((resolve) => { finish = resolve; }));
    render(<CopyButton value="exact text" />);
    const button = screen.getByRole('button', { name: 'Copy value' }) as HTMLButtonElement;
    fireEvent.click(button);
    expect(button.disabled).toBe(true);
    expect(button.textContent).toBe('Copying…');
    fireEvent.click(button);
    expect(writeText).toHaveBeenCalledTimes(1);
    await act(async () => finish());
    expect(button.disabled).toBe(false);
    expect(screen.getByRole('status').textContent).toBe('Copied value.');
  });

  it.each(['denied', 'unavailable'] as const)('offers a selected manual-copy field when clipboard is %s', async (failure) => {
    if (failure === 'denied') writeText.mockRejectedValue(new Error('Permission denied'));
    else Object.defineProperty(navigator, 'clipboard', { configurable: true, value: undefined });
    render(<CopyButton value={hash} label="hash" />);
    fireEvent.click(screen.getByRole('button', { name: 'Copy hash' }));
    const input = await screen.findByRole('textbox', { name: 'Value to copy: hash' }) as HTMLTextAreaElement;
    expect(input.value).toBe(hash);
    expect(input.readOnly).toBe(true);
    expect(document.activeElement).toBe(input);
    expect(input.selectionStart).toBe(0);
    expect(input.selectionEnd).toBe(hash.length);
    expect(screen.getByRole('status').textContent).toMatch(/Clipboard unavailable/);
  });

  it('focuses and selects the manual-copy field in the same commit that inserts it', async () => {
    writeText.mockRejectedValue(new Error('Permission denied'));
    const { container } = render(<CopyButton value={hash} label="hash" />);
    // Mutation callbacks run before passive effects, so this catches delayed focus.
    const inserted = new Promise<{ focused: boolean; selected: number }>((resolve) => {
      new MutationObserver((_, observer) => {
        const input = container.querySelector('textarea');
        if (!input) return;
        observer.disconnect();
        resolve({ focused: document.activeElement === input, selected: input.selectionEnd - input.selectionStart });
      }).observe(container, { childList: true, subtree: true });
    });
    const actGlobal = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
    const previous = actGlobal.IS_REACT_ACT_ENVIRONMENT;
    actGlobal.IS_REACT_ACT_ENVIRONMENT = false;
    try {
      screen.getByRole('button', { name: 'Copy hash' }).click();
      expect(await inserted).toEqual({ focused: true, selected: hash.length });
    } finally {
      actGlobal.IS_REACT_ACT_ENVIRONMENT = previous;
    }
  });

  it('can retry after clipboard denial', async () => {
    writeText.mockRejectedValueOnce(new Error('Denied'));
    render(<CopyButton value="text" />);
    const button = screen.getByRole('button', { name: 'Copy value' });
    fireEvent.click(button);
    await screen.findByRole('textbox');
    fireEvent.click(button);
    await screen.findByText('Copied value.');
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(writeText).toHaveBeenCalledTimes(2);
  });

  it('resets feedback when the value changes', async () => {
    const { rerender } = render(<CopyButton value="first" />);
    fireEvent.click(screen.getByRole('button'));
    await screen.findByText('Copied value.');
    rerender(<CopyButton value="second" />);
    expect(screen.getByRole('status').textContent).toBe('');
    fireEvent.click(screen.getByRole('button'));
    await screen.findByText('Copied value.');
    expect(writeText).toHaveBeenLastCalledWith('second');
  });

  it.each(['resolve', 'reject'] as const)('ignores a stale clipboard %s after the value changes', async (outcome) => {
    let finish!: () => void;
    writeText.mockImplementationOnce(() => new Promise<void>((resolve, reject) => {
      finish = () => outcome === 'resolve' ? resolve() : reject(new Error('Old failure'));
    }));
    const { rerender } = render(<CopyButton value="first" />);
    fireEvent.click(screen.getByRole('button'));
    rerender(<CopyButton value="second" />);
    await act(async () => finish());
    expect(screen.getByRole('status').textContent).toBe('');
    expect(screen.queryByRole('textbox')).toBeNull();
    expect((screen.getByRole('button') as HTMLButtonElement).disabled).toBe(false);
  });
});

describe('identity displays', () => {
  it('Address always renders and copies every character', async () => {
    render(<Address value={address} />);
    expect(screen.getByText(address).textContent).toBe(address);
    expect(screen.getByText(address).tagName).toBe('CODE');
    fireEvent.click(screen.getByRole('button', { name: 'Copy address' }));
    await waitFor(() => expect(writeText).toHaveBeenCalledExactlyOnceWith(address));
    await screen.findByText('Copied address.');
  });

  it('HashText abbreviates visually, exposes full text accessibly, and discloses via a button', async () => {
    render(<HashText value={hash} label="commit hash" />);
    const shortened = screen.getByText('0x01234567…89abcdef');
    expect(shortened.textContent).toBe('0x01234567…89abcdef');
    expect(shortened.getAttribute('aria-hidden')).toBe('true');
    expect(shortened.parentElement?.getAttribute('title')).toBe(hash);
    expect(screen.getByText(`commit hash: ${hash}`).getAttribute('aria-hidden')).toBeNull();
    const show = screen.getByRole('button', { name: 'Show full commit hash' });
    const full = document.getElementById(show.getAttribute('aria-controls')!)!;
    expect(full.hidden).toBe(true);
    fireEvent.click(show);
    expect(show.getAttribute('aria-expanded')).toBe('true');
    expect(full.hidden).toBe(false);
    expect(full.textContent).toBe(hash);
    fireEvent.click(screen.getByRole('button', { name: 'Hide full commit hash' }));
    expect(full.hidden).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Copy commit hash' }));
    await screen.findByText('Copied commit hash.');
    expect(writeText).toHaveBeenCalledExactlyOnceWith(hash);
  });

  it('gives multiple hash disclosures independent IDs and a default label', () => {
    render(<><HashText value={hash} /><HashText value={hash} /></>);
    const buttons = screen.getAllByRole('button', { name: 'Show full hash' });
    expect(buttons[0].getAttribute('aria-controls')).not.toBe(buttons[1].getAttribute('aria-controls'));
    fireEvent.click(buttons[0]);
    expect(buttons[1].getAttribute('aria-expanded')).toBe('false');
  });

  it('pairs each linked slug with the full owner and permanent trust hint', async () => {
    render(<SlugWithOwner slug="models/example" owner={address} repoId={hash} />);
    const link = screen.getByRole('link', { name: 'models/example' });
    expect(link.getAttribute('href')).toBe(`#/model/${hash}`);
    expect(screen.getByText('Owner')).toBeTruthy();
    expect(screen.getByText(address)).toBeTruthy();
    const hint = screen.getByText('slugs are first-come and prove nothing');
    expect(link.getAttribute('aria-describedby')).toBe(hint.id);
    fireEvent.click(screen.getByRole('button', { name: 'Copy repository owner' }));
    await screen.findByText('Copied repository owner.');
    expect(writeText).toHaveBeenCalledExactlyOnceWith(address);
  });

  it('escapes hostile slugs and provides a visible label for an empty slug', () => {
    const { container, rerender } = render(<SlugWithOwner slug={'<script>alert(1)</script>'} owner={address} repoId={hash} />);
    expect(screen.getByRole('link').textContent).toBe('<script>alert(1)</script>');
    expect(container.querySelector('script')).toBeNull();
    rerender(<SlugWithOwner slug="" owner={address} repoId={hash} />);
    expect(screen.getByRole('link', { name: '(unnamed repository)' })).toBeTruthy();
    expect(screen.getByText(address)).toBeTruthy();
  });

  it('RegistryLabel cannot imply a repository owner or a verified registry', () => {
    render(<RegistryLabel />);
    expect(screen.getByText('registry: ownerless')).toBeTruthy();
    expect(screen.queryByRole('link')).toBeNull();
  });
});

describe('RelationBadge', () => {
  it.each(MODEL_RELATIONS.map((name, index) => ({ name, index })))('displays $name for its name, number, and bigint enum', ({ name, index }) => {
    const { rerender } = render(<RelationBadge relation={name} />);
    for (const relation of [name, index, BigInt(index)]) {
      rerender(<RelationBadge relation={relation} />);
      expect(screen.getByLabelText(`Relation: ${name}`).textContent).toBe(name);
    }
  });

  it.each([undefined, null, '', 'base', '5', 5, -1, 0.5, NaN, 5n, {}, '<script>'])('labels unknown input %s explicitly', (relation) => {
    render(<RelationBadge relation={relation} />);
    expect(screen.getByLabelText('Relation: unknown').textContent).toBe('unknown');
  });
});
