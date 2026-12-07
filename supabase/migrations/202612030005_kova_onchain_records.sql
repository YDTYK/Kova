-- ============================================================================
-- KOVA X Layer & TapeOut On-Chain Transaction Ledger Migration (005)
-- Stores verified X Layer Testnet / Mainnet contract calls & TAP-02 receipts
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.onchain_records (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  agreement_id uuid REFERENCES public.agreements(id) ON DELETE CASCADE,
  milestone_id uuid REFERENCES public.milestones(id) ON DELETE CASCADE,
  recorded_by uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  chain_id integer NOT NULL DEFAULT 1952,
  contract_address text NOT NULL,
  tx_hash text NOT NULL UNIQUE,
  action_type text NOT NULL CHECK (
    action_type IN (
      'agreement_registered',
      'escrow_funded',
      'deliverable_submitted',
      'deliverable_approved',
      'milestone_released',
      'dispute_opened',
      'dispute_resolved'
    )
  ),
  amount_usd numeric(14, 2) NOT NULL DEFAULT 0,
  amount_okb text NOT NULL DEFAULT '0',
  tapeout_processor text,
  tapeout_circuit_id integer,
  tapeout_eval_output text,
  explorer_url text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_onchain_records_agreement_id
  ON public.onchain_records (agreement_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_onchain_records_tx_hash
  ON public.onchain_records (tx_hash);

ALTER TABLE public.onchain_records ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "onchain_records_select_participant" ON public.onchain_records;
CREATE POLICY "onchain_records_select_participant"
  ON public.onchain_records
  FOR SELECT
  TO authenticated
  USING (
    recorded_by = auth.uid()
    OR EXISTS (
      SELECT 1
      FROM public.agreements a
      WHERE a.id = agreement_id
        AND (a.client_id = auth.uid() OR a.provider_id = auth.uid())
    )
  );

DROP POLICY IF EXISTS "onchain_records_insert_participant" ON public.onchain_records;
CREATE POLICY "onchain_records_insert_participant"
  ON public.onchain_records
  FOR INSERT
  TO authenticated
  WITH CHECK (
    recorded_by = auth.uid()
    AND (
      agreement_id IS NULL
      OR EXISTS (
        SELECT 1
        FROM public.agreements a
        WHERE a.id = agreement_id
          AND (a.client_id = auth.uid() OR a.provider_id = auth.uid())
      )
    )
  );

GRANT SELECT, INSERT ON public.onchain_records TO authenticated;
