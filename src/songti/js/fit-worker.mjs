import { createInterface } from "node:readline";
import { fitMedians } from "./fit.mjs";

for await (const line of createInterface({ input: process.stdin })) {
  try {
    console.log(JSON.stringify(fitMedians(JSON.parse(line))));
  } catch (error) {
    console.log(JSON.stringify({ error: error.message, kind: error.name }));
  }
}
