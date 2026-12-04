import settingsClient from "./lib/settings-client";
import { HinterContentRoot, buildHinterRouter } from "./content-root/hinter";
import { BlurerContentRoot } from "./content-root/blurer";
import { Router as ChromeMessageRouter } from "./lib/chrome-messages";
import { RectAggregatorClient } from "./content-root/rect-aggregator-client";
import { SettingsLoader } from "./lib/settings-loader";
import { readSettings } from "./lib/settings-reader";
import { isRelevantChange, readActiveArea } from "./lib/settings-change";
import { HintView } from "./content-root/hinter-view";
import BlurView from "./content-root/blurer-view";
import { printError } from "./lib/errors";

globalThis.KNAVI_FILE = "content-root";

const rectAggregator = new RectAggregatorClient();
const hinterView = new HintView();
const hinter = new HinterContentRoot(rectAggregator, hinterView);

const blurerView = new BlurView();
const blurer = new BlurerContentRoot(blurerView);

const ROOT_KEYS = ["css", "hints", "cycleKey"] as const;

const settingsLoader = new SettingsLoader(
  async () => {
    const [{ hints, cycleKey }, css] = await Promise.all([
      readSettings(["hints", "cycleKey"]),
      settingsClient.getCss(),
    ]);
    return { css, hints, cycleKey };
  },
  ({ css, hints, cycleKey }) => {
    hinterView.setCss(css);
    hinterView.setCycleKey(cycleKey);
    hinter.setup(hints);
  },
);
settingsLoader.load().catch(printError);

chrome.storage.onChanged.addListener((changes, areaName) => {
  (async () => {
    if (!(await isRelevantChange(changes, areaName, ROOT_KEYS, readActiveArea)))
      return;
    await settingsLoader.load();
  })().catch(printError);
});

chrome.runtime.onMessage.addListener(
  ChromeMessageRouter.newTabInstance()
    .add("ResponseRectsFragment", (m) =>
      rectAggregator.handleRects(m.sessionId, m.rects),
    )
    .merge(buildHinterRouter(hinter))
    .add("BlurRoot", ({ rect }) => blurer.handleBlurRoot(rect))
    .buildListener(),
);
