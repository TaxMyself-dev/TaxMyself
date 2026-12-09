-- OPTIONAL BACKFILL TEMPLATE. Do not execute until environment and cutover are reviewed.
-- Set @cost_environment and @cost_cutover (UTC DATETIME) explicitly in the session.
-- Run ONLY against the source database's matching environment.
-- Live collection must have no rows before cutover. Summarized agent rows never overlap live rows.
INSERT IGNORE INTO ai_cost_events
 (id,owner_id,actor_id,feature,service,operation,provider,model,parent_id,environment,status,units_json,created_at)
SELECT CONCAT('history-chat:',u.id),a.data_owner_firebase_id,a.firebase_id,'chat','language_model',u.kind,'openai',u.model,u.conversation_id,@cost_environment,'completed',
 JSON_OBJECT('input',u.input_tokens-u.cached_input_tokens,'cache_read',u.cached_input_tokens,'output',u.output_tokens),u.created_at
FROM agent_usage u JOIN agent_users a ON a.id=u.user_id
WHERE @cost_environment IN ('production','development','test') AND @cost_cutover IS NOT NULL AND u.created_at<@cost_cutover
 AND u.input_tokens>=u.cached_input_tokens
 AND NOT EXISTS(SELECT 1 FROM ai_cost_events e WHERE e.environment=@cost_environment AND e.created_at<@cost_cutover AND e.id NOT LIKE 'history-%');

INSERT IGNORE INTO ai_cost_events
 (id,owner_id,actor_id,business,feature,service,operation,provider,model,parent_id,environment,status,units_json,created_at)
SELECT CONCAT('history-document:',j.id),j.owner,j.actor,j.business,
 CASE j.purpose WHEN 'GMAIL' THEN 'email_intake' WHEN 'FORM_FILL' THEN 'form_fill' WHEN 'TRANSACTION_LINK' THEN 'transaction_link' ELSE 'documents' END,
 'document_analysis',LOWER(j.purpose),j.provider,j.model,j.id,@cost_environment,'completed',
 JSON_OBJECT('input',JSON_EXTRACT(j.usage_json,'$.input'),'output',JSON_EXTRACT(j.usage_json,'$.output'),
 'cache_read',COALESCE(JSON_EXTRACT(j.usage_json,'$.cacheRead'),0),'cache_write',COALESCE(JSON_EXTRACT(j.usage_json,'$.cacheWrite'),0)),j.created_at
FROM document_processing_jobs j WHERE @cost_environment IN ('production','development','test') AND @cost_cutover IS NOT NULL AND j.created_at<@cost_cutover
 AND j.usage_json IS NOT NULL AND JSON_TYPE(j.usage_json)='OBJECT'
 AND JSON_TYPE(JSON_EXTRACT(j.usage_json,'$.input'))='INTEGER' AND JSON_TYPE(JSON_EXTRACT(j.usage_json,'$.output'))='INTEGER'
 AND CAST(JSON_UNQUOTE(JSON_EXTRACT(j.usage_json,'$.input')) AS DECIMAL(24,0))>=0 AND CAST(JSON_UNQUOTE(JSON_EXTRACT(j.usage_json,'$.output')) AS DECIMAL(24,0))>=0
 AND NOT EXISTS(SELECT 1 FROM ai_cost_events e WHERE e.environment=@cost_environment AND e.created_at<@cost_cutover AND e.id NOT LIKE 'history-%')
 AND NOT EXISTS(SELECT 1 FROM ai_cost_events e WHERE e.parent_id=j.id AND e.id NOT LIKE 'history-%');
-- Legacy chat ownership stays NULL when its source is quarantined. Do not infer an owner.
-- Document rows represent retained job usage, not a complete ledger of historical retries.
-- Review affected counts and then use the bounded reprice API; missing prices/FX remain explicit.
