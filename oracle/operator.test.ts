import assert from "node:assert/strict";
import { test } from "node:test";
import { createServer } from "node:http";
import { once } from "node:events";
import { createOperatorRoutes } from "./operator.ts";

const address = (n: number) => `0x${n.toString(16).padStart(40, "0")}` as const;
const hash = (n: number) => `0x${n.toString(16).padStart(64, "0")}` as const;

test("operator login is isolated, assessment forms are single-use, and handoff is only visible to the session", async (t) => {
  const selection = { patient: address(1), clinician: address(2), recordId: hash(3), facilityId: hash(4) };
  let route: ReturnType<typeof createOperatorRoutes>;
  const server = createServer(async (req, res) => { if (!await route(req, res, new URL(req.url!, "http://127.0.0.1"))) { res.writeHead(404).end(); } });
  server.listen(0, "127.0.0.1"); await once(server, "listening");
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  let issued = 0;
  route = createOperatorRoutes({ password: "a-test-operator-password", origin: base, selection,
    async issue(outcome, chosen) {
      assert.equal(outcome, "approve"); assert.deepEqual(chosen, selection); issued++;
      return { patient: chosen.patient, clinician: chosen.clinician, recordId: chosen.recordId,
        encounterId: hash(5), evidenceCommitment: hash(6), observedAt: new Date().toISOString(), validUntil: new Date(Date.now() + 60_000).toISOString() };
    } });
  const post = (path: string, body: Record<string, string>, cookie?: string, origin = base) => fetch(base + path, {
    method: "POST", body: new URLSearchParams(body), headers: { Origin: origin, ...(cookie ? { Cookie: cookie } : {}) }, redirect: "manual",
  });
  assert.equal((await post("/operator/assessment", { outcome: "approve" })).status, 401);
  assert.equal((await post("/operator/login", { password: "bad" })).status, 401);
  const login = await post("/operator/login", { password: "a-test-operator-password" });
  assert.equal(login.status, 303);
  const cookie = login.headers.get("set-cookie")!;
  assert.match(cookie, /HttpOnly/); assert.match(cookie, /SameSite=Strict/);
  const token = cookie.split(";")[0]!;
  const page = await (await fetch(base + "/operator", { headers: { Cookie: token } })).text();
  const nonce = /name="nonce" value="([a-f0-9]+)"/.exec(page)![1]!;
  const values = { nonce, patient: selection.patient, clinician: selection.clinician, recordId: selection.recordId, outcome: "approve" };
  assert.equal((await post("/operator/assessment", values, token, "http://127.0.0.1:9999")).status, 403);
  assert.equal((await post("/operator/assessment", values, token)).status, 303);
  assert.equal((await post("/operator/assessment", values, token)).status, 503);
  assert.equal(issued, 1);
  assert.match(await (await fetch(base + "/operator", { headers: { Cookie: token } })).text(), /Handoff untuk tenaga medis/);
  assert.doesNotMatch(await (await fetch(base + "/operator")).text(), /Handoff untuk tenaga medis/);
  assert.equal((await post("/operator/logout", {}, token)).status, 303);
  assert.equal((await post("/operator/assessment", values, token)).status, 401);
});
