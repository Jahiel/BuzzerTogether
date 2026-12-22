import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

test("the app and the server use the same protocol file", () => {
  const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
  assert.equal(read("../../BuzzerTogether/utils/protocol.js"), read("../src/protocol.js"));
});
