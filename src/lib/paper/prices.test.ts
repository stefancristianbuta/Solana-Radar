import assert from "node:assert/strict";
import test from "node:test";
import { fillPaperLiquidity, sanePaperPrice } from "./prices";

test("price without liquidity is kept when the move is not absurd", () => {
  assert.equal(sanePaperPrice(0.00012, null, 0.0001), 0.00012);
  assert.equal(sanePaperPrice(0.00012, undefined, 0.0001), 0.00012);
});

test("missing liquidity is filled from feed, then last known value", () => {
  assert.equal(fillPaperLiquidity(null, 5944, 1000), 5944);
  assert.equal(fillPaperLiquidity(null, null, 5944), 5944);
  assert.equal(fillPaperLiquidity(null, null, null), null);
});

test("a genuinely absurd price is still rejected without liquidity", () => {
  assert.equal(sanePaperPrice(1, null, 0.0001), null);
});

test("known collapsed liquidity still rejects the quote", () => {
  assert.equal(sanePaperPrice(0.00012, 100, 0.0001), null);
});
