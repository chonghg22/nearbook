// CI only: runs every API test, database suites included. Without these URLs those suites skip themselves,
// which is fine locally but hid a real failure in CI. Lives outside apps/api so changing it does not deploy the API.
const { resolve } = require('node:path')
const { jest } = require('../apps/api/package.json')

const missing = ['ACCOUNT', 'QUOTA', 'REVIEW']
  .map((name) => `NEARBOOK_${name}_TEST_DATABASE_URL`)
  .filter((name) => !process.env[name])
if (missing.length) throw new Error(`Database tests must run here. Missing: ${missing.join(', ')}`)

module.exports = {
  ...jest,
  rootDir: resolve(__dirname, '../apps/api', jest.rootDir),
  // Three suites truncate the same tables in nearbook_quota_test, so they cannot run side by side.
  maxWorkers: 1,
}
