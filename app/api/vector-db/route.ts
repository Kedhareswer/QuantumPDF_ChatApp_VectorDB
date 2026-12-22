import { createVectorDatabase, VectorDatabase } from "@/lib/vector-database";
import type { VectorDBConfig } from "@/lib/vector-database-types";
import { guardRoute } from "@/lib/route-guard";
import { assertPublicUrl, mustBlockPrivateNetwork } from "@/lib/private-network";
import { createHash } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";

// This file handles server-side vector database operations

// Cache for vector database instances to avoid recreation per request
// Key: hash of config, Value: { instance, lastUsed }
const vectorDBCache = new Map<string, { instance: VectorDatabase; lastUsed: number }>();
const CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutes TTL

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isVectorDBConfig(config: unknown): config is VectorDBConfig {
  if (!isRecord(config)) return false;
  return config.provider === "pinecone" || config.provider === "weaviate" || config.provider === "local";
}

/**
 * Cache key for a connection. Hashes the whole config: a partial or weak hash
 * could hand one user's database client to another.
 */
function getConfigHash(config: VectorDBConfig): string {
  const { provider, apiKey, environment, indexName, url, collection, dimension } = config;
  return createHash("sha256")
    .update(JSON.stringify([provider, apiKey, environment, indexName, url, collection, dimension]))
    .digest("hex");
}

/**
 * Get or create vector database instance with caching
 */
async function getVectorDB(config: VectorDBConfig): Promise<VectorDatabase> {
  const cacheKey = getConfigHash(config);
  const now = Date.now();
  
  // Check cache
  const cached = vectorDBCache.get(cacheKey);
  if (cached && (now - cached.lastUsed) < CACHE_TTL_MS) {
    cached.lastUsed = now;
    return cached.instance;
  }
  
  // Clean up expired entries periodically
  if (vectorDBCache.size > 10) {
    for (const [key, value] of vectorDBCache.entries()) {
      if ((now - value.lastUsed) > CACHE_TTL_MS) {
        vectorDBCache.delete(key);
      }
    }
  }
  
  // Create new instance
  const vectorDB = createVectorDatabase(config);
  await vectorDB.initialize();
  
  // Cache it
  vectorDBCache.set(cacheKey, { instance: vectorDB, lastUsed: now });
  
  return vectorDB;
}

export const runtime = "nodejs";
export const maxDuration = 60;

export async function POST(request: NextRequest) {
  const blocked = guardRoute(request, { name: "vector-db", perMinute: 240 });
  if (blocked) return NextResponse.json({ error: blocked.error }, { status: blocked.status });
  try {
    const body = await request.json();
    const { action, config, data } = body;

    if (!isVectorDBConfig(config)) {
      return NextResponse.json(
        { error: "Invalid vector database configuration" },
        { status: 400 }
      );
    }
    
    if (config.provider === "weaviate" && mustBlockPrivateNetwork()) {
      await assertPublicUrl(config.url || "localhost:8080");
    }

    // Get cached or create new vector database instance
    const vectorDB = await getVectorDB(config);
    
    let result;
    
    switch (action) {
      case "initialize":
        await vectorDB.initialize();
        result = { success: true };
        break;
        
      case "addDocuments":
        await vectorDB.addDocuments(data?.documents ?? []);
        result = { success: true };
        break;
        
      case "search":
        const searchResults = await vectorDB.search(
          data?.query,
          data?.embedding,
          data?.options
        );
        result = { success: true, results: searchResults };
        break;
        
      case "deleteDocument":
        await vectorDB.deleteDocument(data?.documentId);
        result = { success: true };
        break;
        
      case "clear":
        await vectorDB.clear();
        result = { success: true };
        break;
        
      case "testConnection":
        const isConnected = await vectorDB.testConnection();
        result = { success: true, connected: isConnected };
        break;
        
      default:
        return NextResponse.json(
          { error: "Invalid action" },
          { status: 400 }
        );
    }
    
    return NextResponse.json(result);
    
  } catch (error) {
    console.error("Vector DB API error:", error);
    const errorMessage = error instanceof Error ? error.message : "Unknown error";
    return NextResponse.json(
      { error: errorMessage },
      { status: 500 }
    );
  }
}
