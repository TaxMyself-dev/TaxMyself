-- Apply manually before enabling the chat document tools. No automatic migration.
CREATE TABLE IF NOT EXISTS agent_document_operation (
 id varchar(64) NOT NULL PRIMARY KEY,
 result json NOT NULL
) ENGINE=InnoDB;
