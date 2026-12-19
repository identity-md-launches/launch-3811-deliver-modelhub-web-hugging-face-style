import type { ReactNode } from 'react';

/** A persistent notice. Frozen notices have no dismissal control. */
export interface NoticeProps {
  readonly tone: 'info' | 'warning' | 'frozen';
  readonly children: ReactNode;
  readonly title?: string;
  readonly className?: string;
}

/** Notice with a textual tone label, so meaning never relies on color alone. */
export function Notice({ tone, children, title, className = '' }: NoticeProps) {
  const label = { info: 'Info', warning: 'Warning', frozen: 'Frozen' }[tone];
  return (
    <div className={`ui-kit ui-notice ui-notice-${tone} ${className}`} role={tone === 'warning' ? 'alert' : tone === 'info' ? 'status' : 'note'}>
      <strong className="ui-notice-title">{label}{title ? `: ${title}` : ''}</strong>
      <div className="ui-notice-content">{children}</div>
    </div>
  );
}

/**
 * Discriminated display state. Partial results retain children and show loaded /
 * total counts; callers supply nonnegative integer counts with loaded <= total.
 * Error states require a retry action. Ready passes through its content.
 */
export type AsyncStateProps = { readonly className?: string } & (
  | { readonly status: 'loading'; readonly message?: string }
  | { readonly status: 'empty'; readonly message?: string }
  | { readonly status: 'error'; readonly error: Error | string; readonly onRetry: () => void; readonly retryLabel?: string }
  | { readonly status: 'partial'; readonly loaded: number; readonly total: number; readonly children: ReactNode; readonly message?: string; readonly onRetry?: () => void }
  | { readonly status: 'ready'; readonly children: ReactNode }
);

/** Consistent, announced loading/empty/error/partial states around asynchronous data. */
export function AsyncState(props: AsyncStateProps) {
  const className = `ui-kit ui-async ${props.className ?? ''}`;
  if (props.status === 'ready') return <div className={className}>{props.children}</div>;
  if (props.status === 'loading') {
    return <div className={className} aria-busy="true"><p role="status">{props.message ?? 'Loading…'}</p></div>;
  }
  if (props.status === 'empty') return <div className={className}><p role="status">{props.message ?? 'No results found.'}</p></div>;
  if (props.status === 'error') {
    return (
      <div className={className}>
        <Notice tone="warning" title="Unable to load data">{typeof props.error === 'string' ? props.error : props.error.message}</Notice>
        <button type="button" className="ui-button" onClick={props.onRetry}>{props.retryLabel ?? 'Retry'}</button>
      </div>
    );
  }
  return (
    <div className={className}>
      <Notice tone="info" title="Partial results">
        <p>Loaded {props.loaded} of {props.total} records.</p>
        {props.message && <p>{props.message}</p>}
      </Notice>
      {props.onRetry && <button type="button" className="ui-button" onClick={props.onRetry}>Retry missing records</button>}
      <div className="ui-async-content">{props.children}</div>
    </div>
  );
}
