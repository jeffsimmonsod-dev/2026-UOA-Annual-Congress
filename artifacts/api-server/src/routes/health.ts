import { Router, type IRouter, type Request, type Response } from "express";
import { HealthCheckResponse } from "@workspace/api-zod";
import { pool } from "../lib/db";

const router: IRouter = Router();

router.get("/healthz", async (_req: Request, res: Response) => {
  try {
    await pool.query("SELECT 1");
    const data = HealthCheckResponse.parse({ status: "ok" });
    res.json(data);
  } catch {
    res.status(503).json({ status: "error", message: "Database unavailable" });
  }
});

/*
 * Light check that the server process is up, WITHOUT touching the database.
 * Render's health check calls this every few seconds; /api/healthz would keep
 * the (sleeping, free-plan) Neon database awake all month. /api/healthz still
 * checks the database and is what people and scripts use.
 */
router.get("/livez", (_req: Request, res: Response) => {
  res.json({ status: "ok" });
});

export default router;
