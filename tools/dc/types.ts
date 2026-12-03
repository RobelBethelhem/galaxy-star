// The parsed form of a design file (docs/design-handoff/design/*.dc.html). See HANDOFF §3 for the syntax.

/** An element (including the template tags `sc-for`, `sc-if`, `dc-import`) or a text node. */
export type DcNode = { tag: string; attrs: [name: string, value: string][]; children: DcNode[] } | string;

export type DcDocument = {
  /** File name without `.dc.html`, e.g. "Main", "CrmLeadsLight". */
  name: string;
  title: string;
  /** `<link rel="stylesheet">` hrefs in the <head>, in order (as written, e.g. "../assets/css/gs-web.css"). */
  stylesheets: string[];
  /** `<script src>` in the <head>, minus the canvas runtime (support.js). */
  scripts: string[];
  /** `<helmet>`: the Google Fonts link(s) and the page/screen <style> blocks. */
  helmet: { links: string[]; styles: string[] };
  /** The markup inside `<x-dc>`, without the helmet. */
  root: DcNode[];
  /** Source of `class Component extends DCLogic { … }`. */
  logic: string;
  /** Default prop values from the script's `data-props` (theme, motion…). */
  defaultProps: Record<string, unknown>;
  /** Design files mounted with `<dc-import name="…">`. */
  imports: string[];
};
