import type { StorageFormWriteEventDetail } from "storage-form";
import type { Recorded } from "./generated-dom/recorder";

declare global {
  /** What the test pages and the tests themselves keep on the global object. */
  interface Window {
    clicked?: boolean;
    clickedTarget?: string;
    knaviRecorded?: Recorded[];
    messageTypes?: string[];
    received?: unknown[];
    spaceSeen?: boolean;
    syncSeen?: boolean;
    writes?: StorageFormWriteEventDetail[];
  }
}
