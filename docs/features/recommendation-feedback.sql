-- Append a value at the end to preserve every existing enum ordinal.
ALTER TABLE evidence_link_events
  MODIFY COLUMN action ENUM('auto','manual','unlink','undo','dismiss') NOT NULL,
  ALGORITHM=INPLACE, LOCK=NONE;
