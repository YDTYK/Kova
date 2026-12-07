# KOVA X Layer Smart Contract & TapeOut Integration Architecture

This directory contains KOVA's Solidity smart contracts, interfaces, compilation artifacts, and real-EVM lifecycle tests for **X Layer** and **TapeOut Protocol**.

## 1. Inspected TapeOut Ecosystem Findings

Based on direct inspection of the official `TapeOutProtocol` repositories (`TapeOutProtocol/TAPs`, `TapeOutProtocol/TapeKit`, `TapeOutProtocol/TapeTape`) and live RPC verification against X Layer Mainnet (`chainId: 196`):

| Ecosystem Tool / Spec | Role in TapeOut | Verified Details |
| --- | --- | --- |
| **TapeKit / DeWEB** | On-chain browser kernel & site store (`tape://`, `TAP-10`) | Resolves `<#ID>.<cpu>.<area>.tape` (area `2` = X Layer `196`) via `ProcessorFactory` → `ContainerOpener` (ERC-6551) → `SiteRegistry` with SHA-256 verification across independent RPCs. |
| **TAP-02 (`Circuits`)** | Deterministic on-chain boolean netlist VM | Evaluates combinational & sequential circuits (`0x00` NAND, `0x01` LATCH, `0x02` REF) via `circuitInfo(id)`, `netlist(id)`, `eval(id, bytes)` and `step(id, state, bytes)` using LSB-first bit packing. |
| **TapeSend (`TAP-10` / `TAP-12`)** | Cross-chain encrypted container messaging & sealed verdicts | Routes container-to-container payloads through `DeWebHub` (`0xe61A9C7213a6Aa616C246a2B569e555B417b25ee`, X Layer v3 impl `0xdCC57797089eBD9f26e686379A4323f353a3F9C6`) and supports `TAP-12` commitment/reveal/verdict tags. |
| **TapeCode** | AI-assisted text-to-app DeWEB builder | Generates frontend + backend logic and deploys directly onto on-chain TapeOut circuit containers. |
| **FabX** | Community circuit miner on X Layer | Uses TapeOut NAND/LATCH logic circuits minted on X Layer as on-chain Proof-of-Design execution units. |

### Verified Official X Layer Mainnet (`196`) TapeOut Addresses (`TAP-10` & `TapeKit`)
- **ProcessorFactory (UUPS Proxy):** `0x1f09DAeFA827f02CBb40967cc91b259763760761` (479 processors live on mainnet)
- **Circuit Implementation (TAP-02):** `0x977f217887E085D298Cb3819cDAD5A0ee35F29B2`
- **ContainerOpener (ERC-6551):** `0x536adD8F30f03b69f6fbF29d425A816A0dC50106`
- **SiteRegistry (DeWEB):** `0xd6EFb7adCc9c83dC4924Ad56f6a8E4e969b9ADB6`
- **DomainBinding:** `0x68809Fd2fb343aA57D0aeB7f33Defe477c9666f9`
- **DeWebHub Proxy (TapeSend):** `0xe61A9C7213a6Aa616C246a2B569e555B417b25ee`

### X Layer Testnet (`1952` / `0x7a0`) Status
- **RPC:** `https://testrpc.xlayer.tech/terigon` (verified live `eth_chainId = 0x7a0`)
- **Explorer:** `https://www.oklink.com/xlayer-test` / `https://www.okx.com/web3/explorer/xlayer-test`
- **Note:** Official TapeOut `ProcessorFactory` / `DeWebHub` proxies are deployed on mainnets (`56`, `8453`, `196`) and have no bytecode at those addresses on Testnet (`1952`). Therefore, KOVA ships **`TapeOutPolicyCircuit.sol`**, which implements the exact **TAP-02** `ITapeOutProcessor` specification (`circuitInfo`, `netlist`, `eval`, `step`, `0x00` NAND opcodes, LSB-first packing) for X Layer Testnet (`1952`) while staying ABI-compatible with any official TapeOut processor on X Layer Mainnet (`196`).

## 2. How TapeOut Interacts with KOVA X Layer Smart Contracts

1. **Agreement Registry (`KovaAgreementEscrow.registerAgreement`)**: Anchors the finalized agreement code, canonical keccak256 hash (`agreementHash`), client, provider, arbiter, milestone allocations, governance windows, and bound `ITapeOutProcessor` + `policyCircuitId`.
2. **Escrow Management (`fundEscrow` & `cancelAgreementAndRefund`)**: Holds client native OKB deposits up to `totalValue`, enforces remaining escrow bounds, and permits structured refunds.
3. **Milestone Delivery & Review (`submitDeliverable`, `requestRevision`, `approveDeliverable`)**: Provider submits deliverable `bytes32` SHA-256 verification hash + URI; Client reviews, requests revision, or records approval.
4. **TAP-02 Policy Evaluation (`verifyTapeOutPolicy` → `ITapeOutProcessor.eval`)**:
   - Before releasing any milestone payout, `KovaAgreementEscrow` packs 4 boolean policy conditions into a 1-byte LSB-first vector (`TAP-02 §5`):
     - Bit 0 (`signal 2`): `agreementActive` (`lifecycle == Active`)
     - Bit 1 (`signal 3`): `milestoneFunded` (`availableEscrow >= milestone.amount`)
     - Bit 2 (`signal 4`): `deliverableApproved` (`submitted && approved && verificationHash != 0`)
     - Bit 3 (`signal 5`): `disputeFree` (`!milestone.disputed && disputedCount == 0`)
   - It calls `ITapeOutProcessor(policyProcessor).eval(policyCircuitId, packedInputs)`.
   - Circuit `#1` on `TapeOutPolicyCircuit` evaluates 6 `0x00` NAND gates (`((b0 & b1) & (b2 & b3))`) and returns `0x01` only when all 4 gates are satisfied; otherwise `releaseMilestonePayment` reverts with `TapeOutPolicyRejected`.
5. **Dispute Management (`openDispute`, `resolveDispute`)**: Freezes contested milestone funds on-chain (`disputed = true`, `lifecycle = Disputed`), blocking release until the designated arbiter settles via `ReleaseToProvider`, `RefundToClient`, or `Split` (basis points).

## 3. Contract Compilation, Testing & Deployment

- **Compile contracts & generate typed frontend artifacts:** `npm run contracts:compile`
- **Run full EVM unit & lifecycle tests (`@ethereumjs/vm` + `solc` 0.8.39):** `npx --yes tsx --test contracts/kova-contracts.test.ts`
- **Deploy to X Layer Testnet (`1952`):**
  ```bash
  XLAYER_DEPLOYER_PRIVATE_KEY=0x... npm run deploy:xlayer-testnet
  ```
  Or deploy directly from a connected X Layer Testnet wallet inside KOVA **Settings**.
