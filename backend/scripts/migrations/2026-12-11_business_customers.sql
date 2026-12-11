-- Run once with customer writes paused, after backing up clients.
-- Keep the application paused until the new business-scoped version is running.
ALTER TABLE clients
  DROP INDEX uq_user_clientId,
  ADD UNIQUE INDEX uq_client_owner_business_name (userId, businessNumber, name);

START TRANSACTION;

-- Keep valid historical assignments. For an owner-wide contact, preserve the
-- original row ID in one business and copy the contact to the other businesses.
CREATE TEMPORARY TABLE customer_business_backfill AS
SELECT c.clientRowId, MIN(b.id) AS firstBusinessId
FROM clients c
JOIN business b ON b.firebaseId = c.userId AND b.businessNumber <> ''
LEFT JOIN business current_business
  ON current_business.firebaseId = c.userId
  AND current_business.businessNumber = c.businessNumber
  AND current_business.businessNumber <> ''
WHERE current_business.id IS NULL
GROUP BY c.clientRowId;

INSERT INTO clients (id, userId, businessNumber, name, phone, email, address)
SELECT c.id, c.userId, b.businessNumber, c.name, c.phone, c.email, c.address
FROM clients c
JOIN customer_business_backfill m ON m.clientRowId = c.clientRowId
JOIN business b ON b.firebaseId = c.userId AND b.businessNumber <> '' AND b.id <> m.firstBusinessId;

UPDATE clients c
JOIN customer_business_backfill m ON m.clientRowId = c.clientRowId
JOIN business b ON b.id = m.firstBusinessId
SET c.businessNumber = b.businessNumber;

DROP TEMPORARY TABLE customer_business_backfill;
COMMIT;

-- Rows whose owner has no numbered business are retained for manual review.
SELECT COUNT(*) AS customers_without_owned_business
FROM clients c
LEFT JOIN business b ON b.firebaseId = c.userId
  AND b.businessNumber = c.businessNumber AND b.businessNumber <> ''
WHERE b.id IS NULL;
