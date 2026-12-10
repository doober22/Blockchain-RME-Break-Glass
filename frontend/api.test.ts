import assert from "node:assert/strict";
import { once } from "node:events";
import { test } from "node:test";
import { createFrontendServer } from "./server.ts";
import type { Workspace } from "../audit/types.ts";

test("workspace API validates role/account, pagination and search, and exposes only read queries", async (t) => {
  const calls: unknown[] = [];
  const server = createFrontendServer({ audit: { workspace(query) {
    calls.push(query);
    return { status: { stale: false }, records: { total: 0 } } as Workspace;
  } } });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve())));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const base = `http://127.0.0.1:${address.port}/api/workspace`;
  for (const query of ["role=admin", "role=patient", "role=patient&account=bad", "page=0", "limit=101", `q=${"x".repeat(161)}`]) {
    assert.equal((await fetch(`${base}?${query}`)).status, 400);
  }
  const response = await fetch(`${base}?role=patient&account=0x1111111111111111111111111111111111111111&page=2&limit=5&q=record`);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.deepEqual(calls, [{ role: "patient", account: "0x1111111111111111111111111111111111111111", page: 2, limit: 5, search: "record" }]);
  assert.equal((await fetch(base, { method: "POST" })).status, 405);
});
