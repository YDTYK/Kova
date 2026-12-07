import test from 'node:test';
import assert from 'node:assert/strict';
import { Mainnet, Hardfork, createCustomCommon } from '@ethereumjs/common';
import { createVM, runTx } from '@ethereumjs/vm';
import { createLegacyTx } from '@ethereumjs/tx';
import {
  createAccount,
  createAddressFromPrivateKey,
  createAddressFromString,
  bytesToHex as utilBytesToHex,
  hexToBytes as utilHexToBytes,
} from '@ethereumjs/util';
import {
  decodeErrorResult,
  decodeFunctionResult,
  encodeDeployData,
  encodeFunctionData,
  keccak256,
  parseEther,
  stringToHex,
  type Abi,
  type Address,
  type Hex,
} from 'viem';
import {
  KOVA_AGREEMENT_ESCROW_ARTIFACT,
  TAPE_OUT_POLICY_CIRCUIT_ARTIFACT,
} from '../src/contracts/kovaArtifacts';

interface TestActor {
  name: string;
  pk: Uint8Array;
  address: Address;
}

async function createXLayerTestEnv() {
  const common = createCustomCommon(
    { chainId: 1952 },
    Mainnet,
    { hardfork: Hardfork.Paris }
  );
  const vm = await createVM({ common });

  const makeActor = async (name: string, fillByte: number): Promise<TestActor> => {
    const pk = new Uint8Array(32).fill(fillByte);
    const evmAddr = createAddressFromPrivateKey(pk);
    await vm.stateManager.putAccount(
      evmAddr,
      createAccount({ balance: parseEther('1000') })
    );
    return {
      name,
      pk,
      address: evmAddr.toString() as Address,
    };
  };

  const client = await makeActor('client', 1);
  const provider = await makeActor('provider', 2);
  const arbiter = await makeActor('arbiter', 3);
  const outsider = await makeActor('outsider', 4);

  const nonces = new Map<string, bigint>();
  const nextNonce = (addr: Address) => {
    const n = nonces.get(addr) ?? 0n;
    nonces.set(addr, n + 1n);
    return n;
  };

  async function deploy(
    actor: TestActor,
    abi: Abi,
    bytecode: Hex,
    args: unknown[] = []
  ): Promise<Address> {
    const data = encodeDeployData({ abi, bytecode, args });
    const tx = createLegacyTx(
      {
        nonce: nextNonce(actor.address),
        gasLimit: 6_000_000n,
        gasPrice: 1_000_000_000n,
        data: utilHexToBytes(data),
      },
      { common }
    ).sign(actor.pk);

    const res = await runTx(vm, { tx, skipBalance: false });
    if (res.execResult.exceptionError) {
      throw new Error(`Deploy reverted: ${res.execResult.exceptionError.error}`);
    }
    assert.ok(res.createdAddress, 'Expected deployed contract address');
    return res.createdAddress.toString() as Address;
  }

  async function write(
    actor: TestActor,
    to: Address,
    abi: Abi,
    functionName: string,
    args: unknown[] = [],
    value = 0n
  ) {
    const data = encodeFunctionData({ abi, functionName, args });
    const tx = createLegacyTx(
      {
        nonce: nextNonce(actor.address),
        to: createAddressFromString(to),
        gasLimit: 3_000_000n,
        gasPrice: 1_000_000_000n,
        value,
        data: utilHexToBytes(data),
      },
      { common }
    ).sign(actor.pk);

    const res = await runTx(vm, { tx, skipBalance: false });
    if (res.execResult.exceptionError) {
      const rawReturn = utilBytesToHex(res.execResult.returnValue) as Hex;
      let reason: string = res.execResult.exceptionError.error;
      if (rawReturn && rawReturn !== '0x') {
        try {
          const decoded = decodeErrorResult({ abi, data: rawReturn });
          reason = `${decoded.errorName}(${decoded.args?.join(', ') ?? ''})`;
        } catch {
          // keep raw exception
        }
      }
      throw new Error(reason);
    }
    return res;
  }

  async function read<T = unknown>(
    to: Address,
    abi: Abi,
    functionName: string,
    args: unknown[] = [],
    caller?: Address
  ): Promise<T> {
    const data = encodeFunctionData({ abi, functionName, args });
    const res = await vm.evm.runCall({
      to: createAddressFromString(to),
      caller: caller ? createAddressFromString(caller) : undefined,
      gasLimit: 1_000_000n,
      data: utilHexToBytes(data),
    });
    if (res.execResult.exceptionError) {
      const rawReturn = utilBytesToHex(res.execResult.returnValue) as Hex;
      let reason: string = res.execResult.exceptionError.error;
      if (rawReturn && rawReturn !== '0x') {
        try {
          const decoded = decodeErrorResult({ abi, data: rawReturn });
          reason = `${decoded.errorName}(${decoded.args?.join(', ') ?? ''})`;
        } catch {
          // ignore
        }
      }
      throw new Error(reason);
    }
    const rawHex = utilBytesToHex(res.execResult.returnValue) as Hex;
    return decodeFunctionResult({ abi, functionName, data: rawHex }) as T;
  }

  async function getBalance(addr: Address): Promise<bigint> {
    const acct = await vm.stateManager.getAccount(createAddressFromString(addr));
    return acct?.balance ?? 0n;
  }

  const policyAddress = await deploy(
    client,
    TAPE_OUT_POLICY_CIRCUIT_ARTIFACT.abi as unknown as Abi,
    TAPE_OUT_POLICY_CIRCUIT_ARTIFACT.bytecode
  );

  const escrowAddress = await deploy(
    client,
    KOVA_AGREEMENT_ESCROW_ARTIFACT.abi as unknown as Abi,
    KOVA_AGREEMENT_ESCROW_ARTIFACT.bytecode,
    [policyAddress, 1n]
  );

  return {
    client,
    provider,
    arbiter,
    outsider,
    policyAddress,
    escrowAddress,
    write,
    read,
    getBalance,
  };
}

