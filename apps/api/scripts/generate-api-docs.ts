/**
 * Generates src/docs/controller-docs.generated.ts for the Swagger docs.
 *
 * It reads every module's controller.ts to find which Zod schema each
 * controller parses from request.body / request.query / request.params,
 * and every routes.ts to take the first line of the JSDoc comment above
 * each route as its summary. Run it again after adding or changing routes:
 *
 *   pnpm --filter @morfikos/api docs:generate
 */
import { readdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const apiRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const modulesDir = join(apiRoot, "src", "modules");
const validationDir = join(apiRoot, "..", "..", "packages", "validation", "src");
const outputFile = join(apiRoot, "src", "docs", "controller-docs.generated.ts");

type Part = "body" | "querystring" | "params";

interface ControllerDoc {
    module: string;
    summary?: string;
    body?: string;
    querystring?: string;
    params?: string;
}

/** Schemas exported by @morfikos/validation (only these can be imported). */
const exportedSchemas = new Set<string>();

for (const file of readdirSync(validationDir)) {
    if (!file.endsWith(".ts")) continue;
    const source = readFileSync(join(validationDir, file), "utf8");

    for (const match of source.matchAll(/export const (\w+Schema)\b/g)) {
        exportedSchemas.add(match[1]!);
    }
}

const REQUEST_PART: Record<string, Part> = { body: "body", query: "querystring", params: "params" };

/**
 * Finds the schemas a block of controller code parses.
 *
 * @param code - The controller function's source.
 * @returns The schema name per request part.
 */
function findSchemas(code: string): Partial<Record<Part, string>> {
    const found: Partial<Record<Part, string>> = {};

    for (const match of code.matchAll(/(\w+Schema)\.safeParse\(\s*request\.(body|query|params)/g)) {
        found[REQUEST_PART[match[2]!]!] ??= match[1]!;
    }

    // Report controllers pass their query schema to a shared runner.
    const querySchema = code.match(/querySchema:\s*(\w+Schema)/);
    if (querySchema) found.querystring ??= querySchema[1]!;

    if (/runBranchReport\(/.test(code)) found.params ??= "reportBranchParamsSchema";

    return found;
}

const docs = new Map<string, ControllerDoc>();

for (const moduleName of readdirSync(modulesDir)) {
    const moduleDir = join(modulesDir, moduleName);
    const controllerFile = join(moduleDir, "controller.ts");

    if (!existsSync(controllerFile)) continue;

    const source = readFileSync(controllerFile, "utf8");
    // Split the file into top-level declarations.
    const blocks = source.split(/\n(?=(?:export )?(?:async )?(?:function|const) \w+)/);
    const functionSchemas = new Map<string, Partial<Record<Part, string>>>();

    for (const block of blocks) {
        const fn = block.match(/^(?:export )?(?:async )?function (\w+)/);
        if (fn) functionSchemas.set(fn[1]!, findSchemas(block));
    }

    for (const block of blocks) {
        const exportedFn = block.match(/^export (?:async )?function (\w+Controller)\b/);
        const exportedConst = block.match(/^export const (\w+Controller)\s*=\s*(\w+)\(/);

        if (exportedFn) {
            // A thin controller may delegate to a shared helper in the same file.
            const helper = [...functionSchemas.keys()].find(
                (name) => name !== exportedFn[1] && new RegExp(`\\b${name}\\(request`).test(block),
            );
            docs.set(exportedFn[1]!, {
                module: moduleName,
                ...(helper ? functionSchemas.get(helper) : {}),
                ...functionSchemas.get(exportedFn[1]!),
            });
        } else if (exportedConst) {
            docs.set(exportedConst[1]!, { module: moduleName, ...functionSchemas.get(exportedConst[2]!) });
        }
    }

    // Summaries: first line of the JSDoc above each route registration.
    const routesFile = ["routes.ts", "route.ts"].map((name) => join(moduleDir, name)).find(existsSync);

    if (routesFile) {
        const routes = readFileSync(routesFile, "utf8");

        // The comment body must not contain "*/", so a match never spans two comments.
        for (const match of routes.matchAll(/\/\*\*((?:(?!\*\/)[\s\S])*)\*\/\s*app\.(?:get|post|put|patch|delete)(?:<[^>]*>)?\(([\s\S]*?)\);/g)) {
            const controller = match[2]!.match(/(\w+Controller)\s*,?\s*$/)?.[1];
            const summary = match[1]!
                .split("\n")
                .map((line) => line.replace(/^\s*\*\s?/, "").trim())
                .find((line) => line && !/^(GET|POST|PUT|PATCH|DELETE) \//.test(line));

            if (controller && summary && docs.has(controller)) {
                docs.get(controller)!.summary = summary;
            }
        }
    }
}

const lines: string[] = [];
const used = new Set<string>();

for (const [name, doc] of [...docs.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    const parts = (["body", "querystring", "params"] as Part[])
        .filter((part) => doc[part] && exportedSchemas.has(doc[part]!))
        .map((part) => {
            used.add(doc[part]!);
            return `${part}: ${doc[part]}`;
        });

    const summary = doc.summary ? `summary: ${JSON.stringify(doc.summary)}, ` : "";
    lines.push(`    ${name}: { module: ${JSON.stringify(doc.module)}, ${summary}${parts.join(", ")} },`);
}

const output = `// GENERATED by scripts/generate-api-docs.ts — do not edit by hand.
// Re-run: pnpm --filter @morfikos/api docs:generate
import type { ZodType } from "zod";
import {
${[...used].sort().map((name) => `    ${name},`).join("\n")}
} from "@morfikos/validation";

/** Docs for one controller: its module, summary and the Zod schemas it parses. */
export interface ControllerDoc {
    module: string;
    summary?: string;
    body?: ZodType;
    querystring?: ZodType;
    params?: ZodType;
}

/** Keyed by controller function name. */
export const CONTROLLER_DOCS: Record<string, ControllerDoc> = {
${lines.join("\n")}
};
`;

writeFileSync(outputFile, output);
console.log(`Documented ${docs.size} controllers using ${used.size} schemas → ${outputFile}`);
