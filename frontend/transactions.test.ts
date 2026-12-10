import assert from "node:assert/strict";
import { test } from "node:test";
import { parseAbi, type Hash, type TransactionReceipt } from "viem";
import { createTransactionController, type TransactionState } from "./transactions.ts";

const account = "0x1111111111111111111111111111111111111111" as const;
const registry = "0x2222222222222222222222222222222222222222" as const;
const controller = "0x3333333333333333333333333333333333333333" as const;
const hash = `0x${"11".repeat(32)}` as Hash;
const input = { contract: "ParticipantRegistry" as const, abi: parseAbi(["function setFacilityActive(bytes32 facilityId,bool active)"]),
  functionName: "setFacilityActive", args: [`0x${"22".repeat(32)}`, true] };

function setup(waitForReceipt: () => Promise<Pick<TransactionReceipt, "status" | "blockNumber">>, reject = false) {
  const states: TransactionState[] = [];
  let sends = 0;
  const transactions = createTransactionController({
    guard: { async guardBeforeAction() { return { account }; },
      getState() { return { contracts: { ParticipantRegistry: registry, MedicalAccessController: controller } }; } },
    provider: { async request({ method, params }) {
      if (method === "eth_chainId") return "0x539";
      assert.equal(method, "eth_sendTransaction");
      const [transaction] = params as [{ from: string; to: string }];
      assert.equal(transaction.from, account);
      assert.equal(transaction.to.toLowerCase(), registry);
      sends += 1;
      if (reject) throw { code: 4001, message: "User rejected the request" };
      return hash;
    } },
    waitForReceipt, onChange(state) { states.push(state); },
  });
  return { transactions, states, sends: () => sends };
}

test("wallet transaction bridge reports signature, submission, and confirmed or reverted receipts", async () => {
  for (const result of ["success", "reverted"] as const) {
    const f = setup(async () => ({ status: result, blockNumber: 42n }));
    const state = await f.transactions.send(input);
    assert.deepEqual(f.states.map((value) => value.status), ["awaiting_signature", "submitted", result === "success" ? "confirmed" : "reverted"]);
    assert.equal(state.hash, hash);
    assert.equal(state.blockNumber, "42");
  }
});

test("wallet rejection is distinct from on-chain revert", async () => {
  const f = setup(async () => { throw new Error("must not wait for a rejected signature"); }, true);
  assert.equal((await f.transactions.send(input)).status, "rejected");
  assert.equal(f.transactions.getState().hash, undefined);
});

test("receipt timeout retains submitted status and refresh never resends the transaction", async () => {
  let timeout = true;
  const f = setup(async () => {
    if (timeout) throw new Error("Timeout waiting for receipt");
    return { status: "success", blockNumber: 43n };
  });
  assert.equal((await f.transactions.send(input)).status, "submitted");
  await assert.rejects(f.transactions.send(input), /sebelumnya/);
  timeout = false;
  assert.equal((await f.transactions.refresh()).status, "confirmed");
  assert.equal(f.sends(), 1);
});
