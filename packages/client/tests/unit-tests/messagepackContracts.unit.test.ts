import ts from 'typescript';
import { contracts } from '../../src/serialization/generated/contracts';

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
    for (const [name, contract] of Object.entries(contracts)) {
        if (!Array.isArray(contract) || name === 'BinaryLevelCompatibility') continue;
        const model = models.get(name);
        if (!model) {
            missing.push(name);
            continue;
        }
        const keys = new Set(contract.map(field => field[1]));
        for (const property of checker.getPropertiesOfType(model)) {
            // Discriminators are represented by unions. Legacy aliases use JSON when supplied.
            if (property.name === '$type' || property.name === 'channel' && property.getJsDocTags().some(t => t.name === 'deprecated')
                || name === 'Order' && property.name === 'trackingNumber') continue;
            if (!keys.has(property.name)) missing.push(name + '.' + property.name);
        }
    }
    expect(missing).toEqual([]);
});
