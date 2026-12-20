#!/usr/bin/env -S npx tsx

import pkg from "../package.json" with { type: "json" };
import manifest from "../src/manifest";

export function jsonizeManifest(): string {
  return JSON.stringify(manifest(pkg), null, 2);
}

if (import.meta.main) {
  console.log(jsonizeManifest());
}