test('TapeOutPolicyCircuit implements TAP-02 circuitInfo, netlist, and 16-row NAND truth table', async () => {
  const env = await createXLayerTestEnv();
  const abi = TAPE_OUT_POLICY_CIRCUIT_ARTIFACT.abi as unknown as Abi;

  const info = await env.read<[number, number, number, number]>(
    env.policyAddress,
    abi,
    'circuitInfo',
    [1n]
  );
  assert.deepEqual(info, [4, 1, 0, 6]);

  const netlistHex = await env.read<Hex>(env.policyAddress, abi, 'netlist', [1n]);
  // 6 NAND records * 7 bytes = 42 bytes -> 84 hex chars + 0x
  assert.equal(netlistHex.length, 2 + 42 * 2);

  // Truth table across all 16 combinations of 4 LSB-first policy bits:
  // only 0x0f (all 4 gates true) evaluates to 0x01
  for (let mask = 0; mask < 16; mask += 1) {
    const inputHex = `0x${mask.toString(16).padStart(2, '0')}` as Hex;
    const outputHex = await env.read<Hex>(env.policyAddress, abi, 'eval', [1n, inputHex]);
    assert.equal(outputHex, mask === 0x0f ? '0x01' : '0x00', `mask 0x${mask.toString(16)}`);
  }

  // Test TAP-02 LATCH circuit behavior (has latch: use step)
  // LATCH referencing constant 1 (0x01 0x00 0x00 0x01) -> 4 bytes, nIn=0, nOut=1
  await env.write(env.client, env.policyAddress, abi, 'registerPolicyCircuit', [
    '0x01000001',
    0,
    1,
  ]);
  await assert.rejects(
    () => env.read(env.policyAddress, abi, 'eval', [2n, '0x']),
    /has latch: use step/
  );
  const [newState, stepOut] = await env.read<[Hex, Hex]>(
    env.policyAddress,
    abi,
    'step',
    [2n, '0x00', '0x']
  );
  assert.equal(stepOut, '0x00'); // previous state was 0
  assert.equal(newState, '0x01'); // latched constant 1 for next beat
});

