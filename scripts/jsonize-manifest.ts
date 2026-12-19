#!/usr/bin/env -S npx tsx

import manifest from "../src/manifest";
import { readPackageJson } from "./package-json";

export function jsonizeManifest(): string {
  return JSON.stringify(manifest(readPackageJson()), null, 2);
}

if (import.meta.main) {
  console.log(jsonizeManifest());
}
