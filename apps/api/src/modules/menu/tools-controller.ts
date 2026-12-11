import type { FastifyReply, FastifyRequest } from "fastify";
import type { z } from "zod";

import {
  bulkMenuItemsSchema,
  bulkPriceUpdateSchema,
  generateDishPhotoSchema,
  importStockPhotoSchema,
  menuExportQuerySchema,
  menuIdSchema,
  menuImportQuerySchema,
  reorderCategoriesSchema,
  reorderMenuItemsSchema,
  stockPhotoSearchQuerySchema,
} from "@morfikos/validation";

import { getAuthContext } from "../../utils/auth-helpers.js";
import { ErrorCode } from "../../utils/error-codes.js";
import { sendError, sendSuccess } from "../../utils/response.js";
import { detectImageType, MAX_IMAGE_BYTES } from "../../utils/storage.js";
import { authorizeMenuRequest, handleMenuServiceError, sendUnexpectedError } from "./controller.js";
import {
  bulkPriceUpdate,
  bulkUpdateMenuItems,
  deleteMenuItems,
  duplicateMenuItem,
  exportMenu,
  generateDishPhoto,
  getImportTemplate,
  importMenu,
  importStockPhoto,
  reorderCategories,
  reorderMenuItems,
  searchStockPhotos,
  uploadDishPhoto,
} from "./tools-service.js";

type MenuIdRequest = FastifyRequest<{ Params: { id: string } }>;

/** Largest menu file accepted for import: 5 MB. */
const MAX_IMPORT_BYTES = 5 * 1024 * 1024;

/**
 * Parses a part of the request, sending a 400 when it's invalid.
 *
 * @param schema - The Zod schema.
 * @param value - The body, query or params.
 * @param reply - The reply.
 * @returns The parsed value, or null after an error was sent.
 */
function parseOr400<T extends z.ZodType>(schema: T, value: unknown, reply: FastifyReply): z.infer<T> | null {
  const parsed = schema.safeParse(value);

  if (!parsed.success) {
    sendError(reply, 400, parsed.error.issues[0]?.message ?? "Request validation failed", ErrorCode.VALIDATION_ERROR);
    return null;
  }

  return parsed.data;
}

/**
 * Checks the organization in the request matches the user's, and the branch
 * (if any) is one of theirs.
 *
 * @param request - The request.
 * @param reply - The reply.
 * @param organizationId - The user's organization.
 * @param data - The parsed request with organizationId / branchId.
 * @returns True when allowed (false after a 403 was sent).
 */
function checkScope(request: FastifyRequest, reply: FastifyReply, organizationId: string, data: { organizationId?: string; branchId?: string }): boolean {
  if (data.organizationId !== undefined && data.organizationId !== organizationId) {
    sendError(reply, 403, "Access denied for this organization", ErrorCode.FORBIDDEN);
    return false;
  }

  if (data.branchId !== undefined && !(getAuthContext(request)?.branchIds ?? []).includes(data.branchId)) {
    sendError(reply, 403, "Access denied for this branch", ErrorCode.FORBIDDEN);
    return false;
  }

  return true;
}

/**
 * Runs a menu tool, turning known service errors into responses.
 *
 * @param request - The request.
 * @param reply - The reply.
 * @param logMessage - Logged on unexpected errors.
 * @param run - The work; returns the reply it sent.
 * @returns The reply.
 */
async function runTool(request: FastifyRequest, reply: FastifyReply, logMessage: string, run: () => Promise<FastifyReply>) {
  try {
    return await run();
  } catch (error: unknown) {
    return handleMenuServiceError(error, reply) ?? sendUnexpectedError(request, reply, error, logMessage);
  }
}

/**
 * Reads the one uploaded file of a multipart request.
 *
 * @param request - The multipart request.
 * @param reply - The reply.
 * @param maxBytes - Largest accepted file.
 * @returns The file contents, or null after an error was sent.
 */
async function readUploadedFile(request: FastifyRequest, reply: FastifyReply, maxBytes: number): Promise<Buffer | null> {
  if (!request.isMultipart()) {
    sendError(reply, 400, "Upload the file as multipart/form-data", ErrorCode.VALIDATION_ERROR);
    return null;
  }

  try {
    const file = await request.file();

    if (!file) {
      sendError(reply, 400, "A file is required", ErrorCode.VALIDATION_ERROR);
      return null;
    }

    const buffer = await file.toBuffer();

    if (buffer.length > maxBytes) {
      sendError(reply, 413, `The file must be at most ${maxBytes / (1024 * 1024)} MB`, ErrorCode.IMAGE_TOO_LARGE);
      return null;
    }

    return buffer;
  } catch (error: unknown) {
    if (typeof error === "object" && error !== null && "code" in error && error.code === "FST_REQ_FILE_TOO_LARGE") {
      sendError(reply, 413, `The file must be at most ${maxBytes / (1024 * 1024)} MB`, ErrorCode.IMAGE_TOO_LARGE);
      return null;
    }

    throw error;
  }
}

