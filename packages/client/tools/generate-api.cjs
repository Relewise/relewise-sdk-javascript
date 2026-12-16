const { execFileSync } = require('node:child_process');
const { readFileSync, writeFileSync, mkdtempSync, rmSync, copyFileSync } = require('node:fs');
const { join } = require('node:path');
const { tmpdir } = require('node:os');
const validateContracts = require('./validate-contracts.cjs');

const project = 'tools/MessagePackGenerator';
const generated = 'src/serialization/generated';
const read = file => readFileSync(file, 'utf8').replaceAll('\r\n', '\n');
const check = process.argv[2] === '--check';
const source = process.env.SWAGGER_URL || 'https://api.relewise.com/public/swagger.json';

async function generate(stage) {
    if (process.argv.length > (check ? 3 : 2)) throw new Error('Usage: npm run gen-api [-- --check]');
    // PRs replay the committed version. SDK updates use the latest stable package
    // locally or the exact stable version supplied by the release workflow.
    const version = check ? read(generated + '/contracts.ts').match(/^\/\/ Relewise\.Client (.+)$/m)?.[1]
        : process.env.RelewiseClientVersion || '*';
    if (!version || (version !== '*' && !/^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/.test(version)))
        throw new Error('Expected RelewiseClientVersion=x.y.z or * for latest stable.');
    const property = '-p:RelewiseClientVersion=' + (version === '*' ? '*' : '[' + version + ']');
    const dotnet = args => execFileSync('dotnet', args, { stdio: 'inherit' });
    dotnet(['restore', project, '--force-evaluate', '--no-http-cache', property]);
    const assets = JSON.parse(read(project + '/obj/project.assets.json'));
    const resolved = Object.keys(assets.libraries).find(k => k.startsWith('Relewise.Client/'))?.split('/')[1];
    if (!resolved || (version !== '*' && version !== resolved)) throw new Error('Unexpected Relewise.Client version ' + resolved);
    console.log('Relewise.Client ' + resolved);
    dotnet(['run', '--project', project, '--no-restore', property, '--', stage]);
    if (!read(join(stage, 'contracts.ts')).includes('// Relewise.Client ' + resolved + '\n'))
        throw new Error('The generator assembly does not match the restored package ' + resolved);
    const files = ['contracts.ts', 'integrations.ts', 'shared.ts'].map(name => [name, generated + '/' + name]);
    files.push(['messagepack.fixtures.json', 'tests/unit-tests/messagepack.fixtures.json']);
    if (check) {
        for (const [name, destination] of files)
            if (read(join(stage, name)) !== read(destination)) throw new Error(destination + ' is stale. Run npm run gen-api with matching inputs.');
        return;
    }
    const url = new URL(source);
    console.log('Swagger ' + url.origin + url.pathname);
    const response = await fetch(url, { signal: AbortSignal.timeout(60000) });
    if (!response.ok) throw new Error('Swagger download failed: HTTP ' + response.status);
    const spec = await response.json();
    try {
        validateContracts(spec, JSON.parse(read(join(stage, 'schema.json'))));
    } catch (error) {
        throw new Error('Swagger and Relewise.Client ' + resolved + ' disagree. No SDK files changed.\n' +
            error.message + '\nUse SWAGGER_URL and RelewiseClientVersion from the same API release.');
    }
    const { generateApi } = require('swagger-typescript-api');
    await generateApi({ spec, output: stage, templates: undefined, modular: true, generateClient: false, enumNamesAsValues: true });
    const types = join(stage, 'data-contracts.ts');
    writeFileSync(types, read(types).replace(/^type UtilRequiredKeys/gm, 'export type UtilRequiredKeys'));
    files.push(['data-contracts.ts', 'src/models/data-contracts.ts']);
    for (const [name, destination] of files) copyFileSync(join(stage, name), destination);
}

const stage = mkdtempSync(join(tmpdir(), 'relewise-sdk-'));
generate(stage).catch(error => {
    console.error(error.message);
    process.exitCode = 1;
}).finally(() => rmSync(stage, { recursive: true, force: true }));
