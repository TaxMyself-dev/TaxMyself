-- Apply to the target schema before deploying the matching backend.
-- The default is false for new and existing users. Historical runs do not prove a button click.
ALTER TABLE `user`
  ADD COLUMN emailDocumentSearchAuthorized TINYINT(1) NOT NULL DEFAULT 0;
