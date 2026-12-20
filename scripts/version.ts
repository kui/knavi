#!/usr/bin/env -S npx tsx

import pkg from "../package.json" with { type: "json" };

export function version(): string {
  return pkg.version;
}

if (import.meta.main) {
  console.log(version());
}
