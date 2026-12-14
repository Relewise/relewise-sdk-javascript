/** @type {import('ts-jest/dist/types').InitialOptionsTsJest} */
module.exports = {
    preset: 'ts-jest',
    testEnvironment: 'node',
    extensionsToTreatAsEsm: ['.ts'],
    moduleDirectories: ['node_modules'],
    // Load the linked client's compiled CommonJS entries exactly as consumers do.
    transform: {
        '^.+\\.ts$': ['ts-jest', { tsconfig: { types: ['jest', 'node'] } }],
    },
};
