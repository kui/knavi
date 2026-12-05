- Fix later toolbar icon updates possibly using the previous storage area's
  blacklist when "Settings Storage" is switched between `sync` and `local` while
  the extension is still reading the previous selection. The icon already shown
  can stay out of date until it is next updated
  ([#256](https://github.com/kui/knavi/issues/256)).
