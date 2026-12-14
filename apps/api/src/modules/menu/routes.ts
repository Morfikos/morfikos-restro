import type { FastifyInstance } from "fastify";
import { createPrismaClient } from "@morfikos/database";
import { authenticate } from "../../middleware/authenticate.js";
import { requireStaffPermission } from "../staff/guard.js";
import {
  createCategoryController,
  listCategoriesController,
  updateCategoryController,
  deleteCategoryController,
  createCuisineController,
  listCuisinesController,
  updateCuisineController,
  deleteCuisineController,
  createMenuItemController,
  listMenuItemsController,
  getMenuItemController,
  updateMenuItemController,
  upsertBranchMenuItemController,
  uploadMenuItemImageController,
  getPublicMenuController,
  getPublicBranchMenuController,
} from "./controller.js";
import {
  bulkMenuItemsController,
  bulkPriceUpdateController,
  deleteMenuItemController,
  duplicateMenuItemController,
  exportMenuController,
  generateDishPhotoController,
  importMenuController,
  importStockPhotoController,
  menuImportTemplateController,
  reorderCategoriesController,
  reorderMenuItemsController,
  searchStockPhotosController,
  uploadDishPhotoController,
} from "./tools-controller.js";

type MenuIdRoute = { Params: { id: string } };

/** Editing the menu needs the role's "Edit menu and prices" permission. */
const editGuard = requireStaffPermission("staff.menu.edit");

/** Exports need "Export data". */
const exportGuard = requireStaffPermission("staff.data.export");

/** Bulk sold-out / back-in-stock needs "Mark items sold out"; other bulk actions need "Edit menu". */
const bulkGuard = requireStaffPermission((request) => {
  const action = (request.body as { action?: string } | undefined)?.action;
  return action === "sold_out" || action === "in_stock" ? "staff.menu.sold_out" : "staff.menu.edit";
});

/**
 * Per-outlet dish settings: changing only availability needs "Mark items
 * sold out"; changing prices or limits needs "Edit menu and prices".
 */
const branchItemGuard = requireStaffPermission(async (request) => {
  const { branchId, itemId } = request.params as { branchId: string; itemId: string };
  const body = (request.body ?? {}) as Record<string, unknown>;
  const current = await guardPrisma.branchMenuItem.findFirst({
    where: { branchId, menuItemId: itemId },
    select: { price: true, costPrice: true, comparePrice: true, deliveryPrice: true, maxQuantityPerOrder: true },
  });
  if (!current) return "staff.menu.edit";
  const same = (key: keyof typeof current) =>
    body[key] === undefined || (body[key] === null ? current[key] === null : current[key] !== null && Number(current[key]) === Number(body[key]));
  const onlyAvailability = same("price") && same("costPrice") && same("comparePrice") && same("deliveryPrice") && same("maxQuantityPerOrder");
  return onlyAvailability ? "staff.menu.sold_out" : "staff.menu.edit";
});
const guardPrisma = createPrismaClient();

type BranchMenuItemRoute = { Params: { branchId: string; itemId: string } };
type PublicMenuRoute = { Params: { qrCode: string } };

/**
 * Registers all menu-related API routes (categories, cuisines, menu items
 * and the public QR menu).
 *
 * @param app - Fastify application instance.
 */
