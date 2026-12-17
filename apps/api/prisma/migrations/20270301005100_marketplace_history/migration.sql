-- Branch-local imports are looked up separately from the platform creation time.
CREATE INDEX pos_external_bridge_day ON pos_external_orders
  (account_id, branch_id, platform, (raw->>'remoteBranch'), created_at)
  WHERE raw->>'source' = 'bridge-v1';
