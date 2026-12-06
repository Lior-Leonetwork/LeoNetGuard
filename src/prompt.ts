import { createInterface } from "node:readline/promises";
import pc from "picocolors";

/** Ask a yes/no question on the terminal. Anything but y/yes is no. Not a terminal: no. */
export async function ttyConfirm(question: string): Promise<boolean> {
  if (!process.stdin.isTTY) return false;
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    const answer = await rl.question(`${question} ${pc.dim("[y/N]")} `);
    return /^y(es)?$/i.test(answer.trim());
  } finally {
    rl.close();
  }
}
