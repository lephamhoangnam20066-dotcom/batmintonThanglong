"use client";

import * as React from "react";
import { LocateFixed } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Alert } from "@/components/ui/primitives";
import { VenueCard } from "./venue-card";
import { useT } from "@/lib/i18n/client";
import type { VenueCardData } from "@/lib/types";

/** Gợi ý sân gần vị trí người dùng. Chỉ hỏi quyền vị trí khi người dùng bấm; từ chối vẫn dùng được site. */
export function NearbyVenues() {
  const { t } = useT();
  const [state, setState] = React.useState<{ status: "idle" | "loading" | "done" | "error"; venues: VenueCardData[]; message?: string }>({ status: "idle", venues: [] });

  function ask() {
    if (!("geolocation" in navigator)) return setState({ status: "error", venues: [], message: "Trình duyệt không hỗ trợ định vị." });
    setState({ status: "loading", venues: [] });
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        try {
          const res = await fetch(`/api/venues/nearby?lat=${pos.coords.latitude}&lng=${pos.coords.longitude}&limit=3`);
          const data = (await res.json()) as { venues: VenueCardData[] };
          setState({ status: "done", venues: data.venues });
        } catch {
          setState({ status: "error", venues: [], message: "Không tải được danh sách sân gần bạn." });
        }
      },
      () => setState({ status: "error", venues: [], message: "Bạn chưa cho phép vị trí. Bạn vẫn có thể tìm theo khu vực ở ô tìm kiếm phía trên." }),
      { timeout: 8000, maximumAge: 60_000 },
    );
  }

  return (
    <section className="mx-auto max-w-7xl px-4 pb-4 sm:px-6" aria-labelledby="nearby">
      <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 id="nearby" className="text-2xl font-bold">{t("home.nearby")}</h2>
          <p className="text-sm text-muted-foreground">{t("home.nearbyHint")}</p>
        </div>
        {state.status !== "done" && <Button variant="outline" onClick={ask} loading={state.status === "loading"}><LocateFixed />{t("home.nearbyAsk")}</Button>}
      </div>
      {state.status === "error" && <Alert tone="warning">{state.message}</Alert>}
      {state.status === "done" && (
        <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
          {state.venues.map((v) => <VenueCard key={v.id} venue={v} t={t} />)}
        </div>
      )}
    </section>
  );
}
