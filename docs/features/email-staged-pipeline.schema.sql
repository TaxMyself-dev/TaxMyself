-- PRECHECK ONLY. Prepared for keepintax-dev; no production execution authorized.
USE `keepintax-dev`;
SELECT wanted.name, IF(t.TABLE_NAME IS NULL,'MISSING','EXISTS') AS status, t.ENGINE, t.TABLE_COLLATION
FROM (SELECT 'email_pipeline_runs' name UNION ALL SELECT 'email_pipeline_artifacts' UNION ALL SELECT 'email_pipeline_events') wanted
LEFT JOIN information_schema.TABLES t ON t.TABLE_SCHEMA='keepintax-dev' AND t.TABLE_NAME=wanted.name;
SELECT w.table_name,w.column_name,IF(c.COLUMN_NAME IS NULL,'MISSING','EXISTS') status,c.COLUMN_TYPE,c.IS_NULLABLE,c.COLUMN_DEFAULT FROM (SELECT 'email_pipeline_runs' table_name,'id' column_name UNION ALL SELECT 'email_pipeline_runs' table_name,'owner' column_name UNION ALL SELECT 'email_pipeline_runs' table_name,'integration_id' column_name UNION ALL SELECT 'email_pipeline_runs' table_name,'business' column_name UNION ALL SELECT 'email_pipeline_runs' table_name,'query_text' column_name UNION ALL SELECT 'email_pipeline_runs' table_name,'options_json' column_name UNION ALL SELECT 'email_pipeline_runs' table_name,'state' column_name UNION ALL SELECT 'email_pipeline_runs' table_name,'stage_index' column_name UNION ALL SELECT 'email_pipeline_runs' table_name,'cursor' column_name UNION ALL SELECT 'email_pipeline_runs' table_name,'worker_scope' column_name UNION ALL SELECT 'email_pipeline_runs' table_name,'lease_token' column_name UNION ALL SELECT 'email_pipeline_runs' table_name,'lease_expires_at' column_name UNION ALL SELECT 'email_pipeline_runs' table_name,'expires_at' column_name UNION ALL SELECT 'email_pipeline_runs' table_name,'started_at' column_name UNION ALL SELECT 'email_pipeline_runs' table_name,'updated_at' column_name UNION ALL SELECT 'email_pipeline_artifacts' table_name,'id' column_name UNION ALL SELECT 'email_pipeline_artifacts' table_name,'run_id' column_name UNION ALL SELECT 'email_pipeline_artifacts' table_name,'message_id' column_name UNION ALL SELECT 'email_pipeline_artifacts' table_name,'part_path' column_name UNION ALL SELECT 'email_pipeline_artifacts' table_name,'kind' column_name UNION ALL SELECT 'email_pipeline_artifacts' table_name,'state' column_name UNION ALL SELECT 'email_pipeline_artifacts' table_name,'filename' column_name UNION ALL SELECT 'email_pipeline_artifacts' table_name,'mime_type' column_name UNION ALL SELECT 'email_pipeline_artifacts' table_name,'metadata_json' column_name UNION ALL SELECT 'email_pipeline_artifacts' table_name,'inspection_json' column_name UNION ALL SELECT 'email_pipeline_artifacts' table_name,'content' column_name UNION ALL SELECT 'email_pipeline_artifacts' table_name,'size_bytes' column_name UNION ALL SELECT 'email_pipeline_artifacts' table_name,'content_hash' column_name UNION ALL SELECT 'email_pipeline_artifacts' table_name,'import_id' column_name UNION ALL SELECT 'email_pipeline_artifacts' table_name,'job_id' column_name UNION ALL SELECT 'email_pipeline_artifacts' table_name,'created_at' column_name UNION ALL SELECT 'email_pipeline_artifacts' table_name,'updated_at' column_name UNION ALL SELECT 'email_pipeline_events' table_name,'id' column_name UNION ALL SELECT 'email_pipeline_events' table_name,'run_id' column_name UNION ALL SELECT 'email_pipeline_events' table_name,'stage' column_name UNION ALL SELECT 'email_pipeline_events' table_name,'item_id' column_name UNION ALL SELECT 'email_pipeline_events' table_name,'outcome' column_name UNION ALL SELECT 'email_pipeline_events' table_name,'elapsed_ms' column_name UNION ALL SELECT 'email_pipeline_events' table_name,'wait_ms' column_name UNION ALL SELECT 'email_pipeline_events' table_name,'details_json' column_name UNION ALL SELECT 'email_pipeline_events' table_name,'at' column_name) w LEFT JOIN information_schema.COLUMNS c ON c.TABLE_SCHEMA='keepintax-dev' AND c.TABLE_NAME=w.table_name AND c.COLUMN_NAME=w.column_name ORDER BY w.table_name,w.column_name;
SELECT w.table_name,w.index_name,IF(s.INDEX_NAME IS NULL,'MISSING','EXISTS') status,s.NON_UNIQUE,s.SEQ_IN_INDEX,s.COLUMN_NAME FROM (SELECT 'email_pipeline_runs' table_name,'PRIMARY' index_name UNION ALL SELECT 'email_pipeline_runs' table_name,'ix_email_pipeline_due' index_name UNION ALL SELECT 'email_pipeline_runs' table_name,'ix_email_pipeline_owner' index_name UNION ALL SELECT 'email_pipeline_artifacts' table_name,'PRIMARY' index_name UNION ALL SELECT 'email_pipeline_artifacts' table_name,'ux_email_pipeline_source' index_name UNION ALL SELECT 'email_pipeline_artifacts' table_name,'ix_email_pipeline_stage' index_name UNION ALL SELECT 'email_pipeline_events' table_name,'PRIMARY' index_name UNION ALL SELECT 'email_pipeline_events' table_name,'ix_email_pipeline_event' index_name UNION ALL SELECT 'email_pipeline_events' table_name,'ix_email_pipeline_event_stage' index_name) w LEFT JOIN information_schema.STATISTICS s ON s.TABLE_SCHEMA='keepintax-dev' AND s.TABLE_NAME=w.table_name AND s.INDEX_NAME=w.index_name ORDER BY w.table_name,w.index_name,s.SEQ_IN_INDEX;

