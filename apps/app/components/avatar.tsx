import type { CSSProperties } from "react";
import { hue, initial } from "@/lib/present";

/** A teammate's initial on a colour fixed per person. */
export function Avatar({
  id,
  name,
  size,
}: {
  id: string;
  name?: string | undefined;
  size?: "sm" | "lg";
}) {
  return (
    <span
      className={"qp-av" + (size ? ` ${size}` : "")}
      style={{ "--h": hue(id) } as CSSProperties}
      title={name}
      aria-hidden="true"
    >
      {initial(name)}
    </span>
  );
}
