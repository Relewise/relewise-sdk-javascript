import ts from 'typescript';
import { search, tracking, recommendations, integrations, modelNames } from '../../src/serialization/generated/contracts';

test('binary contracts cover the public Swagger properties', () => {
    const file = 'src/models/data-contracts.ts';
    const program = ts.createProgram([file], { types: [], lib: ['lib.es5.d.ts'] });
    const checker = program.getTypeChecker();
    const models = new Map<string, ts.Type>();
    for (const statement of program.getSourceFile(file)!.statements) {
        if (ts.isInterfaceDeclaration(statement) || ts.isTypeAliasDeclaration(statement)) {
            models.set(statement.name.text, checker.getTypeAtLocation(statement));
        }
    }

    const missing: string[] = [];
    const contracts = { ...search.contracts, ...tracking.contracts, ...recommendations.contracts, ...integrations.contracts };
    for (const [id, contract] of Object.entries(contracts)) {
        const name = modelNames[id];
        if (!Array.isArray(contract) || name === 'BinaryLevelCompatibility') continue;
        const model = models.get(name);
        if (!model) {
            missing.push(name);
            continue;
        }
        const keys = new Set(contract.map(field => field?.[0]));
        for (const property of checker.getPropertiesOfType(model)) {
            // Discriminators are represented by unions. Legacy aliases use JSON when supplied.
            if (property.name === '$type' || property.name === 'channel' && property.getJsDocTags().some(t => t.name === 'deprecated')
                || name === 'Order' && property.name === 'trackingNumber') continue;
            if (!keys.has(property.name)) missing.push(name + '.' + property.name);
        }
    }
    expect(missing).toEqual([]);
});

test.each(Object.entries({ tracking, search, recommendations, integrations }))(
    '%s includes all nested contracts used by its operations',
    (client, { contracts, operations }) => {
        const missing = new Set<string>();
        const primitives = new Set(['bool', 'date', 'decimal', 'double', 'float', 'guid', 'int', 'string', 'DataValue', 'Money']);
        // The tracking-only writer omits DateTimeOffset. Revisit it if a tracking model gains a date.
        if (client === 'tracking') primitives.delete('date');
        function check(ref: string) {
            const type = ref.replace(/^(?:\[\]|\{\}|pair:)+/, '');
            if (!primitives.has(type) && !contracts[type]) missing.add(modelNames[type] ?? type);
        }
        for (const [request, response] of Object.values(operations)) {
            check(request);
            if (response) check(response);
        }
        for (const contract of Object.values(contracts)) {
            if (Array.isArray(contract)) {
                for (const field of contract) if (field) check(field[1]);
            } else if ('union' in contract) {
                for (const [subtype] of Object.values(contract.union)) check(subtype);
            }
        }
        expect([...missing]).toEqual([]);
    },
);
