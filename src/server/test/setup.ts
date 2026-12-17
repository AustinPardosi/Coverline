import { afterAll } from "vitest";
import { pool } from "@/server/db/client";

afterAll(() => pool.end());