test('KovaAgreementEscrow executes full 6-step milestone flow with TAP-02 policy enforcement', async () => {
  const env = await createXLayerTestEnv();
  const abi = KOVA_AGREEMENT_ESCROW_ARTIFACT.abi as unknown as Abi;

  const agreementId = keccak256(stringToHex('KOVA-AGR-TEST-1'));
  const agreementHash = keccak256(stringToHex('canonical-agreement-terms-v1'));
  const m1Amount = parseEther('0.5');
  const m2Amount = parseEther('1.0');
  const totalEscrow = m1Amount + m2Amount;
  const due1 = BigInt(Math.floor(Date.now() / 1000) + 86400 * 7);
  const due2 = BigInt(Math.floor(Date.now() / 1000) + 86400 * 14);

  // Step 1: Confirm finalized agreement in Agreement Registry
  await env.write(env.client, env.escrowAddress, abi, 'registerAgreement', [
    agreementId,
    agreementHash,
    env.provider.address,
    env.arbiter.address,
    [m1Amount, m2Amount],
    [due1, due2],
    5,
    7,
    env.policyAddress,
    1n,
  ]);

  // Step 2: Fund Escrow
  await env.write(env.client, env.escrowAddress, abi, 'fundEscrow', [agreementId], totalEscrow);

  // Verify release blocked prior to deliverable submission & approval (bit 2 = 0)
  const [preAuth, preInputs, preOut] = await env.read<[boolean, Hex, Hex]>(
    env.escrowAddress,
    abi,
    'verifyTapeOutPolicy',
    [agreementId, 0n]
  );
  assert.equal(preAuth, false);
  assert.equal(preInputs, '0x0b'); // bits 0,1,3 set; bit 2 clear
  assert.equal(preOut, '0x00');

  await assert.rejects(
    () => env.write(env.client, env.escrowAddress, abi, 'releaseMilestonePayment', [agreementId, 0n]),
    /TapeOutPolicyRejected/
  );

  // Step 3: Provider submits milestone 0 deliverable
  const proofHash = keccak256(stringToHex('deliverable-archive-v1'));
  await env.write(env.provider, env.escrowAddress, abi, 'submitDeliverable', [
    agreementId,
    0n,
    proofHash,
    'storage://deliverables/m1-v1.zip',
  ]);

  // Client requests revision once, then provider re-submits
  await env.write(env.client, env.escrowAddress, abi, 'requestRevision', [
    agreementId,
    0n,
    'Include final regression checksum log',
  ]);
  await env.write(env.provider, env.escrowAddress, abi, 'submitDeliverable', [
    agreementId,
    0n,
    proofHash,
    'storage://deliverables/m1-v2.zip',
  ]);

  // Step 4: Client reviews and approves deliverable
  await env.write(env.client, env.escrowAddress, abi, 'approveDeliverable', [agreementId, 0n]);

  // Step 5: Verify TapeOut TAP-02 policy circuit returns authorized (0x01)
  const [authorized, packedInputs, circuitOutputs] = await env.read<[boolean, Hex, Hex]>(
    env.escrowAddress,
    abi,
    'verifyTapeOutPolicy',
    [agreementId, 0n]
  );
  assert.equal(authorized, true);
  assert.equal(packedInputs, '0x0f');
  assert.equal(circuitOutputs, '0x01');

  // Step 6: Release Milestone 0 payout & verify provider balance delta
  const providerBalanceBefore = await env.getBalance(env.provider.address);
  const relRes = await env.write(
    env.client,
    env.escrowAddress,
    abi,
    'releaseMilestonePayment',
    [agreementId, 0n]
  );
  const providerBalanceAfter = await env.getBalance(env.provider.address);
  assert.equal(providerBalanceAfter - providerBalanceBefore, m1Amount);
  assert.ok(relRes.execResult.logs && relRes.execResult.logs.length >= 2);

  // Complete Milestone 1 via approveAndReleaseMilestone -> lifecycle becomes Completed (3)
  await env.write(env.provider, env.escrowAddress, abi, 'submitDeliverable', [
    agreementId,
    1n,
    keccak256(stringToHex('deliverable-m2-final')),
    'repo://kova/m2#release',
  ]);
  await env.write(env.client, env.escrowAddress, abi, 'approveAndReleaseMilestone', [
    agreementId,
    1n,
  ]);

  const finalAgr = await env.read<{
    escrowFunded: bigint;
    escrowReleased: bigint;
    lifecycle: number;
  }>(env.escrowAddress, abi, 'getAgreement', [agreementId]);
  assert.equal(finalAgr.escrowFunded, totalEscrow);
  assert.equal(finalAgr.escrowReleased, totalEscrow);
  assert.equal(finalAgr.lifecycle, 3); // AgreementLifecycle.Completed
});

