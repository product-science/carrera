import { GonkaOpenAI, resolveEndpoints } from "gonka-openai";
import { env } from "./env";

export async function createGonkaClient() {
  const endpoints = await resolveEndpoints({ sourceUrl: env.NODE_URL });
  return new GonkaOpenAI({ gonkaPrivateKey: env.GONKA_PRIVATE_KEY, endpoints });
}
