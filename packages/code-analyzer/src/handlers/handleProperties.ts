import { GetAccessorDeclaration, Node, PropertyDeclaration, PropertySignature, Scope, Type, TypeNode } from 'ts-morph';
import { Property } from '../models/property';
import { findTypeDependencies, getBaseType } from './handleTypes';

// Resolving an optional union can erase its named alias. Prefer the declaration when
// it points to one type, retaining the existing inference for generic containers.
function propertyBaseType(type: Type, declaration?: TypeNode): string {
    const inferred = getBaseType(type);
    if (inferred) return inferred;
    const dependencies = findTypeDependencies(declaration);
    return dependencies.length === 1 ? dependencies[0] : 'unknown';
}

export function handleProperties(properties: (PropertyDeclaration | GetAccessorDeclaration)[]): Property[] {
    return properties.flatMap(p => { 
        const scope = p.getScope();

        if (scope === Scope.Private || scope === Scope.Protected) {
            return [];
        }

        if (Node.isGetAccessorDeclaration(p)) {
            const type = p.getReturnType();
            return {
                name: p.getName(),
                type: p.getReturnTypeNode()?.getText() ?? type.getText(),
                docs: p.getJsDocs()[0]?.getText(),
                nullable: type.isNullable(),
                baseType: propertyBaseType(type, p.getReturnTypeNode()),
            };
        }

        const typeNode = p.getTypeNode();

        // When working with enums we don't have a typeNode
        const type = typeNode ? typeNode.getText() : p.getType().getSymbol()?.getName();

        const initializer = p.getInitializer();
        const defaultValue = initializer?.getText();

        return {
            name: p.getName(),
            type: type || 'unknown',
            docs: p.getJsDocs()[0]?.getText(),
            nullable: p.hasQuestionToken(),
            defaultValue: defaultValue,
            baseType: propertyBaseType(p.getType(), typeNode),
        };
    });
}

export function handlePropertySignatures(properties: PropertySignature[]): Property[] {
    return properties.flatMap(p => { 
        const typeNode = p.getTypeNode();
        if (!typeNode) {
            return [];
        } 
    
        const initializer = p.getInitializer();
        const defaultValue = initializer?.getText();

        return {
            name: p.getName(),
            type: typeNode.getText(),
            docs: p.getJsDocs()[0]?.getText(),
            nullable: p.hasQuestionToken(),
            defaultValue: defaultValue,
            baseType: propertyBaseType(p.getType(), typeNode),
        };
    });
}
