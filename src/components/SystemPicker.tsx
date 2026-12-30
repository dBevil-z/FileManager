import { useEffect, useState } from "react";
import { desktop } from "../api";
import {
  PortalPicker,
  type PortalRequest,
  type PortalResult,
} from "./PortalPicker";
import { readPickerLayout } from "./picker-layout";

const sizeKey = "filemanager-system-picker-size";

function done(result: PortalResult) {
  void desktop("chooser_result", { ...result });
}

export default function SystemPicker() {
  const [request, setRequest] = useState<PortalRequest>();
  useEffect(() => {
    let alive = true;
    void desktop<PortalRequest>("chooser_request")
      .then((value) => {
        if (alive) setRequest(value);
      })
      .catch(() => done({ action: "kde" }));
    return () => {
      alive = false;
    };
  }, []);
  useEffect(() => {
    if (!request) return;
    let [width, height] = readPickerLayout().size ?? [940, 640];
    try {
      const saved = JSON.parse(localStorage.getItem(sizeKey) ?? "null");
      if (
        Array.isArray(saved) &&
        saved.length === 2 &&
        saved.every(Number.isSafeInteger)
      )
        [width, height] = saved;
    } catch {
      /* WebKit storage may be disabled */
    }
    void desktop("chooser_ready", { width, height }).catch(() =>
      done({ action: "kde" }),
    );
    function resize() {
      if (
        document.hidden ||
        window.innerWidth < 400 ||
        window.innerHeight < 300
      )
        return;
      try {
        localStorage.setItem(
          sizeKey,
          JSON.stringify([window.innerWidth, window.innerHeight]),
        );
      } catch {
        /* optional */
      }
    }
    window.addEventListener("resize", resize);
    return () => window.removeEventListener("resize", resize);
  }, [request]);
  return request ? (
    <div className="portal-window">
      <PortalPicker request={request} done={done} />
    </div>
  ) : null;
}