/**
 * Saves the order of categories. PUT /api/v1/menu/categories/order
 *
 * @param request - Body: organizationId, ids.
 * @param reply - The reply.
 * @returns How many were reordered.
 */
export async function reorderCategoriesController(request: FastifyRequest, reply: FastifyReply) {
  const organizationId = authorizeMenuRequest(request, reply);
  if (!organizationId) return reply;
  const data = parseOr400(reorderCategoriesSchema, request.body, reply);
  if (!data || !checkScope(request, reply, organizationId, data)) return reply;

  return runTool(request, reply, "Failed to reorder categories", async () =>
    sendSuccess(reply, 200, "Categories reordered", await reorderCategories(organizationId, data.ids)),
  );
}

/**
 * Saves the order of dishes. PUT /api/v1/menu/items/order
 *
 * @param request - Body: organizationId, ids.
 * @param reply - The reply.
 * @returns How many were reordered.
 */
export async function reorderMenuItemsController(request: FastifyRequest, reply: FastifyReply) {
  const organizationId = authorizeMenuRequest(request, reply);
  if (!organizationId) return reply;
  const data = parseOr400(reorderMenuItemsSchema, request.body, reply);
  if (!data || !checkScope(request, reply, organizationId, data)) return reply;

  return runTool(request, reply, "Failed to reorder dishes", async () =>
    sendSuccess(reply, 200, "Dishes reordered", await reorderMenuItems(organizationId, data.ids)),
  );
}

/**
 * Deletes a dish. DELETE /api/v1/menu/items/:id
 *
 * @param request - Params: id.
 * @param reply - The reply.
 * @returns The deleted count.
 */
export async function deleteMenuItemController(request: MenuIdRequest, reply: FastifyReply) {
  const organizationId = authorizeMenuRequest(request, reply);
  if (!organizationId) return reply;
  const params = parseOr400(menuIdSchema, request.params, reply);
  if (!params) return reply;

  return runTool(request, reply, "Failed to delete dish", async () => {
    const result = await deleteMenuItems(organizationId, [params.id]);
    return result.deleted === 0
      ? sendError(reply, 404, "Menu item not found", ErrorCode.MENU_ITEM_NOT_FOUND)
      : sendSuccess(reply, 200, "Dish deleted", result);
  });
}

/**
 * Duplicates a dish. POST /api/v1/menu/items/:id/duplicate
 *
 * @param request - Params: id.
 * @param reply - The reply.
 * @returns The copy's ID and name.
 */
export async function duplicateMenuItemController(request: MenuIdRequest, reply: FastifyReply) {
  const organizationId = authorizeMenuRequest(request, reply);
  if (!organizationId) return reply;
  const params = parseOr400(menuIdSchema, request.params, reply);
  if (!params) return reply;

  return runTool(request, reply, "Failed to duplicate dish", async () => {
    const copy = await duplicateMenuItem(organizationId, params.id);
    return copy ? sendSuccess(reply, 201, "Dish duplicated", copy) : sendError(reply, 404, "Menu item not found", ErrorCode.MENU_ITEM_NOT_FOUND);
  });
}

/**
 * One action on several dishes. POST /api/v1/menu/items/bulk
 *
 * @param request - Body: organizationId, branchId, itemIds, action, price.
 * @param reply - The reply.
 * @returns How many changed.
 */
export async function bulkMenuItemsController(request: FastifyRequest, reply: FastifyReply) {
  const organizationId = authorizeMenuRequest(request, reply);
  if (!organizationId) return reply;
  const data = parseOr400(bulkMenuItemsSchema, request.body, reply);
  if (!data || !checkScope(request, reply, organizationId, data)) return reply;

  return runTool(request, reply, "Failed to update dishes", async () => sendSuccess(reply, 200, "Dishes updated", await bulkUpdateMenuItems(data)));
}

/**
 * Bulk price update. POST /api/v1/menu/items/bulk-price
 *
 * @param request - Body: organizationId, branchId, mode, value, categoryId.
 * @param reply - The reply.
 * @returns How many changed.
 */
export async function bulkPriceUpdateController(request: FastifyRequest, reply: FastifyReply) {
  const organizationId = authorizeMenuRequest(request, reply);
  if (!organizationId) return reply;
  const data = parseOr400(bulkPriceUpdateSchema, request.body, reply);
  if (!data || !checkScope(request, reply, organizationId, data)) return reply;

  return runTool(request, reply, "Failed to update prices", async () => sendSuccess(reply, 200, "Prices updated", await bulkPriceUpdate(data)));
}

/**
 * Downloads the menu as Excel or CSV. GET /api/v1/menu/export
 *
 * @param request - Query: organizationId, branchId, format.
 * @param reply - The reply.
 * @returns The file.
 */
