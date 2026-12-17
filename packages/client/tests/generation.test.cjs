const assert = require('node:assert/strict');
const test = require('node:test');
const validate = require('../tools/validate-contracts.cjs');

function inputs() {
    const schemas = {
        Result: { properties: { id: { type: 'string' } } },
        VariantResult: {
            allOf: [{ $ref: '#/components/schemas/Result' }],
            properties: {
                purchasedByUser: { allOf: [{ $ref: '#/components/schemas/VariantPurchaseInfo' }] },
                purchasedByUserCompany: { $ref: '#/components/schemas/VariantCompanyPurchaseInfo' },
            },
        },
        VariantPurchaseInfo: { properties: { mostRecentPurchasedUtc: { type: 'string', format: 'date-time' } } },
        VariantCompanyPurchaseInfo: { properties: { purchasedByParentCompany: { $ref: '#/components/schemas/VariantPurchaseInfo' } } },
    };
    const generated = {
        names: { VariantResult: '1', VariantPurchaseInfo: '2', VariantCompanyPurchaseInfo: '3' },
        contracts: {
            1: [['id', 'string'], null, ['purchasedByUser', '2'], ['purchasedByUserCompany', '3']],
            2: [['mostRecentPurchasedUtc', 'date']],
            3: [['purchasedByParentCompany', '2']],
        },
    };
    return { schemas, generated, check: () => validate({ components: { schemas } }, generated) };
}

test('matching contracts preserve inherited fields and reserved positions', () => inputs().check());

test('checks integer widths against the Swagger format', () => {
    const { schemas, generated, check } = inputs();
    for (const type of ['int32', 'int64', 'uint16', 'byte']) {
        generated.contracts[1].push([type, type]);
        schemas.VariantResult.properties[type] = { type: 'integer', format: type === 'int64' ? 'int64' : 'int32' };
    }
    check();
    schemas.VariantResult.properties.int64.format = 'int32';
    assert.throws(check, /VariantResult.int64: expected Swagger format int64/);
});

test('checks compatibility aliases against their binary destinations', () => {
    const { schemas, generated, check } = inputs();
    const channel = { $ref: '#/components/schemas/Channel' };
    Object.assign(generated.names, { User: '4', Channel: '5' });
    generated.contracts[4] = [['channel', '5']];
    generated.contracts[5] = [['name', 'string']];
    schemas.User = { properties: { channel } };
    schemas.Channel = { properties: { name: { type: 'string' } } };
    generated.contracts[1].push(['user', '4', null, 'channel'], ['orderNumber', 'string', null, 'trackingNumber']);
    const props = schemas.VariantResult.properties;
    Object.assign(props, { user: { $ref: '#/components/schemas/User' }, channel,
        orderNumber: { type: 'string' }, trackingNumber: { type: 'string' } });
    check();
    props.trackingNumber.type = 'boolean';
    assert.throws(check, /trackingNumber: Swagger has boolean, MessagePack has string/);
    props.trackingNumber.type = 'string';
    props.channel = { type: 'string' };
    assert.throws(check, /channel: Swagger has string, MessagePack has Channel/);
});

test('stale Swagger reports both missing variant models and their fields', () => {
    const { schemas, check } = inputs();
    delete schemas.VariantPurchaseInfo;
    delete schemas.VariantCompanyPurchaseInfo;
    schemas.VariantResult.properties = {};
    assert.throws(check, error => {
        for (const name of ['VariantPurchaseInfo', 'VariantCompanyPurchaseInfo', 'VariantResult.purchasedByUser', 'VariantResult.purchasedByUserCompany'])
            assert.ok(error.message.includes(name + ': missing from Swagger'));
        return true;
    });
});

test('rejects Swagger fields absent from MessagePack and incompatible types', () => {
    const { schemas, check } = inputs();
    schemas.Result.properties.future = { type: 'boolean' };
    assert.throws(check, /VariantResult.future: missing from MessagePack/);
    delete schemas.Result.properties.future;
    schemas.Result.properties.id.type = 'integer';
    assert.throws(check, /VariantResult.id: Swagger has integer, MessagePack has string/);
});

