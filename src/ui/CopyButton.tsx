import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';

/** Clipboard text and a human-readable description, e.g. "owner address". */
export interface CopyButtonProps {
  readonly value: string;
  readonly label?: string;
  readonly className?: string;
}

/**
 * Copies on an explicit click/keyboard activation. Announces success/failure.
 * When clipboard access is unavailable or denied, exposes a selected read-only
 * field for manual copying. No Permissions API queries, legacy APIs, or timers.
 */
export function CopyButton({ value, label = 'value', className = '' }: CopyButtonProps) {
  const [state, setState] = useState<'idle' | 'copying' | 'copied' | 'manual'>('idle');
  const request = useRef(0);
  const manual = useRef<HTMLTextAreaElement>(null);
  const statusId = useId();

  useEffect(() => {
    request.current += 1;
    setState('idle');
    return () => { request.current += 1; };
  }, [value]);

  // Layout effect: the field must never be in the document without its focus and selection.
  useLayoutEffect(() => {
    if (state === 'manual') {
      manual.current?.focus();
      manual.current?.select();
    }
  }, [state]);

  async function copy() {
    const current = ++request.current;
    setState('copying');
    try {
      if (!navigator.clipboard?.writeText) throw new Error('Clipboard unavailable');
      await navigator.clipboard.writeText(value);
      if (current === request.current) setState('copied');
    } catch {
      if (current === request.current) setState('manual');
    }
  }

  return (
    <span className={`ui-kit ui-copy ${className}`}>
      <button type="button" className="ui-button" aria-label={`Copy ${label}`} aria-describedby={statusId}
        disabled={state === 'copying'} onClick={() => { void copy(); }}>
        {state === 'copying' ? 'Copying…' : state === 'copied' ? 'Copied' : 'Copy'}
      </button>
      <span id={statusId} role="status" aria-live="polite" aria-atomic="true" className="ui-copy-status">
        {state === 'copied' ? `Copied ${label}.` : state === 'manual' ? 'Clipboard unavailable. Select and copy the value below.' : ''}
      </span>
      {state === 'manual' && (
        <textarea ref={manual} className="ui-copy-manual" aria-label={`Value to copy: ${label}`} readOnly
          value={value} rows={2} onFocus={(event) => event.currentTarget.select()} />
      )}
    </span>
  );
}
