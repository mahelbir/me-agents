import {test} from "node:test";
import assert from "node:assert/strict";

import * as pkg from "../src/index.ts";

test("placeholder: replace with real assertions once src/index.ts exports something", () => {
    assert.equal(typeof pkg, "object");
});
