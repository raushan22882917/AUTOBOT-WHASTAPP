import type { ReactNode } from "react";
import { Nav } from "../_components/nav";

export default function Legal({ children }: { children: ReactNode }) {
  return <><Nav /><main id="main" className="legal">{children}</main></>;
}
