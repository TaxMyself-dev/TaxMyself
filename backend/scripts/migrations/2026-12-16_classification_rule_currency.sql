-- Existing rules retain their current behavior with a NULL currency.
ALTER TABLE classified_transactions
  ADD COLUMN matchCurrency VARCHAR(3) NULL DEFAULT NULL;
