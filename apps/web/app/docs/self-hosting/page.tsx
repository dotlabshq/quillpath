import type { Metadata } from "next";
import { DocBody } from "@/components/site/doc-body";
import { siteCopy } from "@/lib/site";

const c = siteCopy();
export const metadata: Metadata = { title: c.selfHosting.title };

export default function SelfHostingPage() {
  return (
    <div className="site-wrap">
      <DocBody page={c.selfHosting} onThisPage={c.docs.onThisPage} />
    </div>
  );
}
