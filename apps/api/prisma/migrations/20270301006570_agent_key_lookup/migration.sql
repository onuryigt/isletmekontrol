CREATE INDEX audit_agent_setup_key ON audit_logs(account_id, entity_id)
WHERE action = 'sales.api_key_created' AND meta->>'via' = 'agent_setup';
