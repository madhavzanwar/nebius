import { mergeConfig } from "vitest/config";
import base from "./vitest.config.mts";

/** `npm run eval`: the test set for Nemotron. It is slow and needs the network, so `npm test` leaves it out. */
export default mergeConfig(base, {
  test: { include: ["engine/eval/*.eval.ts"], testTimeout: 1_800_000, disableConsoleIntercept: true },
});
