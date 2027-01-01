- Fix a page's `::backdrop` styles, such as `backdrop-filter: blur(4px)`,
  applying to the whole page while hints are shown.
  - The `:host::backdrop` rule is no longer needed in the "CSS" setting, and you
    can remove it. To show a backdrop of your own, add
    `display: block !important` to that rule.
