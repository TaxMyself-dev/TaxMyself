-- Owner-approved onboarding activity-map cache. Apply manually before rollout.
CREATE TABLE IF NOT EXISTS agent_onboarding_activity_maps (
  profile_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  profile_version INT UNSIGNED NOT NULL,
  profile_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  map_json JSON NOT NULL,
  PRIMARY KEY (profile_id),
  CONSTRAINT fk_onboarding_activity_map_profile FOREIGN KEY (profile_id)
    REFERENCES agent_onboarding_profiles(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
