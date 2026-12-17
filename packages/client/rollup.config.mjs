import resolve from '@rollup/plugin-node-resolve';
import commonjs from '@rollup/plugin-commonjs';
import typescript from '@rollup/plugin-typescript';
import json from '@rollup/plugin-json';
import pkg from './package.json' with { type: "json" };
import terser from '@rollup/plugin-terser';

export default [
    // Keep direct script URLs self-contained, including the original ESM file.
    {
        input: 'src/index.ts',
        output: [
            { file: pkg.browser, format: 'umd', name: 'Relewise', sourcemap: true },
            { file: 'dist/esm/relewise-client.js', format: 'es', sourcemap: true },
            { file: 'dist/relewise.min.js', format: 'umd', name: 'Relewise', plugins: [terser()] },
        ],
        plugins: [
            typescript({ tsconfig: './tsconfig.json' }),
            json(),
            resolve(),
            commonjs(),
        ],
    },

    // Both npm entries import the same codec chunk. Keep the legacy CDN files above standalone.
    {
        // Both entry points ship in @relewise/client. Keep serialization/package.json in sync
        // with the serialization outputs so older tools that ignore the root exports map
        // can resolve @relewise/client/serialization.
        input: { client: 'src/index.ts', serialization: 'src/serialization/integration.ts' },
        output: [
            {
                dir: 'dist/cjs', format: 'cjs', sourcemap: true,
                entryFileNames: entry => entry.name === 'client' ? 'relewise-client.js' : '[name].js',
                chunkFileNames: 'codec.js',
            },
            {
                dir: 'dist/esm', format: 'es', sourcemap: true,
                entryFileNames: entry => entry.name === 'client' ? 'shared.js' : '[name].js',
                chunkFileNames: 'codec.js',
                // Legacy browser default imports expect the UMD namespace. Keep it separate
                // so named imports can still discard unused clients and their contracts.
                plugins: [{
                    name: 'browser-entry',
                    generateBundle() {
                        this.emitFile({ type: 'asset', fileName: 'package.json', source: '{"type":"module"}\n' });
                        this.emitFile({
                            type: 'asset',
                            fileName: 'browser.js',
                            source: "export * from './shared.js';\nexport * as default from './shared.js';\n",
                        });
                    },
                }],
            },
        ],
        plugins: [typescript({ tsconfig: './tsconfig.json' })],
    },
    {
        input: 'src/tracker-minification.ts',
        output: [
            { file: 'dist/tracker.min.js', format: 'umd', name: 'Relewise', plugins: [terser({ compress: { passes: 2 } })] },
        ],
        plugins: [
            typescript({ tsconfig: './tsconfig.json' }),
            resolve(),
        ],
    },
];
