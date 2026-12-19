/**
 * Side-effect import for UI tests. Testing Library waits 1 s and Vitest 5 s by
 * default, which a loaded machine can exceed while nothing is wrong. Waits still
 * end as soon as their condition holds; only a genuine failure takes longer.
 */
import { configure } from '@testing-library/react';
import { vi } from 'vitest';

configure({ asyncUtilTimeout: 10_000 });
vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 });
