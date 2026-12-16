import { Suspense } from "react";
import { Explorer } from "@/components/explorer/Explorer";

export default function ExplorerPage() {
  return (
    <Suspense>
      <Explorer />
    </Suspense>
  );
}
