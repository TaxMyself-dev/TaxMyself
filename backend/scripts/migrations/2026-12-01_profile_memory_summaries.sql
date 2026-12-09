-- Canonical memory: approved summaries are documents, not profile mutations.
CREATE TABLE IF NOT EXISTS agent_onboarding_summaries (
  id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
  owner_uid VARCHAR(128) COLLATE utf8mb4_bin NOT NULL,
  business_number VARCHAR(100) COLLATE utf8mb4_bin NOT NULL,
  person_version INT UNSIGNED NOT NULL,
  business_version INT UNSIGNED NOT NULL,
  summary MEDIUMTEXT NOT NULL,
  approved_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  KEY ix_onboarding_summary_owner (owner_uid,business_number,approved_at,id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
-- Idempotently retain all existing user-approved summaries, including stale ones.
INSERT IGNORE INTO agent_onboarding_summaries (id,owner_uid,business_number,person_version,business_version,summary,approved_at)
SELECT s.id,c.owner_uid,c.business_number,p.base_person_version,s.version,s.story,c.created_at
FROM agent_onboarding_story_versions s
JOIN agent_onboarding_changes c ON c.id=s.change_id
JOIN agent_onboarding_proposals p ON p.id=c.proposal_id AND p.owner_uid=c.owner_uid AND p.business_number=c.business_number
JOIN agent_onboarding_profiles profile ON profile.id=s.profile_id AND profile.owner_uid=c.owner_uid AND profile.scope_key=c.business_number
WHERE c.source_text='[onboarding-summary]' AND p.applied_at IS NOT NULL;
