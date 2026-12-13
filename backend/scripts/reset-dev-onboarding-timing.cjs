'use strict';
// Removes numeric DEV measurement metadata only; never connects to a database.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
require('dotenv').config({ path: path.resolve(__dirname, '../.env') });
const owner = process.argv[2];
if (process.env.DB_DATABASE !== 'keepintax-dev' || process.env.NODE_ENV === 'production' ||
    !owner || !/^[A-Za-z0-9_-]{10,128}$/.test(owner) || process.argv[3] !== '--confirm-dev-measurement-reset') {
  throw new Error('Explicit DEV owner and --confirm-dev-measurement-reset required');
}
const base = path.resolve(__dirname, '..', process.env.DEV_ONBOARDING_TIMING_DIR || '.local-ai-dev/onboarding-timing');
const target = path.resolve(base, crypto.createHash('sha256').update(owner).digest('hex') + '.json');
if (path.dirname(target) !== base) throw new Error('Invalid measurement path');
if (fs.existsSync(target)) fs.unlinkSync(target);
console.log('DEV measurement metadata reset; database and account were not modified.');
