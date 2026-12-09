-- Verified 2026-11-29. Standard global API rates in USD PER TOKEN.
-- Apply after ai_costs.sql. Does not activate tracking or modify any existing price version.
-- No historical prices inferred. Soniox uses provider-reported cost, never an hourly approximation.
INSERT IGNORE INTO ai_cost_prices(provider,model,unit,valid_from,usd_per_unit,source) VALUES
('openai','gpt-6-luna','input','2026-11-29','1E-7','https://developers.openai.com/api/docs/models/gpt-6-luna'),
('openai','gpt-6-luna','output','2026-11-29','5E-7','https://developers.openai.com/api/docs/models/gpt-6-luna'),
('openai','gpt-6-luna','cache_read','2026-11-29','1E-8','https://developers.openai.com/api/docs/models/gpt-6-luna'),
('openai','gpt-6-luna','cache_write_30m','2026-11-29','1.25E-7','https://developers.openai.com/api/docs/models/gpt-6-luna'),
('openai','gpt-6-luna','cache_write_12h','2026-11-29','2.5E-7','https://developers.openai.com/api/docs/models/gpt-6-luna'),
('openai','gpt-6-luna','input_long','2026-11-29','2E-7','https://developers.openai.com/api/docs/models/gpt-6-luna'),
('openai','gpt-6-luna','output_long','2026-11-29','7.5E-7','https://developers.openai.com/api/docs/models/gpt-6-luna'),
('openai','gpt-6-luna','cache_read_long','2026-11-29','2E-8','https://developers.openai.com/api/docs/models/gpt-6-luna'),
('openai','gpt-6-luna','cache_write_30m_long','2026-11-29','2.5E-7','https://developers.openai.com/api/docs/models/gpt-6-luna'),
('openai','gpt-6-luna','cache_write_12h_long','2026-11-29','5E-7','https://developers.openai.com/api/docs/models/gpt-6-luna'),
('openai','gpt-4.1-mini','input','2026-11-29','4E-7','https://developers.openai.com/api/docs/models/gpt-4.1-mini'),
('openai','gpt-4.1-mini','output','2026-11-29','0.0000016','https://developers.openai.com/api/docs/models/gpt-4.1-mini'),
('openai','gpt-4.1-mini','cache_read','2026-11-29','1E-7','https://developers.openai.com/api/docs/models/gpt-4.1-mini'),
('anthropic','claude-sonnet-4-6','input','2026-11-29','0.000003','https://platform.claude.com/docs/en/about-claude/pricing'),
('anthropic','claude-sonnet-4-6','output','2026-11-29','0.000015','https://platform.claude.com/docs/en/about-claude/pricing'),
('anthropic','claude-sonnet-4-6','cache_read','2026-11-29','3E-7','https://platform.claude.com/docs/en/about-claude/pricing'),
('anthropic','claude-sonnet-4-6','cache_write','2026-11-29','0.00000375','https://platform.claude.com/docs/en/about-claude/pricing'),
('anthropic','claude-sonnet-4-6','cache_write_1h','2026-11-29','0.000006','https://platform.claude.com/docs/en/about-claude/pricing');
