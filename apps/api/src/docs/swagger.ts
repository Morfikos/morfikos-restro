import fastifySwagger from "@fastify/swagger";
import fastifySwaggerUi from "@fastify/swagger-ui";
import type { FastifyInstance, RouteOptions } from "fastify";
import { z, type ZodType } from "zod";
import { authenticate } from "../middleware/authenticate.js";
import { CONTROLLER_DOCS } from "./controller-docs.generated.js";

/** Where the Swagger UI is served. */
export const DOCS_ROUTE = "/docs";

/** Readable group names for each module. */
const MODULE_TAGS: Record<string, string> = {
    auth: "Auth",
    organizations: "Organizations",
    branches: "Branches",
    users: "Staff (users)",
    roles: "Roles & permissions",
    menu: "Menu",
    tables: "Tables",
    floors: "Floors",
    orders: "Orders & table actions",
    kitchen: "Kitchen (KDS)",
    billing: "Billing & split bills",
    payments: "Payments (UPI)",
    shifts: "Shifts & expenses",
    guests: "Guests & loyalty",
    inventory: "Inventory",
    qr: "QR ordering",
    reports: "Reports",
};

/**
 * Whether the docs should be served: always in development, and in
 * production only when API_DOCS=true.
 *
 * @returns True to register the docs.
 */
export function isApiDocsEnabled(): boolean {
    return process.env.NODE_ENV !== "production" || process.env.API_DOCS === "true";
}

/**
 * Converts a Zod schema to the JSON schema Swagger shows (request shape,
 * i.e. before defaults and transforms are applied).
 *
 * @param schema - The Zod schema.
 * @returns The JSON schema, or undefined if it can't be converted.
 */
function toJsonSchema(schema: ZodType | undefined): Record<string, unknown> | undefined {
    if (!schema) return undefined;

    try {
        const { $schema: _ignored, ...json } = z.toJSONSchema(schema, {
            target: "openapi-3.0",
            io: "input",
            unrepresentable: "any",
        }) as Record<string, unknown>;

        return json;
    } catch {
        return undefined;
    }
}

/**
 * Turns "createOrderController" into "Create order", for routes without a comment.
 *
 * @param name - The controller function name.
 * @returns A readable summary.
 */
function humanize(name: string): string {
    const words = name.replace(/Controller$/, "").replace(/([a-z0-9])([A-Z])/g, "$1 $2").toLowerCase();

    return words.charAt(0).toUpperCase() + words.slice(1);
}

/**
 * Works out how a route is protected, from its preHandler.
 *
 * @param route - The route options.
 * @returns "required" (JWT), "optional" (JWT or public) or "none" (public).
 */
function authKind(route: RouteOptions): "required" | "optional" | "none" {
    const handlers = [route.preHandler].flat().filter(Boolean);

    if (handlers.includes(authenticate)) return "required";

    return handlers.length > 0 ? "optional" : "none";
}

/**
 * Serves interactive API docs (Swagger UI) at /docs, built from the
 * registered routes. Request bodies, query strings and URL params come
 * from the Zod schemas each controller already uses (see
 * controller-docs.generated.ts); they are for the docs only and don't
 * change how requests are validated. Must be registered before the routes.
 *
 * @param app - The Fastify app.
 */
export function registerApiDocs(app: FastifyInstance): void {
    app.register(fastifySwagger, {
        openapi: {
            openapi: "3.0.3",
            info: {
                title: "Morfikos Restaurant POS API",
                description:
                    "REST API for the Morfikos restaurant POS. Click **Authorize** and paste the `accessToken` from `POST /api/v1/auth/login` to try protected endpoints. Every response is `{ success, message, data }` or `{ success: false, message, code }`.",
                version: "1.0.0",
            },
            servers: [{ url: "/", description: "This server" }],
            components: {
                securitySchemes: {
                    bearerAuth: { type: "http", scheme: "bearer", bearerFormat: "JWT" },
                },
            },
            tags: Object.values(MODULE_TAGS).map((name) => ({ name })),
        },
        transform: ({ schema, url, route }) => {
            const handlerName = (route.handler as { name?: string }).name ?? "";
            const doc = CONTROLLER_DOCS[handlerName];
            const auth = authKind(route as RouteOptions);
            const body = toJsonSchema(doc?.body);
            const querystring = toJsonSchema(doc?.querystring);
            const params = toJsonSchema(doc?.params);
            // Optional auth = JWT or nothing (the empty requirement means "public").
            const security: Array<Record<string, string[]>> =
                auth === "required" ? [{ bearerAuth: [] }] : auth === "optional" ? [{ bearerAuth: [] }, {}] : [];

            return {
                url,
                schema: {
                    ...schema,
                    tags: [doc ? (MODULE_TAGS[doc.module] ?? doc.module) : "Other"],
                    summary: doc?.summary ?? (handlerName ? humanize(handlerName) : undefined),
                    ...(body && { body }),
                    ...(querystring && { querystring }),
                    ...(params && { params }),
                    security,
                },
            };
        },
    });

    app.register(fastifySwaggerUi, {
        routePrefix: DOCS_ROUTE,
        uiConfig: {
            docExpansion: "none",
            deepLinking: true,
            persistAuthorization: true,
            tryItOutEnabled: true,
            filter: true,
            displayRequestDuration: true,
        },
    });
}
