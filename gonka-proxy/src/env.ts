import "dotenv/config";

function str(name: string, fallback?: string): string {
  const v = process.env[name] ?? fallback;
  if (v === undefined || v === "") throw new Error(`Missing env: ${name}`);
  return v;
}

function num(name: string, fallback: number): number {
  const raw = process.env[name];
  if (!raw) return fallback;
  const n = Number(raw);
  if (Number.isNaN(n)) throw new Error(`Invalid number env: ${name}`);
  return n;
}

export const env = {
  PORT: num("PORT", 8080),
  GONKA_PRIVATE_KEY: str("GONKA_PRIVATE_KEY"),
  NODE_URL: str("NODE_URL"),
  ALLOWED_ORIGINS: (process.env.ALLOWED_ORIGINS ?? "*")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean),
};
