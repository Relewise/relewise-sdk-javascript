// Run from packages/client after building. Exercise the entry used by browser bundlers.
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const checkBundleSize = require('./bundle-size.cjs');
const { rollup } = require('rollup');
const { nodeResolve } = require('@rollup/plugin-node-resolve');
const terser = require('@rollup/plugin-terser');
const pkg = require('../package.json');

async function checkImport(imports, baselineBytes) {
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
        checkBundleSize(imports, chunk.code, baselineBytes);
    } finally {
        await bundle.close();
    }
}

async function checkBundles() {
    checkBundleSize('Standalone tracker', readFileSync('dist/tracker.min.js'), 8174);
    checkBundleSize('Full SDK', readFileSync('dist/relewise.min.js'), 32148);
    await checkImport('Tracker, UserFactory, DataValueFactory', 8509);
    await checkImport('Searcher, ProductSearchBuilder, UserFactory', 23564);
    await checkImport('Recommender, PopularProductsBuilder, UserFactory', 20179);
}

checkBundles().catch(error => {
    console.error(error);
    process.exitCode = 1;
});
