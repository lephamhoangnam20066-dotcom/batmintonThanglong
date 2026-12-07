"use client";

import * as React from "react";
import { Select } from "@/components/ui/form";
import { selectVenueAction } from "@/server/actions/owner-context";

export function VenueSwitcher({ venues, selected }: { venues: Array<{ id: string; name: string }>; selected: string | null }) {
  const [pending, start] = React.useTransition();
  if (venues.length === 0) return null;
  return (
    <div className="px-1">
      <label htmlFor="venue-switch" className="mb-1 block px-2 text-xs font-semibold text-muted-foreground">Cơ sở đang xem</label>
      <Select id="venue-switch" value={selected ?? "all"} disabled={pending} onChange={(e) => start(() => selectVenueAction(e.target.value))}>
        <option value="all">Tất cả cơ sở ({venues.length})</option>
        {venues.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
      </Select>
    </div>
  );
}
