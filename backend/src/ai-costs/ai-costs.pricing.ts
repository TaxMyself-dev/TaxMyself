// MySQL DECIMAL arithmetic only. Both calculation and audit source are frozen once resolved.
export const unitRows =
  "JSON_TABLE(JSON_KEYS(e.units_json),'$[*]' COLUMNS(unit VARCHAR(64) PATH '$')) u";
export const quantity =
  "CAST(JSON_UNQUOTE(JSON_EXTRACT(e.units_json,CONCAT('$.\"',u.unit,'\"'))) AS DECIMAL(24,0))";
const price =
  'SELECT p.usd_per_unit FROM ai_cost_prices p WHERE p.provider=e.provider AND p.model=e.model AND p.unit=u.unit AND p.valid_from<=e.created_at ORDER BY p.valid_from DESC LIMIT 1';
export const quote = `CASE WHEN e.provider_cost_usd IS NOT NULL THEN e.provider_cost_usd
 WHEN e.units_json IS NULL OR JSON_LENGTH(e.units_json)=0 THEN NULL
 WHEN EXISTS(SELECT 1 FROM ${unitRows} WHERE ${quantity}>0 AND (${price}) IS NULL) THEN NULL
 ELSE (SELECT SUM(${quantity}*COALESCE((${price}),0)) FROM ${unitRows}) END`;
export const pricingAudit = `(SELECT JSON_OBJECTAGG(u.unit,JSON_OBJECT('usdPerUnit',(${price}),'validFrom',
 (SELECT p.valid_from FROM ai_cost_prices p WHERE p.provider=e.provider AND p.model=e.model AND p.unit=u.unit AND p.valid_from<=e.created_at ORDER BY p.valid_from DESC LIMIT 1))) FROM ${unitRows})`;
