-- PREPARED ONLY. Apply manually to reviewed development schema first. No boot DDL.
CREATE TABLE IF NOT EXISTS ai_cost_events (
 id varchar(128) PRIMARY KEY, owner_id varchar(128) NULL, actor_id varchar(128) NULL,
 business varchar(64) NULL, feature varchar(64) NOT NULL, service varchar(64) NOT NULL,
 operation varchar(64) NOT NULL, provider varchar(64) NOT NULL, model varchar(128) NOT NULL,
 parent_id varchar(128) NULL, request_id varchar(200) NULL,
 environment varchar(32) NOT NULL, status varchar(16) NOT NULL,
 cost_usd decimal(24,12) NULL, fx_rate decimal(18,8) NULL, pricing_json json NULL, fx_json json NULL,
 units_json json NULL, provider_cost_usd decimal(24,12) NULL,
 created_at datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
 updated_at datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
 INDEX ai_cost_period(environment,created_at), INDEX ai_cost_owner(owner_id,created_at),
 INDEX ai_cost_parent(parent_id)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
CREATE TABLE IF NOT EXISTS ai_cost_prices (
 provider varchar(64) NOT NULL, model varchar(128) NOT NULL, unit varchar(64) NOT NULL,
 valid_from datetime(3) NOT NULL, usd_per_unit decimal(24,12) NOT NULL,
 source varchar(500) NOT NULL, PRIMARY KEY(provider,model,unit,valid_from)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
CREATE TABLE IF NOT EXISTS ai_cost_fx (
 rate_date date PRIMARY KEY, effective_date date NOT NULL, ils_per_usd decimal(18,8) NOT NULL,
 source varchar(500) NOT NULL
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
-- No invented model prices or historical FX rates are seeded.

CREATE TABLE IF NOT EXISTS ai_cost_bills (
 reference varchar(128) PRIMARY KEY, provider varchar(64) NOT NULL, environment varchar(32) NOT NULL,
 period_from date NOT NULL, period_to date NOT NULL, cost_usd decimal(24,12) NOT NULL,
 billed_ils decimal(24,12) NULL, source varchar(500) NOT NULL
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
