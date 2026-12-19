#!/usr/bin/env -S npx tsx

import { readPackageJson } from "./package-json";

export function version(): string {
  return readPackageJson().version;
}

if (import.meta.main) {
  console.log(version());
}
