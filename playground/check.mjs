import { sum } from "./sum.js";
import assert from "node:assert/strict";
assert.equal(sum(2, 3), 5);
assert.equal(sum(-4, 1), -3);
console.log("Existing calculator tests passed");
