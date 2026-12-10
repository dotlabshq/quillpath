/** A stable hue for a name, the same as the app's sheets use (apps/app/lib/present.ts). */
export function hue(id: string): number {
  let h = 0;
  for (const c of id) h = (h * 31 + c.charCodeAt(0)) % 360;
  return h;
}
