# Matching a purchase with an invoice and a receipt

During intake and rematching, the server first looks for a unique reciprocal match between pending expense invoices and receipts for the same owner and business. It compares supplier tax IDs when both are present, otherwise normalized names. Currency must agree and amounts must be positive and within 0.01 in that currency. Matching invoice numbers take priority. Only a missing reference allows a date difference of up to three days as a fallback. Conflicting references and equally strong alternatives stay separate.

The receipt becomes the primary document. The invoice remains available through the reciprocal document reference. When one side already has an open payment link, pairing preserves the payment and the automatic or manual link status in the same transaction. Locked or confirmed payments and approved documents are excluded.

Home shows one recommendation with two previews. Accepting it links the primary document once. Existing payment competition rules still apply. A prior dismissal of either file suppresses the recommendation for that payment.

For existing imports, use Home’s rematch action after deploying the change. Opening the dashboard alone does not run pairing. Check a unique charge, a competing charge, and a payment linked before the second file arrived. Verify that both files open and only one expense is counted. No schema migration or bank transaction cleanup is required.
