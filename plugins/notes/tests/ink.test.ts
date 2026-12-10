import { test } from "node:test";
import assert from "node:assert/strict";
import { eraseAlong, segmentWidth, shouldAppend, strokeColor, touches } from "../src/ink.ts";
import type { InkStroke } from "../src/model.ts";

const line: InkStroke = { kind: "pen", color: "ink", width: 2, points: [0, 0, 0.5, 100, 0, 0.5] };
const far: InkStroke = { kind: "pen", color: "blue", width: 2, points: [0, 200, 0.5, 100, 200, 0.5] };

test("eraser removes whole strokes it crosses and keeps others", () => {
  assert.equal(touches(line, 50, -30, 50, 30), true); // crosses the middle, no point nearby
  assert.equal(touches(line, 50, 40, 60, 40), false);
  const strokes = [line, far];
  assert.deepEqual(eraseAlong(strokes, 50, -5, 50, 5), [far]);
  assert.equal(eraseAlong(strokes, 300, 300, 310, 310), strokes);
});

test("pressure changes pen width", () => {
  assert.ok(segmentWidth(2, 1, 1) > segmentWidth(2, 0.2, 0.2));
});

test("points closer than the minimum are dropped", () => {
  assert.equal(shouldAppend([10, 10, 0.5], 10.2, 10.2), false);
  assert.equal(shouldAppend([10, 10, 0.5], 12, 10), true);
});

test("black ink follows the theme, markers are translucent", () => {
  assert.equal(strokeColor({ kind: "pen", color: "ink" }, "rgb(1, 2, 3)"), "rgb(1, 2, 3)");
  assert.match(strokeColor({ kind: "marker", color: "ink" }, "x"), /rgba\(.*0\.38\)/);
});