export async function exportMenuController(request: FastifyRequest, reply: FastifyReply) {
  const organizationId = authorizeMenuRequest(request, reply);
  if (!organizationId) return reply;
  const query = parseOr400(menuExportQuerySchema, request.query, reply);
  if (!query || !checkScope(request, reply, organizationId, query)) return reply;

  return runTool(request, reply, "Failed to export menu", async () => {
    const file = await exportMenu(organizationId, query.branchId, query.format);
    const date = new Date().toISOString().slice(0, 10);

    return reply
      .header("Content-Type", file.contentType)
      .header("Content-Disposition", `attachment; filename="menu-${date}.${file.extension}"`)
      .send(file.body);
  });
}

/**
 * Downloads the import template. GET /api/v1/menu/import/template
 *
 * @param request - The request.
 * @param reply - The reply.
 * @returns The .xlsx template.
 */
export async function menuImportTemplateController(request: FastifyRequest, reply: FastifyReply) {
  const organizationId = authorizeMenuRequest(request, reply);
  if (!organizationId) return reply;

  return runTool(request, reply, "Failed to build the import template", async () =>
    reply
      .header("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
      .header("Content-Disposition", 'attachment; filename="menu-import-template.xlsx"')
      .send(await getImportTemplate()),
  );
}

/**
 * Imports dishes from Excel or CSV. POST /api/v1/menu/import (multipart)
 *
 * @param request - Query: organizationId, branchId, replaceByCode. File: the menu.
 * @param reply - The reply.
 * @returns Counts and problem rows.
 */
export async function importMenuController(request: FastifyRequest, reply: FastifyReply) {
  const organizationId = authorizeMenuRequest(request, reply);
  if (!organizationId) return reply;
  const query = parseOr400(menuImportQuerySchema, request.query, reply);
  if (!query || !checkScope(request, reply, organizationId, query)) return reply;

  return runTool(request, reply, "Failed to import menu", async () => {
    const file = await readUploadedFile(request, reply, MAX_IMPORT_BYTES);
    if (!file) return reply;
    return sendSuccess(reply, 200, "Menu imported", await importMenu(organizationId, query, file));
  });
}

/**
 * Searches free stock photos. GET /api/v1/menu/photos/search
 *
 * @param request - Query: q, page.
 * @param reply - The reply.
 * @returns Photos.
 */
export async function searchStockPhotosController(request: FastifyRequest, reply: FastifyReply) {
  const organizationId = authorizeMenuRequest(request, reply);
  if (!organizationId) return reply;
  const query = parseOr400(stockPhotoSearchQuerySchema, request.query, reply);
  if (!query) return reply;

  return runTool(request, reply, "Failed to search stock photos", async () =>
    sendSuccess(reply, 200, "Photos found", await searchStockPhotos(query.q, query.page)),
  );
}

/**
 * Saves a picked stock photo. POST /api/v1/menu/photos/stock
 *
 * @param request - Body: photoId.
 * @param reply - The reply.
 * @returns The stored photo URL.
 */
export async function importStockPhotoController(request: FastifyRequest, reply: FastifyReply) {
  const organizationId = authorizeMenuRequest(request, reply);
  if (!organizationId) return reply;
  const data = parseOr400(importStockPhotoSchema, request.body, reply);
  if (!data) return reply;

  return runTool(request, reply, "Failed to save stock photo", async () => sendSuccess(reply, 201, "Photo saved", await importStockPhoto(data.photoId)));
}

/**
 * Makes a dish photo with AI. POST /api/v1/menu/photos/generate
 *
 * @param request - Body: name, description.
 * @param reply - The reply.
 * @returns The stored photo URL.
 */
export async function generateDishPhotoController(request: FastifyRequest, reply: FastifyReply) {
  const organizationId = authorizeMenuRequest(request, reply);
  if (!organizationId) return reply;
  const data = parseOr400(generateDishPhotoSchema, request.body, reply);
  if (!data) return reply;

  return runTool(request, reply, "Failed to generate dish photo", async () =>
    sendSuccess(reply, 201, "Photo created", await generateDishPhoto(data.name, data.description)),
  );
}

/**
 * Uploads a dish photo for the gallery. POST /api/v1/menu/photos/upload (multipart)
 *
 * @param request - File: JPG, PNG or WebP up to 10 MB.
 * @param reply - The reply.
 * @returns The stored photo URL.
 */
export async function uploadDishPhotoController(request: FastifyRequest, reply: FastifyReply) {
  const organizationId = authorizeMenuRequest(request, reply);
  if (!organizationId) return reply;

  return runTool(request, reply, "Failed to upload dish photo", async () => {
    const image = await readUploadedFile(request, reply, MAX_IMAGE_BYTES);
    if (!image) return reply;
    const type = detectImageType(image);
    if (!type) return sendError(reply, 400, "The photo must be a JPG, PNG or WebP image", ErrorCode.INVALID_IMAGE);
    return sendSuccess(reply, 201, "Photo uploaded", await uploadDishPhoto(image, type.extension));
  });
}
