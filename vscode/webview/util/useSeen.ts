// Whether what's drawn here is looked at: its view in front (unseen.ts ViewSeen) and its page seen (pets/beat.ts), for
// what works only then: a PDF's worker, an SVG that moves.
import { useContext, useEffect, useState } from "preact/hooks";
import { onPageSeen, pageSeen } from "../pets/beat";
import { ViewSeen } from "./unseen";

export function useSeen(): boolean {
  const view = useContext(ViewSeen);
  const [page, setPage] = useState(pageSeen);
  useEffect(() => {
    setPage(pageSeen());
    return onPageSeen(setPage);
  }, []);
  return view && page;
}
