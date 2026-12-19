/** Internal JSON parser. The caller bounds input bytes before decoding UTF-8. */
export function parseUniqueJson(text: string): unknown {
  let at = 0;
  // Valid manifest/1 documents need only seven container levels. Bound recursion even
  // for invalid input, without relying on the engine's stack overflow behavior.
  const maxDepth = 64;
  const error = (message: string): never => {
    throw new SyntaxError(`${message} at character ${at}`);
  };
  const whitespace = () => {
    while (text[at] === ' ' || text[at] === '\t' || text[at] === '\r' || text[at] === '\n') at++;
  };
  const digit = () => text[at] !== undefined && text[at]! >= '0' && text[at]! <= '9';

  function string(): string {
    if (text[at] !== '"') error('expected a quoted string');
    const start = at++;
    while (at < text.length) {
      const c = text[at++]!;
      if (c === '"') {
        // Only a complete string token is delegated to the native escape decoder.
        // In particular, object members never reach JSON.parse and cannot overwrite.
        return JSON.parse(text.slice(start, at)) as string;
      }
      if (c.charCodeAt(0) < 0x20) error('unescaped control character in string');
      if (c === '\\') {
        const escape = text[at++];
        if (escape === 'u') {
          for (let i = 0; i < 4; i++) {
            const h = text[at++];
            if (h === undefined || !((h >= '0' && h <= '9') || (h >= 'a' && h <= 'f') || (h >= 'A' && h <= 'F'))) {
              error('expected four hexadecimal digits in Unicode escape');
            }
          }
        } else if (escape === undefined || !'"\\/bfnrt'.includes(escape)) {
          error('invalid string escape');
        }
      }
    }
    return error('unterminated string');
  }

  function number(): number {
    const start = at;
    if (text[at] === '-') at++;
    if (text[at] === '0') at++;
    else {
      if (!digit()) error('expected a digit');
      while (digit()) at++;
    }
    if (text[at] === '.') {
      at++;
      if (!digit()) error('expected a digit after decimal point');
      while (digit()) at++;
    }
    if (text[at] === 'e' || text[at] === 'E') {
      at++;
      if (text[at] === '+' || text[at] === '-') at++;
      if (!digit()) error('expected an exponent digit');
      while (digit()) at++;
    }
    // This is a validated JSON numeric token, not coercion of an arbitrary value.
    // Schema validation below still rejects unsafe integers and non-finite hints.
    return Number(text.slice(start, at));
  }

  function value(depth: number): unknown {
    whitespace();
    const c = text[at];
    if (c === '{' || c === '[') {
      if (depth >= maxDepth) error(`nesting exceeds ${maxDepth} containers`);
      at++;
      whitespace();
      if (c === '{') {
        const result: Record<string, unknown> = {};
        const seen = new Set<string>();
        if (text[at] === '}') { at++; return result; }
        while (true) {
          const key = string();
          if (seen.has(key)) error(`duplicate object key ${JSON.stringify(key)}`);
          seen.add(key);
          whitespace();
          if (text[at++] !== ':') error("expected ':' after object key");
          const member = value(depth + 1);
          // __proto__ is an ordinary own JSON property, never a prototype setter.
          Object.defineProperty(result, key, { value: member, enumerable: true, writable: true, configurable: true });
          whitespace();
          const separator = text[at++];
          if (separator === '}') return result;
          if (separator !== ',') error("expected ',' or '}'");
          whitespace();
        }
      }
      const result: unknown[] = [];
      if (text[at] === ']') { at++; return result; }
      while (true) {
        result.push(value(depth + 1));
        whitespace();
        const separator = text[at++];
        if (separator === ']') return result;
        if (separator !== ',') error("expected ',' or ']'");
      }
    }
    if (c === '"') return string();
    if (c === '-' || digit()) return number();
    for (const [token, result] of [['true', true], ['false', false], ['null', null]] as const) {
      if (text.startsWith(token, at)) { at += token.length; return result; }
    }
    return error('expected a JSON value');
  }

  const result = value(0);
  whitespace();
  if (at !== text.length) error('unexpected trailing input');
  return result;
}
