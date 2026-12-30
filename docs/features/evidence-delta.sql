
-- evidence-delta: durable opaque change keys, independent of daily cache eviction.
CREATE TABLE IF NOT EXISTS evidence_input_versions (
  owner_index INT NOT NULL,
  input_key CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  version_key CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  PRIMARY KEY(owner_index,input_key),
  FOREIGN KEY (owner_index) REFERENCES `user`(`index`) ON DELETE CASCADE
) ENGINE=InnoDB;
