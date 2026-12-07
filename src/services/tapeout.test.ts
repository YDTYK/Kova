import test from 'node:test';
import assert from 'node:assert/strict';
import {
  decodeTap02Netlist,
  evaluateTap02Netlist,
  KOVA_TAP02_POLICY_NETLIST_HEX,
  packPolicyBitsLSB,
} from './tapeout';

test('TAP-02 policy netlist decodes into 6 NAND gates matching TapeOutPolicyCircuit.sol', () => {
  const gates = decodeTap02Netlist(KOVA_TAP02_POLICY_NETLIST_HEX, 4, 1);
  assert.equal(gates.length, 6);
  assert.deepEqual(gates[0], { opcode: 'NAND', a: 2, b: 3 });
  assert.deepEqual(gates[5], { opcode: 'NAND', a: 10, b: 10 });
});

test('evaluateTap02Netlist matches 4-input AND truth table using LSB-first packing', () => {
  for (let mask = 0; mask < 16; mask += 1) {
    const packed = `0x${mask.toString(16).padStart(2, '0')}` as `0x${string}`;
    const result = evaluateTap02Netlist(KOVA_TAP02_POLICY_NETLIST_HEX, 4, 1, packed);
    assert.equal(result, mask === 0x0f ? '0x01' : '0x00');
  }

  const allPass = packPolicyBitsLSB({
    agreementActive: true,
    escrowFunded: true,
    deliverableApproved: true,
    disputeFree: true,
  });
  assert.equal(allPass, '0x0f');
  assert.equal(evaluateTap02Netlist(KOVA_TAP02_POLICY_NETLIST_HEX, 4, 1, allPass), '0x01');

  const disputed = packPolicyBitsLSB({
    agreementActive: true,
    escrowFunded: true,
    deliverableApproved: true,
    disputeFree: false,
  });
  assert.equal(disputed, '0x07');
  assert.equal(evaluateTap02Netlist(KOVA_TAP02_POLICY_NETLIST_HEX, 4, 1, disputed), '0x00');
});