test('rejects an incorrect generator shape instead of skipping validation', () => {
    const { generated, check } = inputs();
    generated.contracts[1] = { $values: generated.contracts[1] };
    assert.throws(check, /Invalid contract for VariantResult/);
});

test('detects loss of date format even though TypeScript models it as a string', () => {
    const { schemas, check } = inputs();
    delete schemas.VariantPurchaseInfo.properties.mostRecentPurchasedUtc.format;
    assert.throws(check, /VariantPurchaseInfo.mostRecentPurchasedUtc: expected Swagger format date-time/);
});

test('checks custom formatter fields even when no ordinary model references them', () => {
    const { schemas, generated, check } = inputs();
    generated.dataTypes = ['String'];
    schemas.DataValue = { properties: {
        type: { type: 'string', enum: ['String'] }, value: {}, isCollection: { type: 'boolean' },
    } };
    schemas.Money = { properties: { amount: { type: 'number', format: 'double' }, currency: { $ref: '#/components/schemas/Currency' } } };
    schemas.Currency = { properties: { value: { type: 'string' } } };
    check();
    schemas.Money.properties.scale = { type: 'integer' };
    assert.throws(check, /Money.scale: custom formatter differs/);
});

test('a concrete match cannot conceal an unsupported Swagger alternative', () => {
    const { schemas, check } = inputs();
    schemas.VariantResult.properties.purchasedByUser = { oneOf: [
        { $ref: '#/components/schemas/VariantPurchaseInfo' },
        { $ref: '#/components/schemas/FuturePurchaseInfo' },
    ] };
    assert.throws(check, /VariantResult.purchasedByUser: unsupported or duplicate Swagger subtype FuturePurchaseInfo/);
});

test('validate concrete subclasses, including inherited slots, appended fields and discriminator tags', () => {
    const { schemas, generated, check } = inputs();
    const base = '#/components/schemas/VariantPurchaseInfo';
    const derived = '#/components/schemas/ExtendedPurchaseInfo';
    schemas.VariantPurchaseInfo.discriminator = { mapping: { Base: base, Extended: derived } };
    schemas.ExtendedPurchaseInfo = { allOf: [{ $ref: base }], properties: { language: { type: 'string' } } };
    schemas.VariantResult.properties.purchasedByUser = { oneOf: [{ $ref: base }, { $ref: derived }] };
    generated.names.ExtendedPurchaseInfo = '4';
    generated.contracts[4] = [...generated.contracts[2], null, ['language', 'string']];
    generated.concreteSubtypes = { VariantPurchaseInfo: { Base: '2', Extended: '4' } };
    check();
    schemas.ExtendedPurchaseInfo.properties.language.type = 'boolean';
    assert.throws(check, /ExtendedPurchaseInfo.language: Swagger has boolean/);
    schemas.ExtendedPurchaseInfo.properties.language.type = 'string';
    generated.contracts[4].reverse();
    assert.throws(check, /incompatible MessagePack slots in ExtendedPurchaseInfo/);
    generated.contracts[4].reverse();
    delete schemas.VariantPurchaseInfo.discriminator.mapping.Extended;
    assert.throws(check, /incompatible subtype Extended/);
});

test('rejects subtype and inline enum drift', () => {
    const { schemas, generated, check } = inputs();
    generated.names.Kind = '4';
    generated.contracts[4] = { values: { Red: 1 } };
    generated.contracts[1].push(['kind', '4']);
    schemas.VariantResult.properties.kind = { enum: ['Red', 'Blue'] };
    assert.throws(check, /kind: enum values differ/);
    schemas.VariantResult.properties.kind.enum = ['Red'];
    generated.names.Base = '5';
    generated.contracts[5] = { union: [null, ['1', 'VariantResult']] };
    schemas.Base = { discriminator: { mapping: {} } };
    assert.throws(check, /Base: incompatible subtype/);
});
