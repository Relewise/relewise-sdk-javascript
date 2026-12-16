import { integrations } from '../../src/serialization/generated/integrations';
import ts from 'typescript';
import { search, tracking, recommendations } from '../../src/serialization/generated/contracts';
import { decode, encode } from '../../src/serialization/messagepack/codec';
import { RequestWriter } from '../../src/serialization/messagepack/writer';

const { modelNames, dataValueTags }: {
    modelNames: Record<string, string>;
    dataValueTags: Record<string, number>;
} = require('./messagepack.fixtures.json');

// Use non-default values so a missing field cannot pass by returning its constructor default.
const deprecatedValues: Record<string, unknown> = {
    channel: { name: 'Web', subChannel: { name: 'Store' } },
    subChannel: 'Store',
    trackingNumber: 'Order-aBc',
    multiplyWeightBy: 1.25,
    explodedVariants: 3,
    recommendations: { take: 7 },
    excludeResultsWithoutVariant: true,
    type: 'Word',
    recommendVariant: false,
};

test('DataValue tags match the .NET formatter for every type', () => {
    for (const [type, tag] of Object.entries(dataValueTags)) {
        const value = type === 'Double' ? 0 : type === 'Boolean' ? false : null;
        const bytes = encode(tracking.contracts, 'DataValue', { type, value });
        expect({ type, tag: bytes[0] }).toEqual({ type, tag });
        expect(decode(tracking.contracts, 'DataValue', bytes)).toMatchObject({ type });
    }
});

test.each([
    ['ProductDataIntegerValueFacet', 4],
    ['ContentDataIntegerValueFacet', 8],
] as const)('preserves obsolete %s query and result tags', (name, tag) => {
    for (const [family, namespace, suffix] of [['Facet', 'Queries', ''], ['FacetResult', 'Result', 'Result']]) {
        const type = Object.keys(modelNames).find(id => modelNames[id] === family)!;
        const facet = {
            $type: `Relewise.Client.DataTypes.Search.Facets.${namespace}.${name}${suffix}, Relewise.Client`,
            key: 'Size', field: 'Data', selected: [12, 42],
        };
        const bytes = encode(search.contracts, type, facet, new RequestWriter());
        expect(bytes[1]).toBe(tag);
        expect(decode(search.contracts, type, bytes)).toMatchObject(facet);
    }
});

test('decodes variant purchases at .NET field positions 11 and 12', () => {
    const type = Object.keys(modelNames).find(id => modelNames[id] === 'VariantResult')!;
    const epoch = [0x92, 0xd6, 0xff, 0, 0, 0, 0, 0]; // DateTimeOffset at Unix epoch
    const bytes = Uint8Array.from([
        0x9d, ...Array(11).fill(0xc0),
        0x92, 0xc0, 0x91, ...epoch, // company with a purchase by its parent
        0x91, ...epoch, // user
    ]);
    const purchase = { mostRecentPurchasedUtc: '1970-01-01T00:00:00+00:00' };
    expect(decode(search.contracts, type, bytes)).toEqual({
        purchasedByUserCompany: { purchasedByParentCompany: purchase },
        purchasedByUser: purchase,
    });
});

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
        if (!Array.isArray(contract)) continue;
        const model = models.get(name);
        if (!model) {
            missing.push(name);
            continue;
        }
        const keys = new Set(contract.flatMap(field => field ? [field[0], field[3]] : []));
        for (const property of checker.getPropertiesOfType(model)) {
            // Discriminators are represented by unions. Deprecated properties must still be covered.
            if (property.name === '$type') continue;
            if (!keys.has(property.name)) missing.push(name + '.' + property.name);
            if (!property.getJsDocTags().some(t => t.name === 'deprecated')) continue;
            const value = deprecatedValues[property.name];
            expect(value).toBeDefined();
            const input = { [property.name]: value };
            const alias = contract.find(field => field?.[3] === property.name)?.[3];
            const source = alias === 'channel' ? { user: {}, ...input } : input;
            const expected = alias === 'channel' ? { user: input }
                : alias === 'trackingNumber' ? { orderNumber: value } : input;
            const bytes = encode(contracts, id, source, new RequestWriter());
            expect({ [name]: decode(contracts, id, bytes) }).toMatchObject({ [name]: expected });
        }
    }
    expect(missing).toEqual([]);
});

test.each(Object.entries({ tracking, search, recommendations, integrations }))(
    '%s includes all nested contracts used by its operations',
    (client, { contracts, operations }) => {
        const missing = new Set<string>();
        const primitives = new Set(['bool', 'date', 'decimal', 'double', 'float', 'guid', 'int32', 'int64', 'uint16', 'byte', 'string', 'DataValue', 'Money']);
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
                expect(client).not.toBe('tracking');
                for (const subtype of contract.union) if (subtype) check(subtype[0]);
            }
        }
        expect([...missing]).toEqual([]);
    },
);
