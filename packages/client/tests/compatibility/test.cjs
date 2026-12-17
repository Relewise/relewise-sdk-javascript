// Run npm ci && npm test here after building both packages and their declarations.
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } = require('node:fs');
const { createRequire } = require('node:module');
const { tmpdir } = require('node:os');
const { join, resolve } = require('node:path');
const { runInNewContext } = require('node:vm');
const { checkBrowser, checkPeer } = require('./bundlers.cjs');

const client = resolve(__dirname, '../..');
const temp = mkdtempSync(join(tmpdir(), 'relewise-consumers-'));
const json = 'application/json';
const binary = 'application/x-msgpack';

function npm(cwd, ...args) {
    return execFileSync(process.execPath, [process.env.npm_execpath, ...args, '--ignore-scripts', '--silent'],
        { cwd, encoding: 'utf8' }).trim();
}

function pack(dir) {
    return join(temp, npm(dir, 'pack', '--pack-destination', temp));
}

function install(name, clientSpec, integrationsSpec, clientFormat, integrationFormat, shared = 'shared') {
    console.log('Testing', name);
    const dir = join(temp, name);
    mkdirSync(dir);
    writeFileSync(join(dir, 'package.json'), '{"private":true}');
    npm(dir, 'install', '--strict-peer-deps', '--no-audit', '--no-fund', '--no-package-lock', clientSpec, integrationsSpec);
    copyFileSync(join(__dirname, 'runtime.mjs'), join(dir, 'runtime.mjs'));
    execFileSync(process.execPath, ['runtime.mjs', clientFormat, integrationFormat, shared], { cwd: dir, stdio: 'inherit' });
    return dir;
}

function checkExports(name, releasedDir, candidateDir) {
    const released = createRequire(join(releasedDir, 'package.json'))(name);
    const candidate = createRequire(join(candidateDir, 'package.json'))(name);
    for (const key of Object.keys(released)) {
        assert.equal(typeof candidate[key], typeof released[key], `${name} changed or removed ${key}`);
    }
}

async function checkScripts(dir) {
    const load = createRequire(join(dir, 'package.json'));
    const pkg = load('@relewise/client/package.json');
    assert.equal(load('@relewise/client/package'), pkg);
    const standalone = load.resolve('@relewise/client/dist/esm/relewise-client');
    // A data URL cannot resolve bare imports, just like a direct CDN script without an import map.
    const esm = await import('data:text/javascript;base64,' + readFileSync(standalone, 'base64'));
    assert.equal(typeof esm.Tracker, 'function');
    for (const file of [pkg.main, pkg.module, pkg.browser, 'dist/relewise.min.js', 'dist/tracker.min.js']) {
        const path = load.resolve('@relewise/client/' + file);
        assert.equal(load.resolve('@relewise/client/' + file.slice(0, -3)), path);
        if (file === pkg.main || file === pkg.module) continue;
        const context = { TextEncoder, TextDecoder };
        runInNewContext(readFileSync(path, 'utf8'), context);
        assert.equal(typeof context.Relewise.Tracker, 'function', file);
        if (file === pkg.browser) assert.equal(typeof context.Relewise.Searcher, 'function', file);
    }
}

function checkTypes(dir, ts, mode) {
    const file = join(dir, 'consumer.mts');
    writeFileSync(file, `
        import Relewise, { RelewiseClient, Tracker, UserFactory } from '@relewise/client';
        import type { RelewiseClientOptions } from '@relewise/client/dist';
        import type { RelewiseRequestOptions } from '@relewise/client/dist/index';
        import { Integrator, DataAccessor } from '@relewise/integrations';
        import { integrationSerializer } from '@relewise/client/serialization';
        const contentType: string = integrationSerializer.contentType;
        Tracker.defaultSerialization = 'json';
        RelewiseClient.defaultSerialization = undefined;
        Integrator.defaultSerialization = undefined;
        const options: RelewiseClientOptions = { cache: 'no-store', serialization: 'messagepack' };
        const requestOptions: RelewiseRequestOptions = { keepalive: true };
        const tracker = new Tracker('dataset', 'key', options);
        tracker.trackProductView({ productId: 'item', user: UserFactory.anonymous() }, requestOptions);
        const clients: RelewiseClient[] = [
            new Relewise.Tracker('dataset', 'key'), new Integrator('dataset', 'key'), new DataAccessor('dataset', 'key'),
        ];
    `);
    const bundler = mode === 'Bundler';
    const nodeOnly = mode === 'NodeNext-SSR';
    const program = ts.createProgram([file], {
        target: ts.ScriptTarget.ES2022, strict: true, exactOptionalPropertyTypes: true, noEmit: true, skipLibCheck: false,
        module: bundler ? ts.ModuleKind.ESNext : ts.ModuleKind.NodeNext,
        moduleResolution: bundler ? ts.ModuleResolutionKind.Bundler : ts.ModuleResolutionKind.NodeNext,
        typeRoots: [join(__dirname, 'node_modules/@types')],
        types: nodeOnly ? ['node'] : [],
        lib: nodeOnly ? ['lib.es2022.d.ts'] : ['lib.es2022.d.ts', 'lib.dom.d.ts'],
    });
    const diagnostics = ts.getPreEmitDiagnostics(program);
    assert.equal(diagnostics.length, 0, diagnostics.map(d => ts.flattenDiagnosticMessageText(d.messageText, '\n')).join('\n'));
    console.log('TypeScript', ts.version, mode, 'passed');
}

async function test() {
    const sdk = pack(client);
    const integrations = pack(resolve(client, '../integrations'));
    const pair = install('candidate', sdk, integrations, binary, binary);
    const load = createRequire(join(pair, 'package.json'));
    const fromIntegrations = createRequire(load.resolve('@relewise/integrations'));
    for (const name of ['@relewise/client', '@relewise/client/serialization']) {
        assert.equal(fromIntegrations.resolve(name), load.resolve(name));
    }
    for (const file of ['@relewise/client', '@relewise/client/dist/cjs/codec.js']) {
        assert.doesNotMatch(readFileSync(load.resolve(file), 'utf8'), /UserQuery|BatchedTrackingRequest/);
    }
    await checkScripts(pair);
    for (const ts of [require('typescript'), require('../../node_modules/typescript')]) {
        for (const mode of ['Bundler', 'NodeNext', 'NodeNext-SSR']) checkTypes(pair, ts, mode);
    }
    await checkBrowser(pair);
    await checkPeer(pair, false);
    await checkPeer(pair, true);

    const previous = install('released', '@relewise/client@2.30.0', '@relewise/integrations@1.2.0', json, json, 'bundled');
    checkExports('@relewise/client', previous, pair);
    checkExports('@relewise/integrations', previous, pair);
    // Older clients lack the serialization entry point. npm must reject them before runtime.
    for (const version of ['2.29.0', '2.30.0']) {
        const dir = join(temp, 'unsupported-' + version);
        mkdirSync(dir);
        writeFileSync(join(dir, 'package.json'), '{"private":true}');
        const args = [process.env.npm_execpath, 'install', '--strict-peer-deps', '--ignore-scripts',
            '--no-audit', '--no-fund', '@relewise/client@' + version, integrations];
        assert.throws(() => execFileSync(process.execPath, args, { cwd: dir, stdio: 'pipe' }),
            error => /ERESOLVE/.test(error.stderr) && /peer @relewise\/client/.test(error.stderr));
        console.log('Rejected incompatible client', version);
    }
}

test().finally(() => rmSync(temp, { recursive: true, force: true }));
