export type ControlIconName = "close" | "collapse" | "expand" | "plus" | "minus" | "reset" | "garden" | "up" | "down" | "left" | "right";

// Integer, square-ended steps keep window and walking controls in the cottage's pixel language.
const paths: Record<ControlIconName, string> = {
  close: "M5 5h3v3h3v3h2V8h3V5h3v3h-3v3h-3v2h3v3h3v3h-3v-3h-3v-3h-2v3H8v3H5v-3h3v-3h3v-2H8V8H5z",
  collapse: "M5 11h14v2H5z",
  expand: "M4 4h6v2H6v4H4zM14 4h6v6h-2V6h-4zM4 14h2v4h4v2H4zM18 14h2v6h-6v-2h4z",
  plus: "M11 5h2v6h6v2h-6v6h-2v-6H5v-2h6z",
  minus: "M5 11h14v2H5z",
  reset: "M5 4h2v4h2V6h7v2h3v3h2v7h-3v2H8v-2H5v-3h2v2h2v1h8v-2h2v-5h-2V9h-2V8H9v2h3v2H5z",
  garden: "M11 3h2v3h3v3h3v2h-4v2h3v2h3v2h-8v4h-2v-4H3v-2h3v-2h3v-2H5V9h3V6h3z",
  up: "M11 7h2v2h3v3h3v3h-3v-2h-3v-3h-2v3H8v2H5v-3h3V9h3z",
  down: "M5 9h3v2h3v3h2v-3h3V9h3v3h-3v3h-3v2h-2v-2H8v-3H5z",
  left: "M13 5h3v3h-2v3h-3v2h3v3h2v3h-3v-3h-3v-3H8v-2h2V8h3z",
  right: "M8 5h3v3h3v3h2v2h-2v3h-3v3H8v-3h2v-3h3v-2h-3V8H8z",
};

export function ControlIcon({ name }: { name: ControlIconName }) {
  return <svg className="control-icon" viewBox="0 0 24 24" width="20" height="20" fill="currentColor" stroke="none" shapeRendering="crispEdges" aria-hidden="true" focusable="false"><path d={paths[name]} /></svg>;
}
