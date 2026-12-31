import assert from "node:assert/strict";
import test from "node:test";
import { slippageBps } from "./executor";

test("AMM impact increases with order size", () => {
  assert.equal(slippageBps(20_000, 200), 236);
  assert.ok(slippageBps(20_000, 400) > slippageBps(20_000, 200));
});

test("deeper pools produce lower simulated impact", () => {
  assert.ok(slippageBps(100_000, 200) < slippageBps(20_000, 200));
});

test("invalid or zero notional does not create negative impact", () => {
  assert.equal(slippageBps(20_000, 0), 40);
  assert.equal(slippageBps(20_000, -100), 40);
  assert.equal(slippageBps(Number.NaN, Number.NaN), 40);
});

test("simulated slippage is capped at the configured hard ceiling", () => {
  assert.equal(slippageBps(500, 100_000), 900);
});
