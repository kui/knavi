declare module "json5" {
  // WHY: json5 does not validate the shape, so callers state it by hand.
  // oxlint-disable-next-line typescript/no-unnecessary-type-parameters
  function parse<T>(t: string): T;
  export default { parse };
}
