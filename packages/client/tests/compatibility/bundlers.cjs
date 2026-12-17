const assert = require('node:assert/strict');
const { readFileSync, writeFileSync } = require('node:fs');
const { join } = require('node:path');
const { runInNewContext } = require('node:vm');
const checkBundleSize = require('../bundle-size.cjs');
const webpack = require('webpack');
const esbuild = require('esbuild');
const { rollup } = require('rollup');
const { nodeResolve } = require('@rollup/plugin-node-resolve');
const commonjs = require('@rollup/plugin-commonjs');

async function bundleWebpack(entry, dir, moduleFirst, legacy = false) {
    const compiler = webpack({
        mode: 'production', target: 'web', entry, context: dir,
        output: { path: dir, filename: 'app.js' },
        module: { strictExportPresence: true },
        resolve: {
            ...(moduleFirst && { mainFields: ['module', 'main'] }),
            ...(legacy && { exportsFields: [] }),
        },
        performance: false,
    });
    const stats = await new Promise((resolve, reject) => {
        compiler.run((error, result) => compiler.close(() => error ? reject(error) : resolve(result)));
    });
    assert.ok(!stats.hasErrors() && !stats.hasWarnings(), stats.toString({ all: false, errors: true, warnings: true }));
    return readFileSync(join(dir, 'app.js'), 'utf8');
}

async function bundleRollup(entry, dir, moduleFirst) {
    const bundle = await rollup({
        input: entry,
        plugins: [nodeResolve({ browser: !moduleFirst }), commonjs({ transformMixedEsModules: true })],
        onwarn(warning) { throw new Error(warning.message); },
    });
    try {
        return (await bundle.generate({ format: 'iife' })).output[0].code;
    } finally {
        await bundle.close();
    }
}

async function bundleEsbuild(entry, dir, moduleFirst, platform = 'browser') {
    const result = await esbuild.build({
        entryPoints: [entry], bundle: true, platform, write: false, minify: true, metafile: true,
        mainFields: moduleFirst ? ['module', 'main'] : undefined,
    });
    assert.deepEqual(result.warnings, []);
    const inputs = Object.keys(result.metafile.inputs);
    assert.equal(inputs.filter(file => /@relewise\/client\/dist\/(esm|cjs)\/codec\.js$/.test(file)).length, 1,
        `Expected a single serializer module in the ${platform} bundle`);
    return result.outputFiles[0].text;
}

async function check(dir, source, expected, { moduleFirst = false, excluded, baselineBytes, legacy = false } = {}) {
    const entry = join(dir, 'entry.js');
    writeFileSync(entry, source);
    const bundlers = [bundleWebpack, bundleRollup, bundleEsbuild];
    if (legacy) bundlers.push(bundleLegacy);
    for (const bundle of bundlers) {
        const code = await bundle(entry, dir, moduleFirst);
        const context = { TextEncoder, TextDecoder, URL, Response };
        context.window = context.self = context;
        runInNewContext(code, context);
        assert.equal(await context.result, expected, bundle.name);
        if (excluded) assert.ok(!excluded.test(code), `${bundle.name} retained unrelated contracts`);
        if (baselineBytes && bundle === bundleEsbuild) {
            checkBundleSize('esbuild consumer', code, baselineBytes);
        }
    }
}

// Exercise physical package paths even when modern Webpack would prefer the exports map.
function bundleLegacy(entry, dir, moduleFirst) {
    return bundleWebpack(entry, dir, moduleFirst, true);
}

exports.checkBrowser = async dir => {
    await check(dir, `
        import sdk, { Tracker } from '@relewise/client';
        import * as namespace from '@relewise/client';
        const required = require('@relewise/client');
        globalThis.result = typeof Tracker === 'function' && sdk.Tracker === Tracker
            && namespace.Tracker === Tracker && required.Tracker === Tracker;
    `, true);
    await check(dir, `
        import { Tracker } from '@relewise/client';
        globalThis.result = typeof Tracker;
    `, 'function', { excluded: /UserQuery|BatchedTrackingRequest|ProductSearchRequest/, baselineBytes: 7729 });
    const mixed = `
        import { RelewiseClient, Searcher } from '@relewise/client';
        import { Integrator } from '@relewise/integrations';
        globalThis.result = [Integrator, RelewiseClient, Searcher].every(type => typeof type === 'function');
    `;
    await check(dir, mixed, true, { baselineBytes: 18660 });
    // A module-first SSR build can combine the CommonJS client with ESM integrations.
    const entry = join(dir, 'server.js');
    writeFileSync(entry, mixed);
    for (const moduleFirst of [true, false]) {
        const code = await bundleEsbuild(entry, dir, moduleFirst, 'node');
        const context = {};
        runInNewContext(code, context);
        assert.equal(context.result, true);
    }
};

exports.checkPeer = async (dir, moduleFirst) => {
    await check(dir, `
        import { RelewiseClient } from '@relewise/client';
        import { Integrator } from '@relewise/integrations';
        const client = new Integrator('dataset', 'key');
        globalThis.result = client instanceof RelewiseClient;
    `, true, { moduleFirst, excluded: /ProductSearchRequest/, baselineBytes: 12959 });
    await check(dir, `
        import { RelewiseClient } from '@relewise/client';
        import { DataAccessor } from '@relewise/integrations';
        const formats = [];
        globalThis.fetch = async (_, options) => {
            formats.push(options.headers['Content-Type']);
            return new Response(null, { status: 204 });
        };
        globalThis.result = (async () => {
            await new DataAccessor('dataset', 'key').queryUsers({ criteria: [] });
            RelewiseClient.defaultSerialization = 'json';
            await new DataAccessor('dataset', 'key').queryUsers({ criteria: [] });
            return formats.join(',');
        })();
    `, 'application/x-msgpack,application/json', { moduleFirst, legacy: true });
};
