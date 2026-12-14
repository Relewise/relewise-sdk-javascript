import { Project } from 'ts-morph';
import * as fs from 'fs';
import { dirname, resolve } from 'node:path';
import { Entry } from './models/entry';
import { IngestionRequest } from './models/ingestionRequest';
import { handleClasses } from './handlers/handleClasses';
import { handleInterfaces } from './handlers/handleInterfaces';
import { handleFunctions } from './handlers/handleFunctions';
import { handleTypes } from './handlers/handleTypes';
import { handleEnums } from './handlers/handleEnums';

export function analyze(tsConfigFilePath: string, packageName: string): IngestionRequest {
    const project = new Project({ tsConfigFilePath });
    const entries: Entry[] = [];
    // Linked peers can add declarations to the project. Document only this SDK's own
    // sources and expose debugging through the public RelewiseClient methods.
    const src = project.getDirectoryOrThrow(resolve(dirname(tsConfigFilePath), 'src'));
    for (const sourceFile of src.getDescendantSourceFiles()) {
        const path = src.getRelativePathTo(sourceFile);
        if (path === 'debug.ts' || path.startsWith('serialization/')) continue;
        entries.push(...handleClasses(sourceFile));
        entries.push(...handleInterfaces(sourceFile));
        entries.push(...handleFunctions(sourceFile));
        entries.push(...handleTypes(sourceFile));
        entries.push(...handleEnums(sourceFile));
    }
    return { packageName, entries };
}

if (require.main === module) {
    const request = analyze(process.argv[2], process.argv[3]);
    fs.writeFileSync('ingestion-request.json', JSON.stringify(request, null, 2));
}
