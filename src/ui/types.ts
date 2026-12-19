/** A hexadecimal identifier. The router additionally enforces exactly 32 bytes. */
export type Bytes32 = `0x${string}`;

/** Registry enum order; numeric on-chain values index this immutable tuple. */
export const MODEL_RELATIONS = Object.freeze(['BASE', 'FINETUNE', 'QUANTIZED', 'ADAPTER', 'MERGE'] as const);

/** A known ModelRegistry relation, in its display/query-string spelling. */
export type ModelRelation = (typeof MODEL_RELATIONS)[number];
