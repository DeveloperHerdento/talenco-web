import "server-only";

import { Redis } from "@upstash/redis";
import { env } from "@/lib/env";

const isDev = process.env.NODE_ENV === "development";

export const redis = isDev
  ? null
  : new Redis({ url: env.upstashRedisUrl, token: env.upstashRedisToken });
