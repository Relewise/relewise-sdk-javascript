const config = require('../eslint.shared.js');

module.exports = config(require('@typescript-eslint/parser'), ['src/models/data-contracts.ts']);
