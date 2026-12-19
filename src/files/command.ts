const SAFE_WORD = /^[A-Za-z0-9_\/.,:@%+=-]+$/;

/**
 * Quotes one argument for a POSIX shell. Plain words stay bare; anything else
 * is single-quoted with embedded quotes escaped. A leading `-` gets a `./`
 * prefix so the argument is never read as an option. NUL is rejected.
 */
export function shellQuote(arg: string): string {
  if (arg.includes('\u0000')) throw new Error('Argument contains a NUL character');
  let value = arg;
  if (value.startsWith('-')) value = `./${value}`;
  if (value === '') return "''";
  if (SAFE_WORD.test(value)) return value;
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

/**
 * The full-verification command for a downloaded model:
 * `modelhub-cli manifest verify <manifest.json> <model-dir>` with both
 * arguments shell-quoted.
 */
export function verifyCommand(manifestPath: string, modelDir: string): string {
  return `modelhub-cli manifest verify ${shellQuote(manifestPath)} ${shellQuote(modelDir)}`;
}
