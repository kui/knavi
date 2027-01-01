- The toolbar icon now ignores two things that it used to reflect:
  - The part of the URL after `#`. With a blacklist pattern that depends on it,
    the icon can be wrong; the popup still shows whether the page matches.
  - Chrome's site access setting. The icon stays enabled on a site where you
    have not given the extension access.
