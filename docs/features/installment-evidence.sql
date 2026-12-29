-- Non-financial membership survives cache rotation. No historical writes.
CREATE TABLE IF NOT EXISTS card_installment_members (
  owner_uid VARBINARY(255) NOT NULL,
  external_id VARBINARY(255) NOT NULL,
  series BINARY(32) NOT NULL,
  position_no INT UNSIGNED NOT NULL,
  PRIMARY KEY(owner_uid, external_id),
  KEY installment_lookup(owner_uid, series, position_no)
) ENGINE=InnoDB;
