#!/usr/bin/env -S npx tsx

import { readFileSync, writeFileSync } from "node:fs";
import { Resvg } from "@resvg/resvg-js";

export function convertSvg(
  input: string,
  output: string,
  width?: number,
): void {
  const svg = readFileSync(input);
  const resvg = new Resvg(
    svg,
    width !== undefined && width > 0
      ? { fitTo: { mode: "width", value: width } }
      : {},
  );
  const pngData = resvg.render();
  writeFileSync(output, pngData.asPng());
}

if (import.meta.main) {
  const [input = "", output = "", width = ""] = process.argv.slice(2);
  if (input === "" || output === "") {
    console.error("Usage: convert-svg.ts <input.svg> <output.png> [width]");
    process.exit(1);
  }
  convertSvg(input, output, width === "" ? undefined : parseInt(width, 10));
}
