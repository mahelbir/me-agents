import {describe, test} from "node:test";
import assert from "node:assert/strict";
import {existsSync} from "node:fs";
import {createRequire} from "node:module";
import path from "node:path";
import {fileURLToPath, pathToFileURL} from "node:url";

type PackageModule = Record<string, unknown>;

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const dist = (file: string): string => path.join(root, "dist", file);
const isBuilt = existsSync(dist("index.mjs")) && existsSync(dist("index.cjs"));
const skip = isBuilt ? false : "build output missing, run `pnpm run build` first";

async function loadFormats(): Promise<{esm: PackageModule; cjs: PackageModule}> {
    const esm: PackageModule = await import(pathToFileURL(dist("index.mjs")).href);
    const cjs: PackageModule = createRequire(import.meta.url)(dist("index.cjs"));
    return {esm, cjs};
}

function exportNames(module: PackageModule): string[] {
    return Object.keys(module).filter((name) => name !== "default").sort();
}

describe("build output", () => {
    test("ESM and CJS each ship a declaration file", {skip}, () => {
        for (const file of ["index.d.mts", "index.d.cts"]) {
            assert.ok(existsSync(dist(file)), `${file} missing from dist/`);
        }
    });

    test("ESM and CJS expose the same named exports", {skip}, async () => {
        const {esm, cjs} = await loadFormats();
        assert.deepEqual(exportNames(cjs), exportNames(esm));
    });

    test("ESM and CJS exports share the same types", {skip}, async () => {
        const {esm, cjs} = await loadFormats();
        for (const name of exportNames(esm)) {
            assert.equal(typeof cjs[name], typeof esm[name], `type mismatch for export "${name}"`);
        }
    });
});
