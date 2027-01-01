import * as readline from "node:readline";

interface Input {
  lines: AsyncIterator<string>;
  reader: readline.Interface;
}

let input: Input | null = null;
let whatChanged = (): string => "Nothing was changed.";

function stop(): never {
  console.error(`\nStopped. ${whatChanged()}`);
  process.exit(1);
}

function openInput(): Input {
  const reader = readline.createInterface({ input: process.stdin, output: process.stdout });
  reader.on("SIGINT", stop);

  return { lines: reader[Symbol.asyncIterator](), reader };
}

export function sayWhenStopped(say: () => string): void {
  whatChanged = say;
}

export async function ask(question: string): Promise<string> {
  input ??= openInput();
  input.reader.setPrompt(question);
  process.stdout.write(question);
  const line = await input.lines.next();

  return line.done === true ? stop() : line.value.trim();
}

export function forgetTypedAhead(): void {
  input?.reader.close();
  input = null;
}