-- ADDITION ONLY. Existence does not establish compatibility: review precheck first.
USE `keepintax-dev`;
CREATE TABLE IF NOT EXISTS `keepintax-dev`.`email_pipeline_runs` (
 id CHAR(36) NOT NULL PRIMARY KEY, owner VARCHAR(128) NOT NULL, integration_id INT NOT NULL,
 business VARCHAR(32) NOT NULL, query_text TEXT NOT NULL, options_json JSON NOT NULL,
 state VARCHAR(20) NOT NULL DEFAULT 'RUNNING', stage_index INT NOT NULL DEFAULT 0, `cursor` TEXT NULL, worker_scope VARCHAR(10) NULL,
 lease_token CHAR(36) NULL, lease_expires_at DATETIME(3) NULL, expires_at DATETIME(3) NOT NULL,
 started_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3), updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
 INDEX ix_email_pipeline_due(state,updated_at), INDEX ix_email_pipeline_owner(owner,integration_id,started_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;
CREATE TABLE IF NOT EXISTS `keepintax-dev`.`email_pipeline_artifacts` (
 id CHAR(36) NOT NULL PRIMARY KEY, run_id CHAR(36) NOT NULL, message_id VARCHAR(255) NOT NULL,
 part_path VARCHAR(100) NOT NULL, kind VARCHAR(20) NOT NULL, state VARCHAR(40) NOT NULL,
 filename VARCHAR(500) NULL, mime_type VARCHAR(128) NULL, metadata_json JSON NULL, inspection_json JSON NULL,
 content MEDIUMBLOB NULL, size_bytes INT UNSIGNED NOT NULL DEFAULT 0, content_hash CHAR(64) NULL,
 import_id INT NULL, job_id CHAR(36) NULL,
 created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3), updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
 UNIQUE KEY ux_email_pipeline_source(run_id,message_id,part_path), INDEX ix_email_pipeline_stage(run_id,state,kind),
 CONSTRAINT fk_email_pipeline_artifact_run FOREIGN KEY(run_id) REFERENCES `keepintax-dev`.`email_pipeline_runs`(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;
CREATE TABLE IF NOT EXISTS `keepintax-dev`.`email_pipeline_events` (
 id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY, run_id CHAR(36) NOT NULL,
 stage VARCHAR(32) NOT NULL, item_id CHAR(36) NULL, outcome VARCHAR(32) NOT NULL,
 elapsed_ms BIGINT UNSIGNED NOT NULL DEFAULT 0, wait_ms BIGINT UNSIGNED NOT NULL DEFAULT 0, details_json JSON NOT NULL,
 at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3), INDEX ix_email_pipeline_event(run_id,id), INDEX ix_email_pipeline_event_stage(run_id,stage),
 CONSTRAINT fk_email_pipeline_event_run FOREIGN KEY(run_id) REFERENCES `keepintax-dev`.`email_pipeline_runs`(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

-- POSTCHECK ONLY
USE `keepintax-dev`;
SELECT TABLE_NAME,COLUMN_NAME,COLUMN_TYPE,IS_NULLABLE FROM information_schema.COLUMNS
WHERE TABLE_SCHEMA='keepintax-dev' AND TABLE_NAME IN ('email_pipeline_runs','email_pipeline_artifacts','email_pipeline_events') ORDER BY TABLE_NAME,ORDINAL_POSITION;
