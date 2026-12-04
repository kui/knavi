- Fix a hold hint session ending as if the Magic Key had been released, which
  ran the action, when a change to the Magic Key or another key setting
  finished loading just as the session started. Key settings now wait for the
  session to end.
