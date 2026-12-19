import { readFileSync } from "node:fs";
import type { Pkg } from "../types/npm";

const FIELDS = ["name", "version", "description", "author"] as const;

function isPkg(value: unknown): value is Pkg {
  return (
    typeof value === "object" &&
    value !== null &&
    FIELDS.every((f) => typeof Reflect.get(value, f) === "string")
  );
}

export function readPackageJson(): Pkg {
  const pkg: unknown = JSON.parse(
    readFileSync(new URL("../package.json", import.meta.url), "utf8"),
  );
  if (!isPkg(pkg))
    throw new Error(`package.json needs the strings ${FIELDS.join(", ")}`);
  return pkg;
}
