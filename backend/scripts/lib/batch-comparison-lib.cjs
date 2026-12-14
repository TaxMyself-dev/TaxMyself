'use strict';
const crypto=require('crypto');
const hash=x=>crypto.createHash('sha256').update(JSON.stringify(x)).digest('hex');
function groups(rows,size){if(!Number.isInteger(size)||size<1||size>200)throw Error('INVALID_GROUP_SIZE');const out=[];for(let i=0;i<rows.length;i+=size)out.push(rows.slice(i,i+size));return out;}
function selectSample(rows,n=200){const buckets=new Map();for(const r of rows){const key=JSON.stringify([r.accountPurpose,r.sourceId,r.merchant.trim().toLowerCase()]);if(!buckets.has(key))buckets.set(key,[]);buckets.get(key).push(r);}const selected=[];while(selected.length<n){let found=false;for(const bucket of buckets.values()){if(bucket.length){selected.push(bucket.shift());found=true;if(selected.length===n)break;}}if(!found)break;}if(selected.length!==n)throw Error('INSUFFICIENT_DISTINCT_TRANSACTIONS');return selected;}
function outputCap(n){if(!Number.isInteger(n)||n<1||n>200)throw Error('INVALID_ROW_COUNT');return Math.min(98304,8192*Math.ceil(n/18));}
function readOnlyQuery(sql){const s=sql.trim();if(/^(SELECT|SHOW|START TRANSACTION|COMMIT|ROLLBACK)\b/i.test(s)||/^SET (NAMES|SESSION|TRANSACTION|time_zone)\b/i.test(s))return;if(/^(INSERT\s+INTO|UPDATE)\s+`?ai_cost_events\b/i.test(s))return;throw Error('APPLICATION_WRITE_FORBIDDEN');}
module.exports={hash,groups,selectSample,outputCap,readOnlyQuery};