test('KovaAgreementEscrow freezes disputed milestone and executes arbiter split settlement', async () => {
  const env = await createXLayerTestEnv();
  const abi = KOVA_AGREEMENT_ESCROW_ARTIFACT.abi as unknown as Abi;

  const agreementId = keccak256(stringToHex('KOVA-AGR-DISPUTE-1'));
  const agreementHash = keccak256(stringToHex('dispute-terms-v1'));
  const mAmount = parseEther('2.0');
  const due = BigInt(Math.floor(Date.now() / 1000) + 86400 * 10);

  await env.write(env.client, env.escrowAddress, abi, 'registerAgreement', [
    agreementId,
    agreementHash,
    env.provider.address,
    env.arbiter.address,
    [mAmount],
    [due],
    5,
    7,
    env.policyAddress,
    1n,
  ]);
  await env.write(env.client, env.escrowAddress, abi, 'fundEscrow', [agreementId], mAmount);
  await env.write(env.provider, env.escrowAddress, abi, 'submitDeliverable', [
    agreementId,
    0n,
    keccak256(stringToHex('partial-delivery')),
    'spec://partial-build',
  ]);
  await env.write(env.client, env.escrowAddress, abi, 'approveDeliverable', [agreementId, 0n]);

  // Open dispute -> TapeOut policy must reject release while disputed
  await env.write(env.client, env.escrowAddress, abi, 'openDispute', [
    agreementId,
    0n,
    'deliverable_mismatch',
    'spec://evidence-log',
  ]);

  const [authDuringDispute, packedDuringDispute] = await env.read<[boolean, Hex, Hex]>(
    env.escrowAddress,
    abi,
    'verifyTapeOutPolicy',
    [agreementId, 0n]
  );
  assert.equal(authDuringDispute, false);
  // bit 0 = false (lifecycle Disputed), bit 1 = true (funded), bit 2 = true (approved), bit 3 = false (disputed) -> 0b0110 = 0x06
  assert.equal(packedDuringDispute, '0x06');

  await assert.rejects(
    () => env.write(env.provider, env.escrowAddress, abi, 'releaseMilestonePayment', [agreementId, 0n]),
    /TapeOutPolicyRejected/
  );

  // Outsider cannot resolve dispute
  await assert.rejects(
    () => env.write(env.outsider, env.escrowAddress, abi, 'resolveDispute', [agreementId, 0n, 2, 6000n]),
    /only arbiter/
  );

  // Arbiter resolves 60% provider / 40% client split
  const clientBefore = await env.getBalance(env.client.address);
  const providerBefore = await env.getBalance(env.provider.address);

  await env.write(env.arbiter, env.escrowAddress, abi, 'resolveDispute', [
    agreementId,
    0n,
    2, // DisputeOutcome.Split
    6000n, // 60%
  ]);

  const clientAfter = await env.getBalance(env.client.address);
  const providerAfter = await env.getBalance(env.provider.address);

  assert.equal(providerAfter - providerBefore, parseEther('1.2'));
  assert.equal(clientAfter - clientBefore, parseEther('0.8'));
  assert.equal(await env.getBalance(env.escrowAddress), 0n);
});

