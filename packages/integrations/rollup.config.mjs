import resolve from '@rollup/plugin-node-resolve';
import commonjs from '@rollup/plugin-commonjs';
import typescript from '@rollup/plugin-typescript';
import json from '@rollup/plugin-json';
import pkg from './package.json' with { type: "json" };;

export default [
    // CommonJS (for Node) and ES module (for bundlers) build.
    {
        input: 'src/index.ts',
        // Keep one RelewiseClient instance and its shared configuration in the application.
        external: ['@relewise/client'],
        output: [
            { file: pkg.main, format: 'cjs', sourcemap: true },
            { file: pkg.module, format: 'es', sourcemap: true },
        ],
        plugins: [
            // Publishing installs dependencies only in integrations, even for shared codec sources.
            typescript({ tsconfig: './tsconfig.json', paths: { tslib: ['./node_modules/tslib/tslib.d.ts'] } }),
            json(),
            resolve(),
            commonjs(),
        ],
    },
];
