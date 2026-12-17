const assert = require('node:assert/strict');
const { gzipSync } = require('node:zlib');

// Keep 5% headroom over a fixed, reviewed gzip size. Using the current build as
// the baseline would let the budget grow with every regression.
module.exports = function checkBundleSize(label, code, baselineBytes) {
    const limit = Math.ceil(baselineBytes * 1.05);
    const bytes = gzipSync(code).length;
    console.log(`${label}: ${bytes} bytes gzipped (budget ${limit})`);
    assert.ok(bytes <= limit, `${label} exceeds the ${limit} byte gzip budget`);
};
