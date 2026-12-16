// Compare the public fields of reachable MessagePack models. Private binary slots
// have no JSON name. Swagger describes enums inline and inherited fields via allOf.
module.exports = function validateContracts(swagger, { names, contracts, dataTypes }) {
    const schemas = new Map(Object.entries(swagger.components.schemas).map(([name, schema]) => [name.replaceAll('`', ''), schema]));
    const models = Object.fromEntries(Object.entries(names).map(([name, id]) => [id, name]));
    const errors = new Set();
    const ref = value => value?.$ref?.split('/').pop().replaceAll('`', '');
    function properties(schema) {
        const result = {};
        for (const base of schema.allOf ?? []) {
            const parent = schemas.get(ref(base)) ?? base;
            if (ref(base) && parent === base) errors.add('Unknown Swagger base ' + ref(base));
            Object.assign(result, properties(parent));
        }
        return Object.assign(result, schema.properties);
    }
    const primitives = { string: 'string', guid: 'string', date: 'string', bool: 'boolean', int: 'integer',
        float: 'number', double: 'number', decimal: 'number' };
    function compare(path, type, field) {
        if (type.startsWith('[]') && field.type === 'array' && field.items) return compare(path + '[]', type.slice(2), field.items);
        if (type.startsWith('{}') && field.type === 'object' && typeof field.additionalProperties === 'object')
            return compare(path + '{}', type.slice(2), field.additionalProperties);
        const contract = contracts[type];
        if (type.startsWith('pair:')) {
            const pair = schemas.get(ref(field))?.properties;
            if (pair?.key?.type !== 'string' || !pair.value) errors.add(path + ': expected a string key/value pair');
            else compare(path + '.value', type.slice(5), pair.value);
            return;
        }
        if (field.oneOf && contract?.union) {
            const variants = new Set(contract.union.filter(Boolean).map(([id]) => models[id]));
            if (field.oneOf.length !== variants.size || field.oneOf.some(item => !variants.has(ref(item))))
                errors.add(path + ': Swagger and MessagePack subtypes differ');
            return;
        }
        if (contract && !Array.isArray(contract) && contract.values) {
            const values = Object.keys(contract.values);
            if (!field.enum || values.length !== field.enum.length || field.enum.some(v => !Object.hasOwn(contract.values, v)))
                errors.add(path + ': enum values differ');
            return;
        }
        const expected = models[type] ?? primitives[type] ?? type;
        // A non-union field is serialized using its declared concrete type.
        if (Array.isArray(contract) && field.oneOf?.some(item => ref(item) === expected)) return;
        const actual = ref(field) ?? ref(field.allOf?.[0]) ?? field.type;
        if (expected !== actual) errors.add(path + ': Swagger has ' + actual + ', MessagePack has ' + expected);
        const format = { date: 'date-time', guid: 'uuid', float: 'float', double: 'double', decimal: 'double' }[type];
        if (format && field.format !== format) errors.add(path + ': expected Swagger format ' + format);
    }
    // Custom formatters bypass the generated field tables but still have a public JSON shape.
    if (dataTypes) {
        const custom = {
            Money: { amount: 'decimal', currency: 'Currency' },
            Currency: { value: 'string' },
            DataValue: { type: 'string', isCollection: 'bool', value: null },
        };
        for (const [name, shape] of Object.entries(custom)) {
            const props = schemas.get(name)?.properties ?? {};
            for (const key of new Set([...Object.keys(shape), ...Object.keys(props)])) {
                if (!Object.hasOwn(shape, key) || !props[key]) errors.add(name + '.' + key + ': custom formatter differs');
                else if (shape[key]) compare(name + '.' + key, shape[key], props[key]);
            }
        }
        const values = schemas.get('DataValue')?.properties?.type?.enum ?? [];
        if (values.length !== dataTypes.length || dataTypes.some(t => !values.includes(t))) errors.add('DataValue.type: enum values differ');
    }
    for (const [id, contract] of Object.entries(contracts)) {
        const name = models[id];
        if (!Array.isArray(contract) && !contract.values && !contract.union) throw new Error('Invalid contract for ' + name);
        if (!Array.isArray(contract) && contract.values) continue;
        const schema = schemas.get(name);
        if (!schema) {
            errors.add(name + ': missing from Swagger');
            continue;
        }
        if (contract.union) {
            const mapping = schema.discriminator?.mapping ?? {};
            const tags = new Map(contract.union.filter(Boolean).map(([type, suffix]) =>
                ['Relewise.Client.' + suffix + ', Relewise.Client', models[type]]));
            for (const key of new Set([...Object.keys(mapping), ...tags.keys()])) {
                if (tags.get(key) !== ref({ $ref: mapping[key] })) errors.add(name + ': incompatible subtype ' + key);
            }
            continue;
        }
        const props = properties(schema);
        const fields = new Set(['$type']);
        for (const field of contract) {
            if (!field?.[0]) continue;
            const [key, type, , alias] = field;
            fields.add(key);
            if (alias) {
                fields.add(alias);
                if (!props[alias]) errors.add(name + '.' + alias + ': missing alias from Swagger');
            }
            if (!props[key]) errors.add(name + '.' + key + ': missing from Swagger');
            else compare(name + '.' + key, type, props[key]);
        }
        for (const key of Object.keys(props)) {
            if (!fields.has(key)) errors.add(name + '.' + key + ': missing from MessagePack');
        }
    }
    if (errors.size) throw new Error([...errors].join('\n'));
};
