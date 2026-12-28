import * as readline from "node:readline";

export async function ask(question: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });

    rl.once("close", () => {
      reject(new Error("\nStopped. Nothing was changed."));
    });
    rl.question(question, (answer) => {
      resolve(answer.trim());
      rl.close();
    });
  });
}