test('KovaAgreementEscrow enforces role permissions, cancellation refunds, and release/refund dispute outcomes', async () => {
  const env = await createXLayerTestEnv();
  const abi = KOVA_AGREEMENT_ESCROW_ARTIFACT.abi as unknown as Abi;

  const agreementId = keccak256(stringToHex('KOVA-AGR-AUTH-REFUND-1'));
  const agreementHash = keccak256(stringToHex('auth-refund-terms-v1'));
  const m1 = parseEther('0.4');
  const m2 = parseEther('0.6');
  const total = m1 + m2;
  const due = BigInt(Math.floor(Date.now() / 1000) + 86400 * 14);

  await env.write(env.client, env.escrowAddress, abi, 'registerAgreement', [
    agreementId,
    agreementHash,
    env.provider.address,
    env.arbiter.address,
    [m1, m2],
    [due, due],
    5,
    7,
    env.policyAddress,
    1n,
  ]);
  await env.write(env.client, env.escrowAddress, abi, 'fundEscrow', [agreementId], total);
  assert.equal(await env.getBalance(env.escrowAddress), total);

  // Unauthorized deliverable submission by client
  await assert.rejects(
    () =>
      env.write(env.client, env.escrowAddress, abi, 'submitDeliverable', [
        agreementId,
        0n,
        keccak256(stringToHex('spoof')),
        'spec://spoof',
      ]),
    /only provider/
  );

  // Valid submission by provider
  await env.write(env.provider, env.escrowAddress, abi, 'submitDeliverable', [
    agreementId,
    0n,
    keccak256(stringToHex('m1-proof')),
    'spec://m1-proof',
  ]);

  // Unauthorized approval by provider or outsider
  await assert.rejects(
    () => env.write(env.provider, env.escrowAddress, abi, 'approveDeliverable', [agreementId, 0n]),
    /only client/
  );
  await assert.rejects(
    () => env.write(env.outsider, env.escrowAddress, abi, 'approveDeliverable', [agreementId, 0n]),
    /only client/
  );

  // Approve M0 and test unauthorized release by outsider
  await env.write(env.client, env.escrowAddress, abi, 'approveDeliverable', [agreementId, 0n]);
  await assert.rejects(
    () => env.write(env.outsider, env.escrowAddress, abi, 'releaseMilestonePayment', [agreementId, 0n]),
    /only agreement party/
  );

  // Client cannot self-cancel active agreement without provider/arbiter
  await assert.rejects(
    () => env.write(env.client, env.escrowAddress, abi, 'cancelAgreementAndRefund', [agreementId]),
    /only provider or arbiter/
  );

  // Release M0 -> contract holds exact M1 remaining balance (0.6 OKB)
  await env.write(env.provider, env.escrowAddress, abi, 'releaseMilestonePayment', [agreementId, 0n]);
  assert.equal(await env.getBalance(env.escrowAddress), m2);

  // Provider cancels remaining work -> exact 0.6 OKB refunded to client, vault balance reaches 0
  const clientBeforeRefund = await env.getBalance(env.client.address);
  await env.write(env.provider, env.escrowAddress, abi, 'cancelAgreementAndRefund', [agreementId]);
  const clientAfterRefund = await env.getBalance(env.client.address);
  assert.equal(clientAfterRefund - clientBeforeRefund, m2);
  assert.equal(await env.getBalance(env.escrowAddress), 0n);

  const refundedAgr = await env.read<{ lifecycle: number; escrowReleased: bigint }>(
    env.escrowAddress,
    abi,
    'getAgreement',
    [agreementId]
  );
  assert.equal(refundedAgr.lifecycle, 4); // AgreementLifecycle.Refunded
  assert.equal(refundedAgr.escrowReleased, total);

  // Second agreement: test ReleaseToProvider (0) and RefundToClient (1) dispute outcomes
  const agr2 = keccak256(stringToHex('KOVA-AGR-DISPUTE-OUTCOMES'));
  await env.write(env.client, env.escrowAddress, abi, 'registerAgreement', [
    agr2,
    agreementHash,
    env.provider.address,
    env.arbiter.address,
    [m1, m2],
    [due, due],
    5,
    7,
    env.policyAddress,
    1n,
  ]);
  await env.write(env.client, env.escrowAddress, abi, 'fundEscrow', [agr2], total);

  await env.write(env.client, env.escrowAddress, abi, 'openDispute', [
    agr2,
    0n,
    'scope_disagreement',
    'spec://case-1',
  ]);
  const provBeforeRel = await env.getBalance(env.provider.address);
  await env.write(env.arbiter, env.escrowAddress, abi, 'resolveDispute', [agr2, 0n, 0, 0n]); // ReleaseToProvider
  assert.equal((await env.getBalance(env.provider.address)) - provBeforeRel, m1);

  await env.write(env.provider, env.escrowAddress, abi, 'openDispute', [
    agr2,
    1n,
    'approval_stall',
    'spec://case-2',
  ]);
  const clientBeforeDspRefund = await env.getBalance(env.client.address);
  await env.write(env.arbiter, env.escrowAddress, abi, 'resolveDispute', [agr2, 1n, 1, 0n]); // RefundToClient
  assert.equal((await env.getBalance(env.client.address)) - clientBeforeDspRefund, m2);
  assert.equal(await env.getBalance(env.escrowAddress), 0n);
});