export async function menuRoutes(app: FastifyInstance) {
  /**
   * Creates a new menu category.
   * POST /api/v1/menu/categories
   */
  app.post("/api/v1/menu/categories", { preHandler: [authenticate, editGuard] }, createCategoryController);

  /**
   * Retrieves a list of menu categories.
   * GET /api/v1/menu/categories
   */
  app.get("/api/v1/menu/categories", { preHandler: authenticate }, listCategoriesController);

  /**
   * Updates an existing menu category by its ID.
   * PUT /api/v1/menu/categories/:id
   */
  app.put<MenuIdRoute>("/api/v1/menu/categories/:id", { preHandler: [authenticate, editGuard] }, updateCategoryController);

  /**
   * Deactivates a menu category by its ID.
   * DELETE /api/v1/menu/categories/:id
   */
  app.delete<MenuIdRoute>("/api/v1/menu/categories/:id", { preHandler: [authenticate, editGuard] }, deleteCategoryController);

  /**
   * Creates a new cuisine.
   * POST /api/v1/menu/cuisines
   */
  app.post("/api/v1/menu/cuisines", { preHandler: [authenticate, editGuard] }, createCuisineController);

  /**
   * Retrieves a list of cuisines.
   * GET /api/v1/menu/cuisines
   */
  app.get("/api/v1/menu/cuisines", { preHandler: authenticate }, listCuisinesController);

  /**
   * Updates an existing cuisine by its ID.
   * PUT /api/v1/menu/cuisines/:id
   */
  app.put<MenuIdRoute>("/api/v1/menu/cuisines/:id", { preHandler: [authenticate, editGuard] }, updateCuisineController);

  /**
   * Deactivates a cuisine by its ID.
   * DELETE /api/v1/menu/cuisines/:id
   */
  app.delete<MenuIdRoute>("/api/v1/menu/cuisines/:id", { preHandler: [authenticate, editGuard] }, deleteCuisineController);

  /**
   * Creates a new menu item.
   * POST /api/v1/menu/items
   */
  app.post("/api/v1/menu/items", { preHandler: [authenticate, editGuard] }, createMenuItemController);

  /**
   * Retrieves a list of menu items, optionally with a branch's prices.
   * GET /api/v1/menu/items?branchId=&categoryId=&isActive=&limit=&offset=
   */
  app.get("/api/v1/menu/items", { preHandler: authenticate }, listMenuItemsController);

  /**
   * Retrieves a menu item with its branch prices.
   * GET /api/v1/menu/items/:id
   */
  app.get<MenuIdRoute>("/api/v1/menu/items/:id", { preHandler: authenticate }, getMenuItemController);

  /**
   * Updates an existing menu item by its ID.
   * PUT /api/v1/menu/items/:id
   */
  app.put<MenuIdRoute>("/api/v1/menu/items/:id", { preHandler: [authenticate, editGuard] }, updateMenuItemController);

  /**
   * Uploads the dish photo (multipart/form-data).
   * POST /api/v1/menu/items/:id/image
   */
  app.post<MenuIdRoute>("/api/v1/menu/items/:id/image", { preHandler: [authenticate, editGuard] }, uploadMenuItemImageController);

  /**
   * Sets a menu item's price and availability for a branch.
   * PUT /api/v1/branches/:branchId/menu-items/:itemId
   */
  app.put<BranchMenuItemRoute>(
    "/api/v1/branches/:branchId/menu-items/:itemId",
    { preHandler: [authenticate, branchItemGuard] },
    upsertBranchMenuItemController,
  );

  /**
   * Retrieves the guest menu for a table QR code. Public, no login.
   * GET /api/v1/public/t/:qrCode/menu
   */
  app.get<PublicMenuRoute>("/api/v1/public/t/:qrCode/menu", getPublicMenuController);

  /**
   * Retrieves a branch's read-only menu for its main menu QR. Public, no login.
   * GET /api/v1/public/b/:branchId/menu
   */
  app.get<{ Params: { branchId: string } }>("/api/v1/public/b/:branchId/menu", getPublicBranchMenuController);

  /**
   * Saves the order categories are shown in.
   * PUT /api/v1/menu/categories/order
   */
  app.put("/api/v1/menu/categories/order", { preHandler: [authenticate, editGuard] }, reorderCategoriesController);

  /**
   * Saves the order dishes are shown in.
   * PUT /api/v1/menu/items/order
   */
  app.put("/api/v1/menu/items/order", { preHandler: [authenticate, editGuard] }, reorderMenuItemsController);

  /**
   * Applies one action (show, hide, sold out, in stock, feature, price, delete) to several dishes.
   * POST /api/v1/menu/items/bulk
   */
  app.post("/api/v1/menu/items/bulk", { preHandler: [authenticate, bulkGuard] }, bulkMenuItemsController);

  /**
   * Changes prices of every dish, or one category, by a percent or amount.
   * POST /api/v1/menu/items/bulk-price
   */
  app.post("/api/v1/menu/items/bulk-price", { preHandler: [authenticate, editGuard] }, bulkPriceUpdateController);

  /**
   * Deletes a dish. Past orders keep their history.
   * DELETE /api/v1/menu/items/:id
   */
  app.delete<MenuIdRoute>("/api/v1/menu/items/:id", { preHandler: [authenticate, editGuard] }, deleteMenuItemController);

  /**
   * Duplicates a dish with its photos, portions, add-ons and prices.
   * POST /api/v1/menu/items/:id/duplicate
   */
  app.post<MenuIdRoute>("/api/v1/menu/items/:id/duplicate", { preHandler: [authenticate, editGuard] }, duplicateMenuItemController);

  /**
   * Downloads the menu as Excel or CSV.
   * GET /api/v1/menu/export?organizationId=&branchId=&format=excel|csv
   */
  app.get("/api/v1/menu/export", { preHandler: [authenticate, exportGuard] }, exportMenuController);

  /**
   * Downloads the Excel template for importing a menu.
   * GET /api/v1/menu/import/template
   */
  app.get("/api/v1/menu/import/template", { preHandler: authenticate }, menuImportTemplateController);

  /**
   * Imports dishes from an Excel or CSV file (multipart).
   * POST /api/v1/menu/import?organizationId=&branchId=&replaceByCode=true
   */
  app.post("/api/v1/menu/import", { preHandler: [authenticate, editGuard] }, importMenuController);

  /**
   * Searches free (CC0 / public domain) stock photos.
   * GET /api/v1/menu/photos/search?q=
   */
  app.get("/api/v1/menu/photos/search", { preHandler: authenticate }, searchStockPhotosController);

  /**
   * Saves a picked stock photo to storage.
   * POST /api/v1/menu/photos/stock
   */
  app.post("/api/v1/menu/photos/stock", { preHandler: [authenticate, editGuard] }, importStockPhotoController);

  /**
   * Makes a dish photo with AI from its name and description.
   * POST /api/v1/menu/photos/generate
   */
  app.post("/api/v1/menu/photos/generate", { preHandler: [authenticate, editGuard] }, generateDishPhotoController);

  /**
   * Uploads a dish photo for the gallery (multipart).
   * POST /api/v1/menu/photos/upload
   */
  app.post("/api/v1/menu/photos/upload", { preHandler: [authenticate, editGuard] }, uploadDishPhotoController);

}
