type EnvironmentReader = (name: string) => string | undefined;

// The optional reader keeps the same validation available to isolated tests.
export function requiredEnv(
  name: string,
  read: EnvironmentReader = (key) => Deno.env.get(key),
): string {
  const value = read(name)?.trim();
  if (!value) throw new Error(`missing_${name.toLowerCase()}`);
  return value;
}
