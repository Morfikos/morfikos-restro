import type { FastifyInstance } from "fastify";
import { authenticate } from "../../middleware/authenticate.js";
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
  app.post("/api/v1/menu/categories", { preHandler: authenticate }, createCategoryController);

  /**
   * Retrieves a list of menu categories.
   * GET /api/v1/menu/categories
   */
  app.get("/api/v1/menu/categories", { preHandler: authenticate }, listCategoriesController);

  /**
   * Updates an existing menu category by its ID.
   * PUT /api/v1/menu/categories/:id
   */
  app.put<MenuIdRoute>("/api/v1/menu/categories/:id", { preHandler: authenticate }, updateCategoryController);

  /**
   * Deactivates a menu category by its ID.
   * DELETE /api/v1/menu/categories/:id
   */
  app.delete<MenuIdRoute>("/api/v1/menu/categories/:id", { preHandler: authenticate }, deleteCategoryController);

  /**
   * Creates a new cuisine.
   * POST /api/v1/menu/cuisines
   */
  app.post("/api/v1/menu/cuisines", { preHandler: authenticate }, createCuisineController);

  /**
   * Retrieves a list of cuisines.
   * GET /api/v1/menu/cuisines
   */
  app.get("/api/v1/menu/cuisines", { preHandler: authenticate }, listCuisinesController);

  /**
   * Updates an existing cuisine by its ID.
   * PUT /api/v1/menu/cuisines/:id
   */
  app.put<MenuIdRoute>("/api/v1/menu/cuisines/:id", { preHandler: authenticate }, updateCuisineController);

  /**
   * Deactivates a cuisine by its ID.
   * DELETE /api/v1/menu/cuisines/:id
   */
  app.delete<MenuIdRoute>("/api/v1/menu/cuisines/:id", { preHandler: authenticate }, deleteCuisineController);

  /**
   * Creates a new menu item.
   * POST /api/v1/menu/items
   */
  app.post("/api/v1/menu/items", { preHandler: authenticate }, createMenuItemController);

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
  app.put<MenuIdRoute>("/api/v1/menu/items/:id", { preHandler: authenticate }, updateMenuItemController);

  /**
   * Uploads the dish photo (multipart/form-data).
   * POST /api/v1/menu/items/:id/image
   */
  app.post<MenuIdRoute>("/api/v1/menu/items/:id/image", { preHandler: authenticate }, uploadMenuItemImageController);

  /**
   * Sets a menu item's price and availability for a branch.
   * PUT /api/v1/branches/:branchId/menu-items/:itemId
   */
  app.put<BranchMenuItemRoute>(
    "/api/v1/branches/:branchId/menu-items/:itemId",
    { preHandler: authenticate },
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
  app.put("/api/v1/menu/categories/order", { preHandler: authenticate }, reorderCategoriesController);

  /**
   * Saves the order dishes are shown in.
   * PUT /api/v1/menu/items/order
   */
  app.put("/api/v1/menu/items/order", { preHandler: authenticate }, reorderMenuItemsController);

  /**
   * Applies one action (show, hide, sold out, in stock, feature, price, delete) to several dishes.
   * POST /api/v1/menu/items/bulk
   */
  app.post("/api/v1/menu/items/bulk", { preHandler: authenticate }, bulkMenuItemsController);

  /**
   * Changes prices of every dish, or one category, by a percent or amount.
   * POST /api/v1/menu/items/bulk-price
   */
  app.post("/api/v1/menu/items/bulk-price", { preHandler: authenticate }, bulkPriceUpdateController);

  /**
   * Deletes a dish. Past orders keep their history.
   * DELETE /api/v1/menu/items/:id
   */
  app.delete<MenuIdRoute>("/api/v1/menu/items/:id", { preHandler: authenticate }, deleteMenuItemController);

  /**
   * Duplicates a dish with its photos, portions, add-ons and prices.
   * POST /api/v1/menu/items/:id/duplicate
   */
  app.post<MenuIdRoute>("/api/v1/menu/items/:id/duplicate", { preHandler: authenticate }, duplicateMenuItemController);

  /**
   * Downloads the menu as Excel or CSV.
   * GET /api/v1/menu/export?organizationId=&branchId=&format=excel|csv
   */
  app.get("/api/v1/menu/export", { preHandler: authenticate }, exportMenuController);

  /**
   * Downloads the Excel template for importing a menu.
   * GET /api/v1/menu/import/template
   */
  app.get("/api/v1/menu/import/template", { preHandler: authenticate }, menuImportTemplateController);

  /**
   * Imports dishes from an Excel or CSV file (multipart).
   * POST /api/v1/menu/import?organizationId=&branchId=&replaceByCode=true
   */
  app.post("/api/v1/menu/import", { preHandler: authenticate }, importMenuController);

  /**
   * Searches free (CC0 / public domain) stock photos.
   * GET /api/v1/menu/photos/search?q=
   */
  app.get("/api/v1/menu/photos/search", { preHandler: authenticate }, searchStockPhotosController);

  /**
   * Saves a picked stock photo to storage.
   * POST /api/v1/menu/photos/stock
   */
  app.post("/api/v1/menu/photos/stock", { preHandler: authenticate }, importStockPhotoController);

  /**
   * Makes a dish photo with AI from its name and description.
   * POST /api/v1/menu/photos/generate
   */
  app.post("/api/v1/menu/photos/generate", { preHandler: authenticate }, generateDishPhotoController);

  /**
   * Uploads a dish photo for the gallery (multipart).
   * POST /api/v1/menu/photos/upload
   */
  app.post("/api/v1/menu/photos/upload", { preHandler: authenticate }, uploadDishPhotoController);

}
