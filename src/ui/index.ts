/**
 * Shared ModelHub presentation kit and hash-only router.
 *
 * Import from `src/ui` to include ui.css once; it uses the palette in base.css.
 * Components receive data through props and never fetch blockchain or network
 * data. Address/HashText are presentation components, not data validators.
 * Route/query contracts and every prop type are exported for view integration.
 *
 * @example
 * ```tsx
 * import { SlugWithOwner, useRoute } from './ui';
 * const route = useRoute();
 * // Render a view for route.kind; supply validated repository data via props.
 * ```
 * @packageDocumentation
 */
import './ui.css';

export { MODEL_RELATIONS } from './types';
export type { Bytes32, ModelRelation } from './types';
export { parseHash, formatRoute, navigate, useRoute } from './router';
export type { ExplorerQuery, ModelTab, Route } from './router';
export { CopyButton } from './CopyButton';
export type { CopyButtonProps } from './CopyButton';
export { Address, HashText, SlugWithOwner, RelationBadge, RegistryLabel } from './Identity';
export type { AddressProps, HashTextProps, SlugWithOwnerProps, RelationBadgeProps, RegistryLabelProps } from './Identity';
export { Notice, AsyncState } from './Feedback';
export type { NoticeProps, AsyncStateProps } from './Feedback';
export { Tabs } from './Tabs';
export type { TabItem, TabsProps } from './Tabs';
export { Markdown } from './Markdown';
export type { MarkdownProps } from './Markdown';
