// Run from packages/client after building. Exercise the entry used by browser bundlers.
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { gzipSync } = require('node:zlib');
const { rollup } = require('rollup');
const { nodeResolve } = require('@rollup/plugin-node-resolve');
const terser = require('@rollup/plugin-terser');
const pkg = require('../package.json');

function checkSize(label, code, limit) {
    const bytes = gzipSync(code).length;
    console.log(`${label}: ${bytes} bytes gzipped`);
    assert.ok(bytes <= limit, `${label} exceeds the ${limit} byte gzip budget`);
}

async function checkImport(imports, limit) {
    const bundle = await rollup({
        input: 'storefront',
        plugins: [{
            name: 'storefront',
            resolveId: id => id === 'storefront' ? id : null,
            load: id => id === 'storefront' ? `export { ${imports} } from '${pkg.exports['.'].browser}';` : null,
        }, nodeResolve({ browser: true })],
        onwarn(warning) { throw new Error(warning.message); },
    });
    try {
        const { output: [chunk] } = await bundle.generate({ format: 'umd', name: 'Relewise', plugins: [terser()] });
        assert.doesNotMatch(chunk.code, /UserQuery|BatchedTrackingRequest/);
        checkSize(imports, chunk.code, limit);
    } finally {
        await bundle.close();
    }
}

async function checkBundles() {
    checkSize('Standalone tracker', readFileSync('dist/tracker.min.js'), 8200);
    checkSize('Full SDK', readFileSync('dist/relewise.min.js'), 34500);
    await checkImport('Tracker, UserFactory, DataValueFactory', 8600);
    await checkImport('Searcher, ProductSearchBuilder, UserFactory', 24000);
    await checkImport('Recommender, PopularProductsBuilder, UserFactory', 20200);
}

checkBundles().catch(error => {
    console.error(error);
    process.exitCode = 1;
});
